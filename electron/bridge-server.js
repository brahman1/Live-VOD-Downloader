'use strict';

const http = require('http');
const crypto = require('crypto');

const APP_ID = 'livevault';
const PORTS = [9090, 9091, 9092, 9093, 9094, 9095, 9096, 9097, 9098, 9099];
const PAIRING_TTL_MS = 5 * 60_000;
const MAX_PAIRING_ATTEMPTS = 5;
const MAX_SMALL_BODY = 64 * 1024;
const MAX_LINKS_BODY = 1024 * 1024;
const MAX_LINKS = 500;
const ALLOWED_HEADERS = ['referer', 'origin', 'user-agent'];

// Safari names its extensions safari-web-extension://<random id>.
const isExtensionOrigin = (origin) =>
  typeof origin === 'string' && /^(chrome-extension|moz-extension|safari-web-extension):\/\/[a-z0-9-]+$/i.test(origin);
const MAX_SESSION_BODY = 2 * 1024 * 1024;

function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 16_384) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function linkUrl(value) {
  if (typeof value !== 'string' || value.length > 16_384) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'ftp:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

const cleanText = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
// Header values end up in HTTP requests: no line breaks (header injection).
const headerText = (value, max) => cleanText(value, max).replace(/[\r\n\0]/g, '');

function sanitizeHeaders(headers) {
  if (!headers || typeof headers !== 'object') return {};
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([key, value]) => ALLOWED_HEADERS.includes(key.toLowerCase()) && typeof value === 'string')
      .map(([key, value]) => [key.toLowerCase(), headerText(value, 4096)])
  );
}

/** Stream/page capture from the in-page panel (existing flow). */
function sanitizeIntercept(data) {
  const url = httpUrl(data.url);
  if (!url) throw new Error('Invalid stream URL');
  const pageUrl = data.pageUrl === undefined ? url : httpUrl(data.pageUrl);
  if (!pageUrl) throw new Error('Invalid page URL');
  return {
    url,
    pageUrl,
    mode: data.mode === 'direct' ? 'direct' : 'page',
    isLive: data.isLive === true,
    cookies: headerText(data.cookies, 32_768),
    headers: sanitizeHeaders(data.headers),
  };
}

/** Links to confirm in the app: a captured browser download, a link, or a whole page. */
function sanitizeLinks(data) {
  const list = Array.isArray(data.links) ? data.links : [data];
  const seen = new Set();
  const links = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const url = linkUrl(item.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    links.push({
      url,
      // Where the browser was receiving the file from, when the first address redirected.
      finalUrl: (item.finalUrl && linkUrl(item.finalUrl) !== url && linkUrl(item.finalUrl)) || undefined,
      fileName: cleanText(item.fileName, 255),
      text: cleanText(item.text, 200),
      size: Number.isFinite(item.size) && item.size > 0 ? item.size : null,
    });
    if (links.length >= MAX_LINKS) break;
  }
  if (links.length === 0) throw new Error('No valid link');
  return {
    source: ['download', 'link', 'page'].includes(data.source) ? data.source : 'link',
    pageUrl: httpUrl(data.pageUrl) || '',
    referer: httpUrl(data.referer) || httpUrl(data.pageUrl) || '',
    cookies: headerText(data.cookies, 32_768),
    links,
  };
}

/**
 * A site's sign-in the user chose to share from the extension (Safari, which has no channel
 * for the app to ask): the page's address, the site's domains and their cookies.
 */
function sanitizeSession(data) {
  const pageUrl = httpUrl(data.url);
  if (!pageUrl) throw new Error('Invalid page URL');
  const domains = [...new Set((Array.isArray(data.domains) ? data.domains : [])
    .filter(domain => typeof domain === 'string' && /^[a-z0-9.-]{1,253}$/i.test(domain))
    .map(domain => domain.toLowerCase().replace(/^\./, ''))
    // A whole top-level domain ("com", "co.uk"-style single labels) would cover every site.
    .filter(domain => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) && !/^(co|com|net|org|gov|ac|edu)\.[a-z]{2}$/.test(domain)))]
    .slice(0, 10);
  if (domains.length === 0) throw new Error('No site');
  if (!Array.isArray(data.cookies) || data.cookies.length === 0) throw new Error('NO_SESSION');
  return { url: pageUrl, domains, cookies: data.cookies };
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Local HTTP bridge between the browser extension and the app.
 * - Only extension origins are answered.
 * - Everything except /ping and /pair needs the token obtained by pairing
 *   with a short code shown in the app (one code, 5 minutes, 5 attempts).
 * - Requests never start a download by themselves: the app asks the user.
 */
