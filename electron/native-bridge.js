'use strict';

// The app's end of the native messaging channel (see native-host.js).
// - A named pipe (Windows) or a socket file (macOS/Linux) that only this user can open.
// - Both ends prove they know a secret key (a file readable by this user only) without sending
//   it: random values signed with HMAC. The host then names the extension that started it;
//   only Aval's own extensions are kept.
// - Once connected, the extension gets the bridge token by itself (no pairing code), and the
//   app can ask it for one site's cookies; the extension asks the user before answering.
// Cookies only pass through here: they are never logged.

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const MAX_LINE = 4 * 1024 * 1024;
const MAX_COOKIES = 3000;
const COOKIE_TIMEOUT_MS = 2 * 60 * 1000;   // the user may take a moment to answer in the browser
const HELLO_TIMEOUT_MS = 5000;

// A new name at each launch (the host reads it from pipe.txt): a fixed one could be taken
// first by another account of the computer, which would keep the bridge from starting.
// Kept short: a macOS socket path is limited to 104 bytes.
function pipeAddress(user = os.userInfo().username, platform = process.platform, nonce = crypto.randomBytes(6).toString('hex')) {
  const tag = `${crypto.createHash('sha256').update(String(user)).digest('hex').slice(0, 16)}-${nonce}`;
  return platform === 'win32' ? `\\\\.\\pipe\\aval-bridge-${tag}` : path.join(os.tmpdir(), `aval-bridge-${tag}.sock`);
}

const proof = (key, role, nonce) => crypto.createHmac('sha256', key).update(`${role}:${nonce}`).digest('hex');

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Cookies as the extension sends them (chrome.cookies.Cookie), kept to what a cookies.txt holds. */
function cleanCookies(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_COOKIES)
    .filter(cookie => cookie && typeof cookie === 'object' && typeof cookie.name === 'string' && typeof cookie.domain === 'string')
    .map(cookie => ({
      domain: text(cookie.domain, 255).replace(/[\s]/g, ''),
      name: text(cookie.name, 4096).replace(/[\t\r\n]/g, ''),
      value: text(cookie.value, 16384).replace(/[\t\r\n]/g, ''),
      path: text(cookie.path, 1024).replace(/[\t\r\n]/g, '') || '/',
      secure: cookie.secure === true,
      httpOnly: cookie.httpOnly === true,
      hostOnly: cookie.hostOnly === true,
      expirationDate: Number.isFinite(cookie.expirationDate) ? Math.floor(cookie.expirationDate) : 0,
    }))
    .filter(cookie => cookie.domain && cookie.name);
}

class NativeBridge {
  /**
   * @param {object} options
   * @param {string} options.dir folder of the host files (key, pipe address)
   * @param {(caller: string) => boolean} options.isAllowedCaller Aval's own extensions only
   * @param {(caller: string) => object} options.getPairing what a connected extension needs: token, port,
   *   version, language; it is told who asks, for what only one of Aval's extensions is to know
   */
  constructor({ dir, isAllowedCaller, getPairing, address = pipeAddress(), log = () => {}, onChange = () => {} }) {
    this.dir = dir;
    this.isAllowedCaller = isAllowedCaller;
    this.getPairing = getPairing;
    this.address = address;
    this.log = log;
    this.onChange = onChange;
    this.clients = [];
    this.pending = new Map();
    this.server = null;
  }

  get keyFile() { return path.join(this.dir, 'native-host.key'); }

  /** The secret the host must show: created once, readable by this user only. */
  key() {
    try {
      const existing = fs.readFileSync(this.keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/.test(existing)) return existing;
    } catch (_) { /* first run */ }
    fs.mkdirSync(this.dir, { recursive: true });
    const key = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(this.keyFile, key, { mode: 0o600 });
    return key;
  }

  start() {
    const key = this.key();
    fs.writeFileSync(path.join(this.dir, 'pipe.txt'), this.address, { mode: 0o600 });
    if (process.platform !== 'win32') { try { fs.unlinkSync(this.address); } catch (_) { /* none left */ } }
    this.server = net.createServer(socket => this._accept(socket, key));
    return new Promise((resolve) => {
      this.server.once('error', (error) => { this.log(`not started: ${error.code || error.message}`); resolve(false); });
      this.server.listen(this.address, () => {
        if (process.platform !== 'win32') { try { fs.chmodSync(this.address, 0o600); } catch (_) { /* best effort */ } }
        resolve(true);
      });
    });
  }

  stop() {
    for (const client of this.clients) client.socket.destroy();
    this.clients = [];
    if (this.server) this.server.close();
    this.server = null;
  }

  /** Browsers connected right now (each with its own extension). */
  connected() {
    return this.clients.map(client => client.caller);
  }

