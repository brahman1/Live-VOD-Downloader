'use strict';

// A Chromium- or Firefox-like browser around the extension's background script.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fakeApp, browserGlobals } = require('./fake-bridge');

const SRC = path.join(__dirname, '..', '..', 'browser-extension');
const TOKEN = 'a'.repeat(64);
const EXTENSION = 'chrome-extension://aval-id/';

function background({ chromium = true, settings = {}, stored = {}, cookies = [], app = {}, token = TOKEN } = {}) {
  const storage = { token, port: 9090, settings: { captureDownloads: true, ...settings }, ...stored };
  const calls = [];
  const determining = [];
  const created = [];
  const messages = [];
  const tabMessages = [];
  const event = () => ({ addListener: () => {} });
  const chrome = {
    runtime: { id: 'aval-id', getURL: (file) => EXTENSION + file, onMessage: { addListener: (fn) => messages.push(fn) }, onInstalled: event(), onStartup: event(), connectNative: () => { throw new Error('no host'); }, lastError: null },
    i18n: { getUILanguage: () => 'en-US' },
    storage: {
      local: {
        get: async (keys) => (keys == null ? { ...storage } : Object.fromEntries([].concat(keys).filter(k => k in storage).map(k => [k, JSON.parse(JSON.stringify(storage[k]))]))),
        set: async (values) => { Object.assign(storage, JSON.parse(JSON.stringify(values))); },
        remove: async (key) => { delete storage[key]; },
        setAccessLevel: async (level) => { calls.push(['accessLevel', level.accessLevel]); },
      },
      onChanged: event(),
    },
    action: { setBadgeBackgroundColor: () => {}, setBadgeText: () => {}, setTitle: () => {} },
    tabs: { query: async () => [], sendMessage: async (id, message) => { tabMessages.push([id, message]); }, onRemoved: event(), onUpdated: event() },
    // By address: what the browser would send there. By domain: that domain and those below it.
    cookies: { getAll: async ({ domain, url }) => cookies.filter((c) => {
      const own = c.domain.replace(/^\./, '');
      if (url) { const host = new URL(url).hostname; return c.domain.startsWith('.') ? (host === own || host.endsWith(`.${own}`)) : host === own; }
      return own === domain || own.endsWith(`.${domain}`);
    }) },
    windows: { create: async () => ({ id: 1 }), remove: async () => {}, onRemoved: event() },
    contextMenus: { removeAll: (done) => done && done(), create: () => {}, onClicked: event() },
    webRequest: { onBeforeSendHeaders: event(), onResponseStarted: event() },
    downloads: {
      onCreated: { addListener: (fn) => created.push(fn) },
      ...(chromium ? { onDeterminingFilename: { addListener: (fn) => determining.push(fn) } } : {}),
      search: async () => [{ state: 'in_progress' }],
      pause: async (id) => { calls.push(['pause', id]); },
      resume: async (id) => { calls.push(['resume', id]); },
      cancel: async (id) => { calls.push(['cancel', id]); },
      erase: async ({ id }) => { calls.push(['erase', id]); },
      removeFile: async (id) => { calls.push(['removeFile', id]); },
    },
  };
  const bridge = fakeApp({ token: TOKEN, ...app });
  const requests = [];
  const fetchFn = (url, options = {}) => { requests.push({ url, authorization: (options.headers || {}).Authorization || '' }); return bridge.fetch(url, options); };
  const context = vm.createContext({
    ...browserGlobals(), chrome, fetch: fetchFn, setInterval: () => 0, importScripts: () => {},
    // The script's own timers (reconnection, waits) must not keep the test alive.
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref(); return timer; },
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(SRC, 'i18n.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'background.js'), 'utf8'), context);
  /** A message as the browser delivers it: `sender` is what the browser knows of who sent it. */
  const ask = (request, sender) => new Promise((resolve) => {
    const answered = messages[0](request, { id: 'aval-id', ...sender }, (value) => resolve(JSON.parse(JSON.stringify(value))));
    if (answered !== true) resolve(undefined);
  });
  const fromPage = (url, tab = {}) => ({ url, tab: { id: 1, url, incognito: false, ...tab } });
  const fromPopup = { url: EXTENSION + 'popup.html' };
  return { posts: bridge.posts, requests, calls, determining, created, storage, context, ask, fromPage, fromPopup, tabMessages };
}

module.exports = { background, TOKEN, EXTENSION };
