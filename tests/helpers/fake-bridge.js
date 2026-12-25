'use strict';

// The app's side of the bridge, for tests that run the extension's background script: it
// proves the token as the real app does and checks how each request is signed.

const crypto = require('crypto');
const { bridgeProof } = require('../../electron/bridge-server');

/**
 * @returns {{fetch: Function, posts: Array}} `fetch` for the script's context; `posts` lists
 * what the app received: { route, authorized, body, bearer }.
 */
function fakeApp({ token: given, port = 9090, up = () => true, old = false, answer = () => ({ success: true }), version = '1.7.7', language = 'en' }) {
  const posts = [];
  const challenges = new Set();
  const fetch = async (url, options = {}) => {
    // A function gives the token of the moment: the app may change it ("Unpair all browsers").
    const token = typeof given === 'function' ? given() : given;
    const parsed = new URL(url);
    if (!up() || Number(parsed.port) !== port) throw new Error('refused');
    const header = (options.headers || {}).Authorization || '';
    if (parsed.pathname === '/ping') {
      if (old) return { ok: true, status: 200, json: async () => ({ app: 'livevault', version, language, paired: header === `Bearer ${token}` }) };
      const challenge = crypto.randomBytes(16).toString('hex');
      challenges.add(challenge);
      return { ok: true, status: 200, json: async () => ({ app: 'livevault', version, language, paired: false, proof: bridgeProof(token, 'app', parsed.searchParams.get('n')), challenge }) };
    }
    const signed = /^Aval ([0-9a-f]{32}):([0-9a-f]{64})$/.exec(header);
    const digest = crypto.createHash('sha256').update(options.body || '').digest('hex');
    const authorized = old
      ? header === `Bearer ${token}`
      : Boolean(signed && challenges.delete(signed[1]) && signed[2] === bridgeProof(token, 'ext', signed[1], parsed.pathname, digest));
    const body = JSON.parse(options.body);
    posts.push({ route: parsed.pathname, authorized, body, bearer: header.startsWith('Bearer ') });
    if (!authorized) return { ok: false, status: 401, json: async () => ({ success: false }) };
    return { ok: true, status: 200, json: async () => answer(parsed.pathname, body) };
  };
  return { fetch, posts };
}

/** What a page of the extension gets from the browser, for vm.createContext. */
const browserGlobals = () => ({ crypto: crypto.webcrypto, TextEncoder, AbortController, URL, URLSearchParams, clearTimeout, console });

module.exports = { fakeApp, browserGlobals };
