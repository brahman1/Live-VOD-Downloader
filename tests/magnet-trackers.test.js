'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_TRACKERS, withDefaultTrackers } = require('../electron/magnet-trackers');
const Aria2Tasks = require('../electron/manager-aria2');

// The link archlinux.org publishes: a hash and a name, no tracker.
const BARE = 'magnet:?xt=urn:btih:183b68f910ff6d73eaac7e06d65042324b09c413&dn=archlinux-2026.12.01-x86_64.iso';

const trackersOf = (url) => new URLSearchParams(url.slice(url.indexOf('?') + 1)).getAll('tr');

test('a magnet without any tracker gets the default ones, and keeps its hash and name', () => {
  const given = withDefaultTrackers(BARE);
  assert.ok(given.startsWith(BARE), 'the link itself is not rewritten');
  assert.deepEqual(trackersOf(given), [...DEFAULT_TRACKERS]);
  const params = new URLSearchParams(given.slice(given.indexOf('?') + 1));
  assert.equal(params.get('xt'), 'urn:btih:183b68f910ff6d73eaac7e06d65042324b09c413');
  assert.equal(params.get('dn'), 'archlinux-2026.12.01-x86_64.iso');
});

test('a magnet that names a tracker is left as it is', () => {
  const one = `${BARE}&tr=${encodeURIComponent('https://private.example/announce?key=abc')}`;
  assert.equal(withDefaultTrackers(one), one, 'a private torrent is announced to its own tracker only');
  const numbered = `${BARE}&tr.1=${encodeURIComponent('udp://tracker.example:6969/announce')}`;
  assert.equal(withDefaultTrackers(numbered), numbered);
  const first = `magnet:?tr=${encodeURIComponent('udp://tracker.example:6969/announce')}&xt=urn:btih:183b68f910ff6d73eaac7e06d65042324b09c413`;
  assert.equal(withDefaultTrackers(first), first);
});

test('nothing but a magnet link is touched', () => {
  for (const url of ['https://cdimage.debian.org/debian.iso.torrent', 'https://example.com/file.zip?tr=1', '', null, undefined, 42]) {
    assert.equal(withDefaultTrackers(url), url);
  }
});

test('the default trackers are announce addresses, each one once, with one that speaks HTTP', () => {
  assert.ok(DEFAULT_TRACKERS.length >= 3);
  assert.equal(new Set(DEFAULT_TRACKERS).size, DEFAULT_TRACKERS.length);
  for (const tracker of DEFAULT_TRACKERS) assert.match(tracker, /^(udp|https?):\/\/[a-z0-9.-]+:\d+\/announce$/);
  assert.ok(DEFAULT_TRACKERS.some((tracker) => /^https?:/.test(tracker)), 'a network that blocks UDP still reaches one');
});

/** The manager around one torrent task; `added` receives what aria2 is given. */
function fakeManager(url, settings = {}) {
  const added = [];
  const finished = [];
  const task = { id: 't1', url, options: { outputFolder: 'C:/dl' }, finished: false };
  const manager = {
    tasks: new Map([['t1', task]]),
    gidToTask: new Map(),
    destinations: new Map(),
    getSettings: () => settings,
    sendLog() {},
    sendToWindow() {},
    _finishTask: (id, status, error) => { task.finished = true; finished.push([status, error]); },
    aria2: { start: async () => {}, has: () => false, add: async (given) => { added.push(given); return 'g1'; } },
  };
  manager._executeAria2 = Aria2Tasks.prototype._executeAria2;
  return { manager, task, added, finished };
}

test('the app hands aria2 the trackers, and the task keeps the link the user pasted', async () => {
  const { manager, task, added } = fakeManager(BARE);
  await manager._executeAria2(task);
  assert.equal(added.length, 1);
  assert.deepEqual(trackersOf(added[0]), [...DEFAULT_TRACKERS]);
  assert.equal(task.url, BARE, 'the list and the history show the link as it was pasted');
});

test('a magnet with its own tracker and a .torrent link reach aria2 unchanged', async () => {
  for (const url of [`${BARE}&tr=${encodeURIComponent('udp://tracker.example:6969/announce')}`, 'https://cdimage.debian.org/debian-13.8.0-amd64-netinst.iso.torrent']) {
    const { manager, task, added } = fakeManager(url);
    await manager._executeAria2(task);
    assert.deepEqual(added, [url]);
  }
});

test('with a proxy, a magnet is still refused before anything is announced', async () => {
  const { manager, task, added, finished } = fakeManager(BARE, { proxy: 'http://127.0.0.1:8080' });
  await manager._executeAria2(task);
  assert.deepEqual(added, []);
  assert.deepEqual(finished, [['failed', 'ARIA2_TORRENT_PROXY']]);
});
