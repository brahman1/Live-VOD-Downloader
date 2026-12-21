'use strict';

// The extension's background script in a Safari-like browser: no downloads API, no webRequest,
// no channel opened by the app. It must start, pair through the native handler, and share a
// site's sign-in only from the popup.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { safariManifest } = require('../scripts/build-extension');

const SRC = path.join(__dirname, '..', 'browser-extension');
const BASE = 'safari-web-extension://4c1e8a5e-0000-4000-8000-000000000000/';
const TOKEN = 'b'.repeat(64);

function safariLike({ tabUrl = 'https://www.instagram.com/p/x/', cookies = [] } = {}) {
  const storage = {};
  const listeners = [];
  const posts = [];
  const nativeMessages = [];
  const event = () => ({ addListener: () => {} });
  const chrome = {
    runtime: {
      id: 'safari-id',
      getURL: (file) => BASE + file,
      onMessage: { addListener: (fn) => listeners.push(fn) },
      onInstalled: event(),
      onStartup: event(),
      sendNativeMessage: async (host, message) => {
        nativeMessages.push([host, message]);
        return { type: 'paired', token: TOKEN, port: 9093, language: 'fr' };
      },
      lastError: null,
    },
    i18n: { getUILanguage: () => 'fr-FR' },
    storage: {
      local: {
        get: async (keys) => Object.fromEntries([].concat(keys).filter(k => k in storage).map(k => [k, storage[k]])),
        set: async (values) => { Object.assign(storage, values); },
        remove: async (key) => { delete storage[key]; },
      },
      onChanged: event(),
    },
    action: { setBadgeBackgroundColor: () => {}, setBadgeText: () => {}, setTitle: () => {} },
    tabs: { query: async () => [{ id: 1, url: tabUrl }], sendMessage: async () => {} },
    cookies: { getAll: async ({ domain }) => cookies.filter(c => c.domain.replace(/^\./, '').endsWith(domain)) },
    windows: { create: async () => ({ id: 1 }), remove: async () => {}, onRemoved: event() },
    contextMenus: { removeAll: (done) => done && done(), create: () => {}, onClicked: event() },
  };
  const fetchFn = async (url, options = {}) => {
    const route = new URL(url).pathname;
    const authorized = (options.headers || {}).Authorization === `Bearer ${TOKEN}`;
    if (new URL(url).port !== '9093') throw new Error('refused');
    if (route === '/ping') return { ok: true, status: 200, json: async () => ({ app: 'livevault', version: '1.7.0', language: 'fr', paired: authorized }) };
    posts.push({ route, authorized, body: JSON.parse(options.body) });
    return { ok: authorized, status: authorized ? 200 : 401, json: async () => ({ success: authorized }) };
  };
  const context = vm.createContext({
    chrome, fetch: fetchFn, AbortController, URL, URLSearchParams, setTimeout, clearTimeout,
    setInterval: () => 0, console, importScripts: () => {},
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(SRC, 'i18n.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'background.js'), 'utf8'), context);
  const ask = (request, senderUrl) => new Promise((resolve) => {
    const answered = listeners[0](request, { url: senderUrl }, resolve);
    if (answered !== true) resolve(undefined);
  });
  return { ask, storage, posts, nativeMessages };
}

test('Safari manifest: a background page on demand, no downloads permission', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
  const safari = safariManifest(manifest);
  assert.deepEqual(safari.background, { scripts: ['i18n.js', 'background.js'], persistent: false });
  assert.ok(!safari.permissions.includes('downloads'));
  assert.ok(safari.permissions.includes('nativeMessaging') && safari.permissions.includes('cookies'));
  assert.equal(safari.key, undefined);
});

test('Safari: starts without downloads or webRequest and pairs through the native handler', async () => {
  const browser = safariLike();
  const state = await browser.ask({ action: 'status' }, BASE + 'popup.html');
  assert.equal(state.success, true);
  assert.equal(state.safari, true);
  assert.equal(state.running, true);
  assert.equal(state.paired, true, 'the handler gave the token: no code to type');
  assert.equal(state.native, true);
  assert.equal(state.site, 'instagram.com');
  assert.equal(browser.storage.token, TOKEN);
  assert.equal(browser.storage.appLanguage, 'fr');
  assert.deepEqual(JSON.parse(JSON.stringify(browser.nativeMessages[0])), ['com.aval.bridge', { type: 'hello' }]);
});

test('Safari: a sign-in is shared from the popup only, with this site\'s cookies only', async () => {
  const browser = safariLike({
    cookies: [
      { domain: '.instagram.com', name: 'sessionid', value: 's', path: '/', secure: true, httpOnly: true, storeId: 'x' },
      { domain: '.facebook.com', name: 'c_user', value: '1', path: '/' },
    ],
  });
  await browser.ask({ action: 'status' }, BASE + 'popup.html');
  assert.equal(await browser.ask({ action: 'share_session' }, 'https://www.instagram.com/'), undefined, 'a web page cannot ask');
  assert.equal(browser.posts.length, 0);
  const shared = await browser.ask({ action: 'share_session' }, BASE + 'popup.html');
  assert.deepEqual({ success: shared.success, site: shared.site }, { success: true, site: 'instagram.com' });
  const post = browser.posts.find(p => p.route === '/session');
  assert.equal(post.authorized, true);
  assert.deepEqual(post.body.domains, ['instagram.com']);
  assert.deepEqual(post.body.cookies.map(c => c.name), ['sessionid']);
  assert.equal(post.body.cookies[0].storeId, undefined, 'only what a cookies.txt holds');
});

test('Safari: signed out of the site, nothing is sent', async () => {
  const browser = safariLike({ cookies: [] });
  await browser.ask({ action: 'status' }, BASE + 'popup.html');
  const shared = await browser.ask({ action: 'share_session' }, BASE + 'popup.html');
  assert.deepEqual({ ...shared }, { success: false, error: 'NO_SESSION' });
  assert.equal(browser.posts.filter(p => p.route === '/session').length, 0);
});
