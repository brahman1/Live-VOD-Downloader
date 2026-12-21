'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { removeYtDlpLeftovers, MIN_AGE_MS } = require('../electron/temp-cleanup');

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