class BridgeServer {
  constructor({ getToken, setToken, version = '', getLanguage = () => '', onIntercept, onLinks, onSession = () => {}, log = () => {} }) {
    this.getToken = getToken;
    this.getLanguage = getLanguage;
    this.setToken = setToken;
    this.version = version;
    this.onIntercept = onIntercept;
    this.onLinks = onLinks;
    this.onSession = onSession;
    this.log = log;
    this.pairing = null;
    this.server = null;
    this.port = null;
  }

  /** New one-time pairing code shown in the app. */
  createPairingCode() {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    this.pairing = { code, expiresAt: Date.now() + PAIRING_TTL_MS, attempts: 0 };
    return { code, expiresAt: this.pairing.expiresAt };
  }

  /** Forgets the paired extension(s): they must pair again. */
  revoke() {
    this.setToken('');
    this.pairing = null;
  }

  /** The token given to an extension trusted another way (the native channel), created if needed. */
  tokenForExtension() {
    let token = this.getToken();
    if (!token) {
      token = crypto.randomBytes(32).toString('hex');
      this.setToken(token);
    }
    return token;
  }

  isPaired() {
    return Boolean(this.getToken());
  }

  _authorized(req) {
    const token = this.getToken();
    const header = req.headers.authorization || '';
    return Boolean(token) && header.startsWith('Bearer ') && safeEqual(header.slice(7), token);
  }

  _pair(code) {
    const pairing = this.pairing;
    if (!pairing || Date.now() > pairing.expiresAt) return { status: 410, body: { success: false, error: 'PAIRING_EXPIRED' } };
    if (!safeEqual(String(code || ''), pairing.code)) {
      pairing.attempts++;
      if (pairing.attempts >= MAX_PAIRING_ATTEMPTS) this.pairing = null;
      return { status: 403, body: { success: false, error: 'PAIRING_CODE_INVALID' } };
    }
    this.pairing = null;
    // Keep an existing token so a second browser can pair without logging out the first.
    let token = this.getToken();
    if (!token) {
      token = crypto.randomBytes(32).toString('hex');
      this.setToken(token);
    }
    return { status: 200, body: { success: true, token } };
  }

  handle(req, res) {
    const origin = req.headers.origin;
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    if (!isExtensionOrigin(origin)) return send(403, { success: false, error: 'Extension origin required' });

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return send(204);

    const path = (req.url || '').split('?')[0];
    // Chrome sends no Origin header on an extension's GET, so the extension pings with POST.
    if ((req.method === 'GET' || req.method === 'POST') && path === '/ping') {
      // The language lets the extension speak like the app; it says nothing about the user.
      return send(200, { app: APP_ID, version: this.version, language: this.getLanguage(), paired: this._authorized(req) });
    }
    if (req.method !== 'POST' || !['/pair', '/intercept', '/links', '/session'].includes(path)) return send(404, { success: false });
    if (path !== '/pair' && !this._authorized(req)) return send(401, { success: false, error: 'NOT_PAIRED' });

    const limit = path === '/links' ? MAX_LINKS_BODY : path === '/session' ? MAX_SESSION_BODY : MAX_SMALL_BODY;
    if (Number.parseInt(req.headers['content-length'] || '0', 10) > limit) return send(413, { success: false });
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        send(413, { success: false });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      let data;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object') throw new Error('Invalid JSON');
      } catch {
        return send(400, { success: false, error: 'Invalid JSON' });
      }
      try {
        if (path === '/pair') {
          const result = this._pair(data.code);
          return send(result.status, result.body);
        }
        if (path === '/intercept') {
          this.onIntercept(sanitizeIntercept(data));
        } else if (path === '/session') {
          this.onSession(sanitizeSession(data));
        } else {
          this.onLinks(sanitizeLinks(data));
        }
        return send(200, { success: true });
      } catch (error) {
        return send(400, { success: false, error: error.message });
      }
    });
  }

  /** Listens on the first free port of 9090-9099 (the extension scans them). */
  async listen(ports = PORTS) {
    for (const port of ports) {
      try {
        await new Promise((resolve, reject) => {
          const server = http.createServer((req, res) => this.handle(req, res));
          server.once('error', reject);
          server.listen(port, '127.0.0.1', () => {
            server.removeListener('error', reject);
            this.server = server;
            this.port = server.address().port;
            resolve();
          });
        });
        this.log(`Extension bridge on http://127.0.0.1:${this.port}`);
        return this.port;
      } catch (error) {
        if (error.code !== 'EADDRINUSE') throw error;
        this.log(`Bridge port ${port} busy, trying the next one`);
      }
    }
    throw new Error('No free bridge port in 9090-9099');
  }

  close() {
    if (this.server) this.server.close();
    this.server = null;
  }
}

module.exports = { BridgeServer, sanitizeIntercept, sanitizeLinks, sanitizeSession, isExtensionOrigin, PORTS, APP_ID };
