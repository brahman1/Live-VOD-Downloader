'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'browser-extension');
const TOKEN = 'a'.repeat(64);

/** The background script in a browser that has (Chromium) or lacks (Firefox) the file-name question. */
function background({ chromium = true, settings = {}, appUp = true } = {}) {
  const storage = { token: TOKEN, port: 9090, settings: { captureDownloads: true, ...settings } };
  const posts = [];
  const calls = [];
  const determining = [];
  const created = [];
  const event = () => ({ addListener: () => {} });
  const chrome = {
    runtime: { id: 'aval-id', getURL: (file) => `chrome-extension://aval-id/${file}`, onMessage: event(), onInstalled: event(), onStartup: event(), connectNative: () => { throw new Error('no host'); }, lastError: null },
    i18n: { getUILanguage: () => 'en-US' },
    storage: { local: { get: async (keys) => (keys == null ? { ...storage } : Object.fromEntries([].concat(keys).filter(k => k in storage).map(k => [k, storage[k]]))), set: async (values) => { Object.assign(storage, values); }, remove: async (key) => { delete storage[key]; } }, onChanged: event() },
    action: { setBadgeBackgroundColor: () => {}, setBadgeText: () => {}, setTitle: () => {} },
    tabs: { query: async () => [], sendMessage: async () => {}, onRemoved: event(), onUpdated: event() },
    cookies: { getAll: async () => [] },
    windows: { create: async () => ({ id: 1 }), remove: async () => {}, onRemoved: event() },
    contextMenus: { removeAll: (done) => done && done(), create: () => {}, onClicked: event() },
    webRequest: { onBeforeSendHeaders: event(), onHeadersReceived: event(), onBeforeRequest: event(), onCompleted: event() },
    downloads: {
      onCreated: { addListener: (fn) => created.push(fn) },
      ...(chromium ? { onDeterminingFilename: { addListener: (fn) => determining.push(fn) } } : {}),
      search: async () => [{ state: 'in_progress' }],
      cancel: async (id) => { calls.push(['cancel', id]); },
      erase: async ({ id }) => { calls.push(['erase', id]); },
      removeFile: async (id) => { calls.push(['removeFile', id]); },
    },
  };
  const fetchFn = async (url, options = {}) => {
    if (!appUp) throw new Error('refused');
    const route = new URL(url).pathname;
    if (route === '/ping') return { ok: true, status: 200, json: async () => ({ app: 'livevault', version: '1.7.7', language: 'en', paired: true }) };
    posts.push({ route, body: JSON.parse(options.body) });
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  const context = vm.createContext({ chrome, fetch: fetchFn, AbortController, URL, URLSearchParams, clearTimeout, setInterval: () => 0,
    // The script's own timers (reconnection, waits) must not keep the test alive.
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref(); return timer; }, console, importScripts: () => {} });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(SRC, 'i18n.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'background.js'), 'utf8'), context);
  return { posts, calls, determining, created };
}

// What Chrome reports for VLC's download: a waiting page that sends the browser on to a mirror.
const VLC = {
  id: 7, state: 'in_progress', filename: '', totalBytes: 46269360, mime: 'application/x-msdownload',
  url: 'https://get.videolan.org/vlc/3.0.24/win64/vlc-3.0.24-win64.exe',
  finalUrl: 'https://ftp.free.org/mirrors/videolan/vlc/3.0.24/win64/vlc-3.0.24-win64.exe',
  referrer: 'https://get.videolan.org/',
};

/** Asks the file-name question as Chromium does; resolves when the extension answers it. */
const ask = (listener, item) => new Promise((resolve, reject) => {
  const kept = listener(item, (suggestion) => resolve(suggestion));
  if (kept !== true) reject(new Error('the answer must be announced as coming later'));
});

test('Chromium: a download is handed to the app before the browser\'s "Save as" box, and cancelled there', async () => {
  const { posts, calls, determining, created } = background();
  assert.equal(determining.length, 1);
  assert.equal(created.length, 0, 'not taken a second time when the download is created');
  const order = [];
  const suggestion = await ask(determining[0], VLC).then((value) => { order.push('browser goes on'); return value; });
  assert.equal(suggestion, undefined, 'no name of ours: the browser keeps its own');
  assert.deepEqual(calls, [['cancel', 7], ['erase', 7]], 'cancelled before the browser was let go on');
  assert.deepEqual(posts.map(p => p.route), ['/links']);
  assert.deepEqual(JSON.parse(JSON.stringify(posts[0].body.links)), [{
    url: VLC.url, finalUrl: VLC.finalUrl, fileName: 'vlc-3.0.24-win64.exe', size: 46269360,
  }], 'with the address the browser was really receiving the file from');
});

test('Chromium: the browser keeps a download the app does not take', async () => {
  for (const options of [{ settings: { captureDownloads: false } }, { appUp: false }]) {
    const { posts, calls, determining } = background(options);
    await ask(determining[0], VLC);
    assert.deepEqual(calls, [], 'nothing cancelled');
    assert.deepEqual(posts, []);
  }
  const { calls, determining } = background();
  await ask(determining[0], { ...VLC, url: 'blob:https://site.example/1', finalUrl: 'blob:https://site.example/1' });
  await ask(determining[0], { ...VLC, byExtensionId: 'aval-id' });
  await ask(determining[0], { ...VLC, url: 'https://site.example/page', finalUrl: 'https://site.example/page', totalBytes: 2000 });
  assert.deepEqual(calls, []);
});

test('Firefox, which has no file-name question: the download is taken when it is created', async () => {
  const { posts, calls, determining, created } = background({ chromium: false });
  assert.equal(determining.length, 0);
  assert.equal(created.length, 1);
  created[0](VLC);
  await new Promise((resolve) => { const check = () => (calls.length === 2 ? resolve() : setImmediate(check)); check(); });
  assert.deepEqual(calls, [['cancel', 7], ['erase', 7]]);
  assert.equal(posts[0].body.links[0].finalUrl, VLC.finalUrl);
});
