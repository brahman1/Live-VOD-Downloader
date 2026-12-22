'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { background } = require('./helpers/fake-browser');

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

/** The app's answers to a download handed over: the user decides after `pendings` "not yet". */
function deciding(decision, pendings = 0) {
  let left = pendings;
  return (route) => (route === '/links' || route === '/decision'
    ? (left-- > 0 ? { success: true, decision: 'pending', ticket: 't1' } : { success: true, decision, ticket: 't1' })
    : { success: true });
}

test('Chromium: a download is handed to the app before the browser\'s "Save as" box, and given up once the user accepts', async () => {
  const { posts, calls, determining, created } = background({ app: { answer: deciding('accepted', 2) } });
  assert.equal(determining.length, 1);
  assert.equal(created.length, 0, 'not taken a second time when the download is created');
  const suggestion = await ask(determining[0], VLC);
  assert.equal(suggestion, undefined, 'no name of ours: the browser keeps its own');
  assert.deepEqual(calls.filter(([name]) => name !== 'accessLevel'), [['pause', 7], ['cancel', 7], ['erase', 7]], 'on hold while the user decides, then cancelled, all before the browser goes on');
  assert.deepEqual(posts.map(p => [p.route, p.authorized]), [['/links', true], ['/decision', true], ['/decision', true]]);
  assert.deepEqual(JSON.parse(JSON.stringify(posts[0].body.links)), [{
    url: VLC.url, finalUrl: VLC.finalUrl, fileName: 'vlc-3.0.24-win64.exe', size: 46269360,
  }], 'with the address the browser was really receiving the file from');
  assert.equal(posts[0].body.wait, true);
});

test('the user says no in the app, or the app goes away: the browser goes on with its download', async () => {
  const declined = background({ app: { answer: deciding('declined', 1) } });
  await ask(declined.determining[0], VLC);
  assert.deepEqual(declined.calls.filter(([name]) => name !== 'accessLevel'), [['pause', 7], ['resume', 7]], 'nothing cancelled: no file is lost');

  let up = true;
  const gone = background({ app: { up: () => up, answer: (route) => { if (route === '/links') up = false; return { success: true, decision: 'pending', ticket: 't1' }; } } });
  await ask(gone.determining[0], VLC);
  assert.deepEqual(gone.calls.filter(([name]) => name !== 'accessLevel'), [['pause', 7], ['resume', 7]]);
});

test('an app that does not speak of a decision (an older one) has simply taken the download', async () => {
  const { calls, determining } = background();
  await ask(determining[0], VLC);
  assert.deepEqual(calls.filter(([name]) => name !== 'accessLevel'), [['pause', 7], ['cancel', 7], ['erase', 7]]);
});

test('Chromium: the browser keeps a download the app does not take', async () => {
  for (const options of [{ settings: { captureDownloads: false } }, { app: { up: () => false } }]) {
    const { posts, calls, determining } = background(options);
    await ask(determining[0], VLC);
    assert.deepEqual(calls.filter(([name]) => name !== 'accessLevel'), [], 'nothing paused or cancelled');
    assert.deepEqual(posts, []);
  }
  const { calls, posts, determining } = background();
  await ask(determining[0], { ...VLC, url: 'blob:https://site.example/1', finalUrl: 'blob:https://site.example/1' });
  await ask(determining[0], { ...VLC, byExtensionId: 'aval-id' });
  await ask(determining[0], { ...VLC, url: 'https://site.example/page', finalUrl: 'https://site.example/page', totalBytes: 2000 });
  await ask(determining[0], { ...VLC, incognito: true });
  assert.deepEqual(calls.filter(([name]) => name !== 'accessLevel'), []);
  assert.deepEqual(posts, [], 'a private window\'s download never reaches the app');
});

test('Firefox, which has no file-name question: the download is taken when it is created', async () => {
  const { posts, calls, determining, created } = background({ chromium: false });
  assert.equal(determining.length, 0);
  assert.equal(created.length, 1);
  created[0](VLC);
  await new Promise((resolve) => { const check = () => (calls.some(([name]) => name === 'erase') ? resolve() : setImmediate(check)); check(); });
  assert.deepEqual(calls.filter(([name]) => name !== 'accessLevel'), [['pause', 7], ['cancel', 7], ['erase', 7]]);
  assert.equal(posts[0].body.links[0].finalUrl, VLC.finalUrl);
});

// The page script's own rules, taken from its source: which address a button sends.
function pageRules() {
  const source = fs.readFileSync(path.join(__dirname, '../browser-extension/content.js'), 'utf8').replace(/\r\n/g, '\n');
  const piece = (start, end) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert.ok(from >= 0 && to > from, `content.js still has: ${start}`);
    return source.slice(from, to);
  };
  const code = `${piece('function isLikelyLivePage(', '\nfunction hostLabel')}\n${piece('const VIDEO_LINKS = [', '\nconst isVideoPage')}\nreturn { isLikelyLivePage, videoLink };`;
  return new Function('window', 'document', code)({ location: { href: 'https://example.com/' } }, { baseURI: 'https://www.tiktok.com/live' });
}

test('TikTok: a live in a list is sent by its own address, never by the list\'s', () => {
  const { isLikelyLivePage, videoLink } = pageRules();
  // A creator's live page records the stream; a list of lives is not a live.
  assert.equal(isLikelyLivePage('https://www.tiktok.com/@someone/live'), true);
  assert.equal(isLikelyLivePage('https://www.tiktok.com/@someone/live?enter_from_merge=search_result&search_type=live'), true);
  for (const list of ['https://www.tiktok.com/search/live?q=live&t=1797966406735', 'https://www.tiktok.com/live', 'https://www.tiktok.com/live/gaming', 'https://www.tiktok.com/@someone', 'https://www.tiktok.com/@someone/video/7300000000000000000']) {
    assert.equal(isLikelyLivePage(list), false, list);
  }
  // The card of a live is a link to one live: its button sends that link.
  assert.equal(videoLink('/@someone/live'), 'https://www.tiktok.com/@someone/live');
  assert.equal(videoLink('/@someone/live?enter_method=live_cell'), 'https://www.tiktok.com/@someone/live?enter_method=live_cell');
  assert.equal(videoLink('/@someone/video/7300000000000000000'), 'https://www.tiktok.com/@someone/video/7300000000000000000');
  for (const other of ['/live', '/live/gaming', '/search/live?q=live', '/@someone', '/@someone/live/extra']) assert.equal(videoLink(other), null, other);
  // The other sites keep their rules.
  assert.equal(isLikelyLivePage('https://www.twitch.tv/someone'), true);
  assert.equal(isLikelyLivePage('https://www.twitch.tv/videos/123'), false);
  assert.equal(isLikelyLivePage('https://kick.com/someone'), true);
  assert.equal(isLikelyLivePage('https://www.youtube.com/live/abc'), true);
  assert.equal(isLikelyLivePage('https://www.youtube.com/watch?v=abc'), false);
});
