'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { EventEmitter } = require('events');

const { removeYtDlpLeftovers, scheduleLeftoverCleanup, MIN_AGE_MS, RUN_MARGIN_MS } = require('../electron/temp-cleanup');
const { trackRun, oldestRunStart } = require('../electron/yt-dlp-runs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aval-cleanup-'));
}

/** A folder like the ones yt-dlp unpacks itself into, dated `ageMs` ago. */
function leftover(dir, name, { marker = true, ageMs = 2 * MIN_AGE_MS } = {}) {
  const folder = path.join(dir, name);
  fs.mkdirSync(path.join(folder, 'certifi'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'base_library.zip'), 'x');
  if (marker) fs.mkdirSync(path.join(folder, 'yt_dlp_ejs', 'yt'), { recursive: true });
  const when = new Date(Date.now() - ageMs);
  fs.utimesSync(folder, when, when);
  return folder;
}

test('the old folders yt-dlp left behind are removed', async () => {
  const dir = tempDir();
  try {
    const mac = leftover(dir, '_MEI00015bd8bowN7E');
    const windows = leftover(dir, '_MEI123456');
    const result = await removeYtDlpLeftovers({ dir });
    assert.deepEqual(result, { removed: 2, failed: 0 });
    assert.equal(fs.existsSync(mac), false);
    assert.equal(fs.existsSync(windows), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('another program\'s folders, recent ones and look-alikes are left alone', async () => {
  const dir = tempDir();
  try {
    const otherProgram = leftover(dir, '_MEI222222', { marker: false });
    const running = leftover(dir, '_MEI333333', { ageMs: 60 * 1000 });
    const lookAlike = leftover(dir, 'my_MEI444444');
    fs.writeFileSync(path.join(dir, '_MEI555555'), 'a file, not a folder');
    const target = leftover(dir, 'target');
    const kept = [otherProgram, running, lookAlike, path.join(dir, '_MEI555555'), target];
    // Windows only lets an administrator (or developer mode) make a link: that check is skipped there.
    try {
      fs.symlinkSync(target, path.join(dir, '_MEI666666'), 'dir');
      kept.push(path.join(dir, '_MEI666666'));
    } catch (_) { /* no link on this machine */ }
    const result = await removeYtDlpLeftovers({ dir });
    assert.deepEqual(result, { removed: 0, failed: 0 });
    for (const keptPath of kept) assert.equal(fs.existsSync(keptPath), true, keptPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a folder that cannot be removed is counted and the rest goes on', async () => {
  const dir = tempDir();
  try {
    leftover(dir, '_MEI000001');
    leftover(dir, '_MEI000002');
    const fsp = { ...fs.promises, rm: async (folder, options) => {
      if (folder.endsWith('_MEI000001')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      return fs.promises.rm(folder, options);
    } };
    const result = await removeYtDlpLeftovers({ dir, fsp });
    assert.deepEqual(result, { removed: 1, failed: 1 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing temporary folder is not an error', async () => {
  assert.deepEqual(await removeYtDlpLeftovers({ dir: path.join(os.tmpdir(), 'aval-does-not-exist-1234') }), { removed: 0, failed: 0 });
});

test('a running download keeps its folder, older leftovers still go', async () => {
  const dir = tempDir();
  try {
    // A live started 3 hours ago, its folder unpacked a minute later; leftovers from 5 and 2 hours ago.
    const liveStart = Date.now() - 3 * MIN_AGE_MS;
    const beforeLive = leftover(dir, '_MEI000010', { ageMs: 5 * MIN_AGE_MS });
    const liveFolder = leftover(dir, '_MEI000011', { ageMs: 3 * MIN_AGE_MS - 60 * 1000 });
    const afterLive = leftover(dir, '_MEI000012', { ageMs: 2 * MIN_AGE_MS });
    const result = await removeYtDlpLeftovers({ dir, notAfter: liveStart - RUN_MARGIN_MS });
    assert.deepEqual(result, { removed: 1, failed: 0 });
    assert.equal(fs.existsSync(beforeLive), false);
    assert.equal(fs.existsSync(liveFolder), true);
    assert.equal(fs.existsSync(afterLive), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Aval knows the oldest yt-dlp it still has running', () => {
  const first = new EventEmitter();
  const second = new EventEmitter();
  const base = oldestRunStart();
  assert.equal(base, null);
  trackRun(first, 1000);
  trackRun(second, 2000);
  assert.equal(oldestRunStart(), 1000);
  first.emit('exit', 0);
  assert.equal(oldestRunStart(), 2000);
  second.emit('error', new Error('spawn failed'));
  assert.equal(oldestRunStart(), null);
  assert.equal(trackRun(undefined), undefined);
});

test('the hourly cleanup spares running downloads and never overlaps itself', async () => {
  const calls = [];
  let release;
  const clean = (options) => { calls.push(options); return new Promise((resolve) => { release = () => resolve({ removed: 2, failed: 0 }); }); };
  const timers = [];
  const lines = [];
  let oldest = 50 * 60 * 1000;
  const cleanup = scheduleLeftoverCleanup({
    oldestRunStart: () => oldest,
    clean,
    log: (line) => lines.push(line),
    setTimer: (fn, ms) => { timers.push(['once', ms]); return { unref() {} }; },
    setRepeat: (fn, ms) => { timers.push(['every', ms]); return { unref() {} }; },
  });
  assert.deepEqual(timers, [['once', 15000], ['every', 60 * 60 * 1000]]);
  const pass = cleanup.run();
  assert.equal(await cleanup.run(), null, 'a second pass waits for the first');
  release();
  assert.deepEqual(await pass, { removed: 2, failed: 0 });
  assert.deepEqual(calls, [{ notAfter: oldest - RUN_MARGIN_MS }]);
  assert.match(lines[0], /2 removed, 0 left/);
  oldest = null;
  const next = cleanup.run();
  release();
  await next;
  assert.deepEqual(calls[1], { notAfter: Infinity });
  cleanup.stop();
});
