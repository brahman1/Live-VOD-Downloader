'use strict';

// Native messaging host: the browser starts this script (through the launcher written by
// native-setup.js, with ELECTRON_RUN_AS_NODE) when the extension connects to the app.
// It only relays messages between the extension (stdin/stdout, native messaging framing)
// and the running app (a named pipe / socket that only this user can open).
// Plain Node: no Electron module is loaded here.

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');

const MAX_FROM_BROWSER = 4 * 1024 * 1024;  // a cookie list stays far below this
const MAX_TO_BROWSER = 1024 * 1024;        // the browser's limit for host messages
const RETRY_MS = 3000;

/** Proof of knowing the shared key, bound to the other side's random value and to a role. */
const proof = (key, role, nonce) => crypto.createHmac('sha256', key).update(`${role}:${nonce}`).digest('hex');

function sameProof(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/** Which extension started us: Chrome passes its origin, Firefox the add-on id. */
function callerFrom(argv) {
  const args = argv.slice(2);
  const chrome = args.find(arg => /^chrome-extension:\/\/[a-p]{32}\/?$/.test(arg));
  if (chrome) return chrome.replace(/\/?$/, '/');
  // Firefox: <path to the host manifest> <add-on id>
  const id = args.find(arg => /^[\w.+-]+@[\w.-]+$/.test(arg) || /^\{[0-9a-f-]{36}\}$/i.test(arg));
  return id ? `firefox:${id}` : '';
}

/** Reads native messages (32-bit little-endian length + UTF-8 JSON) from a stream. */
function readMessages(stream, onMessage, onTooLarge) {
  let buffer = Buffer.alloc(0);
  stream.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const length = buffer.readUInt32LE(0);
      if (length > MAX_FROM_BROWSER) { onTooLarge(); return; }
      if (buffer.length < 4 + length) return;
      const body = buffer.subarray(4, 4 + length).toString('utf8');
      buffer = buffer.subarray(4 + length);
      try { onMessage(JSON.parse(body)); } catch (_) { /* not JSON: ignored */ }
    }
  });
}

function encodeMessage(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > MAX_TO_BROWSER) return null;
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

function run({ dir = __dirname, argv = process.argv, input = process.stdin, output = process.stdout } = {}) {
  const caller = callerFrom(argv);
  const read = (name) => { try { return fs.readFileSync(path.join(dir, name), 'utf8').trim(); } catch (_) { return ''; } };
  const toBrowser = (message) => { const data = encodeMessage(message); if (data) output.write(data); };

  let pipe = null;
  let ready = false;
  const pending = [];
  let retry = null;
  let stopped = false;

  const connect = () => {
    retry = null;
    if (stopped) return;
    const address = read('pipe.txt');
    const key = read('native-host.key');
    if (!address || !key) { toBrowser({ type: 'app', running: false }); retry = setTimeout(connect, RETRY_MS); return; }
    const socket = net.connect(address);
    let lines = '';
    // The app must prove it knows the key before anything is relayed (a pipe opened first
    // by someone else, for instance another account on this PC, gets nothing).
    const nonce = crypto.randomBytes(16).toString('hex');
    let trusted = false;
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ type: 'hello', caller, nonce })}\n`);
    });
    socket.on('data', (chunk) => {
      lines += chunk;
      if (lines.length > MAX_FROM_BROWSER) { socket.destroy(); return; }
      let index;
      while ((index = lines.indexOf('\n')) >= 0) {
        const line = lines.slice(0, index);
        lines = lines.slice(index + 1);
        let message;
        try { message = JSON.parse(line); } catch (_) { continue; }
        if (!trusted) {
          if (!message || message.type !== 'challenge' || !sameProof(message.proof, proof(key, 'app', nonce)) || typeof message.nonce !== 'string') {
            socket.destroy();
            return;
          }
          trusted = true;
          socket.write(`${JSON.stringify({ type: 'auth', proof: proof(key, 'host', message.nonce) })}\n`);
          pipe = socket;
          ready = true;
          while (pending.length) socket.write(`${JSON.stringify(pending.shift())}\n`);
          continue;
        }
        toBrowser(message);
      }
    });
    const lost = () => {
      if (pipe === socket) { pipe = null; ready = false; }
      if (retry || stopped) return;
      toBrowser({ type: 'app', running: false });
      retry = setTimeout(connect, RETRY_MS);
    };
    socket.on('error', lost);
    socket.on('close', lost);
  };

  readMessages(input, (message) => {
    if (!message || typeof message !== 'object') return;
    if (ready && pipe) pipe.write(`${JSON.stringify(message)}\n`);
    else if (pending.length < 20) pending.push(message);
  }, () => process.exit(1));
  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    if (pipe) pipe.destroy();
  };
  // The browser closed the connection: nothing left to relay.
  input.on('end', () => { stop(); process.exit(0); });
  connect();
  return { stop };
}

if (require.main === module) run();

module.exports = { callerFrom, encodeMessage, readMessages, run, proof };
