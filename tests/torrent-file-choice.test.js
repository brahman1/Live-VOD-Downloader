'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Aria2Tasks = require('../electron/manager-aria2');

// A download folder in this system's own path form (D:\dl on Windows, /dl on macOS).
const DL = path.join(path.parse(process.cwd()).root, 'dl');
const inDl = (...parts) => path.join(DL, ...parts);

const proto = Aria2Tasks.prototype;

function fakeManager(files, { paused = false } = {}) {
  const calls = [];
  const sent = [];
  const task = { options: {}, isPaused: paused, finished: false, isCancelled: false };
  const manager = {
    language: 'fr',
    tasks: new Map([['t1', task]]),
    sendLog() {},
    sendToWindow: (channel, data) => sent.push([channel, data]),
    aria2: {
      getFiles: async () => files,
      tellStatus: async () => ({ dir: DL, bittorrent: { info: { name: 'Pack' } } }),
      unpause: async (gid) => calls.push(['unpause', gid]),
      selectFiles: async (gid, indexes) => calls.push(['select', gid, indexes]),
    },
  };
  for (const name of ['_offerFileChoice', '_keepUserFiles', '_sendFileChoice', 'pendingFileChoices', 'selectTorrentFiles']) manager[name] = proto[name];
  return { manager, task, calls, sent };
}

const files = [
  { index: 1, path: inDl('Pack', 'movie.mkv'), length: 700 },
  { index: 2, path: inDl('Pack', 'subs', 'en.srt'), length: 3 },
  { index: 3, path: inDl('Pack', 'sample.mkv'), length: 50 },
];

test('a torrent with one file starts right away', async () => {
  const { manager, calls, sent } = fakeManager([files[0]]);
  await manager._offerFileChoice('t1', 'g1');
  assert.deepEqual(calls, [['unpause', 'g1']]);
  assert.equal(sent.length, 0);
});

test('a torrent with several files waits for the choice, then downloads only it', async () => {
  const { manager, task, calls, sent } = fakeManager(files);
  await manager._offerFileChoice('t1', 'g1');
  assert.deepEqual(calls, [], 'nothing downloads before the choice');
  const [channel, choice] = sent.find(([name]) => name === 'torrent-files');
  assert.equal(channel, 'torrent-files');
  assert.equal(choice.name, 'Pack');
  assert.deepEqual(choice.files.map(file => file.path), ['movie.mkv', 'subs/en.srt', 'sample.mkv']);
  assert.equal(choice.files[0].fullPath, undefined, 'no absolute paths sent to the window');
  assert.equal(manager.pendingFileChoices().length, 1, 'a window opened later still gets it');

  assert.deepEqual(await manager.selectTorrentFiles('t1', []), { success: false, error: 'NO_FILE_SELECTED' });
  assert.deepEqual(await manager.selectTorrentFiles('t1', [99]), { success: false, error: 'NO_FILE_SELECTED' }, 'unknown indexes are ignored');
  assert.deepEqual(await manager.selectTorrentFiles('t1', [2, '1', 1]), { success: true });
  assert.deepEqual(calls, [['select', 'g1', [1, 2]], ['unpause', 'g1']]);
  assert.equal(task.awaitingFiles, null);
  assert.deepEqual(task.leftoverFiles, [inDl('Pack', 'sample.mkv')], 'the file left out is removed at the end');
  assert.deepEqual(await manager.selectTorrentFiles('t1', [1]), { success: false, error: 'NO_CHOICE_PENDING' });
});

test('a torrent paused by the user stays paused after the choice', async () => {
  const { manager, calls } = fakeManager(files, { paused: true });
  await manager._offerFileChoice('t1', 'g1');
  await manager.selectTorrentFiles('t1', [1]);
  assert.deepEqual(calls, [['select', 'g1', [1]]]);
});

test('aria2 adds the files of a torrent paused', () => {
  const source = fs.readFileSync(path.join(__dirname, '../electron/aria2-engine.js'), 'utf8');
  assert.match(source, /'--pause-metadata=true'/);
});

test('a torrent never writes over a file the user already has', async () => {
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-torrent-'));
  fs.writeFileSync(path.join(dir, 'setup.exe'), 'the user\'s own file');
  const moves = [];
  let current = dir;
  const calls = [];
  const manager = {
    language: 'fr', tasks: new Map([['t1', { options: {}, isPaused: false, finished: false, isCancelled: false }]]),
    sendLog() {}, sendToWindow() {}, _finishTask() {},
    aria2: {
      getFiles: async () => [{ index: 1, path: path.join(current, 'setup.exe'), length: 9 }],
      tellStatus: async () => ({ dir, bittorrent: { info: { name: 'setup.exe' } } }),
      changeDir: async (gid, to) => { moves.push(to); current = to; },
      unpause: async (gid) => calls.push(['unpause', gid]),
    },
  };
  for (const name of ['_offerFileChoice', '_keepUserFiles', '_sendFileChoice']) manager[name] = proto[name];
  await manager._offerFileChoice('t1', 'g1');
  assert.deepEqual(moves, [path.join(dir, 'setup.exe (Aval)')], 'moved to a folder of its own');
  assert.deepEqual(calls, [['unpause', 'g1']]);
  assert.equal(fs.readFileSync(path.join(dir, 'setup.exe'), 'utf8'), 'the user\'s own file');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a metalink with several files waits for the choice, then starts only those chosen', async () => {
  const calls = [];
  const sent = [];
  const task = { options: { title: 'Pack' }, isPaused: false, finished: false, isCancelled: false, gid: 'm1' };
  const byGid = { m1: inDl('a.iso'), m2: inDl('b.iso'), m3: inDl('c.exe') };
  const manager = {
    language: 'fr', tasks: new Map([['t1', task]]), gidToTask: new Map([['m1', 't1'], ['m2', 't1'], ['m3', 't1']]),
    sendLog() {}, sendToWindow: (channel, data) => sent.push([channel, data]),
    aria2: {
      getFiles: async (gid) => [{ index: 1, path: byGid[gid], length: 10 }],
      tellStatus: async () => ({ dir: DL }),
      unpause: async (gid) => calls.push(['unpause', gid]),
      remove: async (gid) => calls.push(['remove', gid]),
    },
  };
  for (const name of ['_offerMetalinkChoice', '_sendFileChoice', 'selectTorrentFiles']) manager[name] = proto[name];
  await manager._offerMetalinkChoice('t1', ['m1', 'm2', 'm3']);
  assert.deepEqual(calls, [], 'nothing starts before the choice');
  assert.deepEqual(sent.find(([c]) => c === 'torrent-files')[1].files.map((f) => f.path), ['a.iso', 'b.iso', 'c.exe']);
  assert.deepEqual(await manager.selectTorrentFiles('t1', [2]), { success: true });
  assert.deepEqual(calls, [['remove', 'm1'], ['remove', 'm3'], ['unpause', 'm2']]);
  assert.equal(task.gid, 'm2');
  assert.equal(manager.gidToTask.has('m3'), false);
});