  _accept(socket, key) {
    let client = null;
    let caller = '';
    let nonce = '';
    let lines = '';
    socket.setEncoding('utf8');
    const hello = setTimeout(() => socket.destroy(), HELLO_TIMEOUT_MS);
    socket.on('data', (chunk) => {
      lines += chunk;
      if (lines.length > MAX_LINE) { socket.destroy(); return; }
      let index;
      while ((index = lines.indexOf('\n')) >= 0) {
        const line = lines.slice(0, index);
        lines = lines.slice(index + 1);
        let message;
        try { message = JSON.parse(line); } catch (_) { continue; }
        if (!message || typeof message !== 'object') continue;
        if (!client && !nonce) {
          // 1. hello: who started the host, and its random value to sign.
          caller = text(message.caller, 200);
          if (message.type !== 'hello' || typeof message.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(message.nonce) || !this.isAllowedCaller(caller)) {
            this.log('refused a connection that is not Aval\'s extension');
            socket.destroy();
            return;
          }
          nonce = crypto.randomBytes(16).toString('hex');
          socket.write(`${JSON.stringify({ type: 'challenge', nonce, proof: proof(key, 'app', message.nonce) })}\n`);
          continue;
        }
        if (!client) {
          // 2. auth: the host proves it knows the key too.
          clearTimeout(hello);
          if (message.type !== 'auth' || !safeEqual(message.proof || '', proof(key, 'host', nonce))) {
            this.log('refused a connection that is not Aval\'s extension');
            socket.destroy();
            return;
          }
          client = { socket, caller };
          this.clients.unshift(client);
          this.log(`extension connected (${caller.replace(/^chrome-extension:\/\/|\/$/g, '')})`);
          this._send(client, { type: 'paired', ...this.getPairing(client.caller) });
          this.onChange();
          continue;
        }
        this._message(client, message);
      }
    });
    const gone = () => {
      clearTimeout(hello);
      if (!client) return;
      this.clients = this.clients.filter(entry => entry !== client);
      for (const [id, waiting] of this.pending) {
        if (waiting.client === client) { this.pending.delete(id); waiting.resolve({ error: 'DISCONNECTED' }); }
      }
      client = null;
      this.onChange();
    };
    socket.on('close', gone);
    socket.on('error', gone);
  }

  _send(client, message) {
    if (!client.socket.destroyed) client.socket.write(`${JSON.stringify(message)}\n`);
  }

  /** Tells every connected extension the new pairing (token or language changed). */
  refresh() {
    for (const client of this.clients) this._send(client, { type: 'paired', ...this.getPairing(client.caller) });
  }

  _message(client, message) {
    if (message.type === 'hello_again') { this._send(client, { type: 'paired', ...this.getPairing(client.caller) }); return; }
    if (message.type !== 'cookies_response') return;
    const waiting = this.pending.get(message.id);
    if (!waiting || waiting.client !== client) return;
    this.pending.delete(message.id);
    clearTimeout(waiting.timer);
    if (message.error) waiting.resolve({ error: text(message.error, 40) });
    else waiting.resolve({ cookies: cleanCookies(message.cookies) });
  }

  _ask(client, url) {
    return new Promise((resolve) => {
      const id = crypto.randomBytes(8).toString('hex');
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ error: 'TIMEOUT' }); }, COOKIE_TIMEOUT_MS);
      this.pending.set(id, { client, resolve, timer });
      this._send(client, { type: 'cookies_request', id, url });
    });
  }

  /**
   * One site's cookies from a connected browser (the extension asks the user the first time).
   * Browsers are asked one after the other until one has a session; a refusal stops there.
   */
  async cookiesFor(url) {
    let parsed;
    try { parsed = new URL(url); } catch (_) { return { error: 'INVALID_URL' }; }
    if (!['http:', 'https:'].includes(parsed.protocol)) return { error: 'INVALID_URL' };
    if (!this.clients.length) return { error: 'NO_EXTENSION' };
    let last = { error: 'NO_SESSION' };
    for (const client of [...this.clients]) {
      const answer = await this._ask(client, parsed.href);
      if (answer.error === 'DENIED') return answer;
      if (answer.cookies && answer.cookies.length) return answer;
      last = answer.error ? answer : last;
    }
    return last;
  }
}

/** Cookies -> Netscape cookies.txt, the format yt-dlp reads. */
function toNetscape(cookies) {
  const lines = ['# Netscape HTTP Cookie File', '# From the browser, through the Aval extension. Deleted when the app closes.'];
  for (const cookie of cookies) {
    const domain = cookie.hostOnly ? cookie.domain.replace(/^\./, '') : (cookie.domain.startsWith('.') ? cookie.domain : `.${cookie.domain}`);
    const prefix = cookie.httpOnly ? '#HttpOnly_' : '';
    lines.push([
      `${prefix}${domain}`, cookie.hostOnly ? 'FALSE' : 'TRUE', cookie.path,
      cookie.secure ? 'TRUE' : 'FALSE', String(cookie.expirationDate || 0), cookie.name, cookie.value,
    ].join('\t'));
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { NativeBridge, pipeAddress, cleanCookies, toNetscape, safeEqual, proof };
