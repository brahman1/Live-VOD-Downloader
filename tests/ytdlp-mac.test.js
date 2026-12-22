'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const mac = require('../electron/ytdlp-mac');

function tmp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ytdlp-mac-'));
  const bundled = path.join(root, 'bundled');
  const user = path.join(root, 'user');
  fs.mkdirSync(bundled);
  fs.mkdirSync(user);
  return { root, bundled, user, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function folder(dir, version) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, mac.EXE), '#!/bin/sh\n');
  if (version) fs.writeFileSync(path.join(dir, mac.VERSION_FILE), `${version}\n`);
  return dir;
}

const ZIP_BYTES = Buffer.from('a yt-dlp zip');
const ZIP_HASH = crypto.createHash('sha256').update(ZIP_BYTES).digest('hex');

/** A fetch that answers like GitHub for release `latest`. */
function fakeGitHub(latest, { hash = ZIP_HASH } = {}) {
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    calls.push(url);
    if (url.endsWith('/releases/latest')) {
      assert.equal(options.redirect, 'manual');
      return { ok: false, status: 302, headers: { get: (h) => (h === 'location' ? `https://github.com/yt-dlp/yt-dlp/releases/tag/${latest}` : null) } };
    }
    if (url.endsWith('/SHA2-256SUMS')) {
      return { ok: true, status: 200, text: async () => `${'1'.repeat(64)}  yt-dlp_macos\n${hash}  yt-dlp_macos.zip\n${'2'.repeat(64)}  yt-dlp.exe\n` };
    }
    if (url.endsWith('/yt-dlp_macos.zip')) {
      return { ok: true, status: 200, body: new Blob([ZIP_BYTES]).stream() };
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fetchFn, calls };
}

test('yt-dlp versions compare by date, then by the extra number', () => {
  assert.equal(mac.compareVersions('2026.12.12', '2026.12.06'), 1);
  assert.equal(mac.compareVersions('2026.12.12', '2026.12.12'), 0);
  assert.equal(mac.compareVersions('2026.12.12', '2026.12.12.1'), -1);
  assert.equal(mac.compareVersions('2027.01.02', '2026.12.31'), 1);
});

test('macOS runs the newest yt-dlp folder, the bundled one on a tie', () => {
  const t = tmp();
  try {
    assert.equal(mac.current(t.bundled, t.user), null);
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    assert.equal(mac.current(t.bundled, t.user).bundled, true);
    folder(path.join(t.user, `${mac.UPDATE_PREFIX}2026.12.06`), '2026.12.06');
    folder(path.join(t.user, `${mac.UPDATE_PREFIX}2026.12.12`), '2026.12.12');
    assert.equal(mac.current(t.bundled, t.user).bundled, true);
    folder(path.join(t.user, `${mac.UPDATE_PREFIX}2026.12.20`), '2026.12.20');
    const newest = mac.current(t.bundled, t.user);
    assert.equal(newest.version, '2026.12.20');
    assert.equal(newest.exe, path.join(t.user, `${mac.UPDATE_PREFIX}2026.12.20`, mac.EXE));
    // A folder without its version file or its program is not used.
    folder(path.join(t.user, `${mac.UPDATE_PREFIX}2027.01.01`));
    fs.mkdirSync(path.join(t.user, `${mac.UPDATE_PREFIX}2027.02.01`));
    fs.writeFileSync(path.join(t.user, `${mac.UPDATE_PREFIX}2027.02.01`, mac.VERSION_FILE), '2027.02.01\n');
    assert.equal(mac.current(t.bundled, t.user).version, '2026.12.20');
  } finally {
    t.done();
  }
});

test('only downloaded yt-dlp folders other than the one in use are removed', () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    const old = folder(path.join(t.user, `${mac.UPDATE_PREFIX}2026.12.06`), '2026.12.06');
    const used = folder(path.join(t.user, `${mac.UPDATE_PREFIX}2026.12.20`), '2026.12.20');
    const leftover = fs.mkdtempSync(path.join(t.user, '.yt-dlp-update-'));
    fs.writeFileSync(path.join(t.user, 'ffmpeg'), 'x');
    assert.equal(mac.pruneOld(t.bundled, t.user), 2);
    assert.equal(fs.existsSync(old), false);
    assert.equal(fs.existsSync(leftover), false);
    assert.equal(fs.existsSync(used), true);
    assert.equal(fs.existsSync(path.join(t.user, 'ffmpeg')), true);
    assert.equal(fs.existsSync(path.join(t.bundled, mac.DIR_NAME)), true);
  } finally {
    t.done();
  }
});

test('an up-to-date yt-dlp is not downloaded again', async () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    const gh = fakeGitHub('2026.12.12');
    const result = await mac.update({ bundledBinDir: t.bundled, userBinDir: t.user, fetchFn: gh.fetchFn });
    assert.deepEqual(result, { updated: false, version: '2026.12.12' });
    assert.equal(gh.calls.length, 1);
  } finally {
    t.done();
  }
});

test('a newer yt-dlp is checked, unpacked into its own folder, then used', async () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    const gh = fakeGitHub('2026.12.20');
    const ran = [];
    const result = await mac.update({
      bundledBinDir: t.bundled,
      userBinDir: t.user,
      fetchFn: gh.fetchFn,
      unzip: async (zip, dir) => {
        assert.deepEqual(fs.readFileSync(zip), ZIP_BYTES);
        folder(dir);
      },
      runExe: async (exe, args) => {
        ran.push([path.basename(exe), args]);
        return '2026.12.20\n';
      },
    });
    assert.deepEqual(result, { updated: true, version: '2026.12.20' });
    assert.deepEqual(ran, [[mac.EXE, ['--ignore-config', '--version']]]);
    assert.equal(mac.current(t.bundled, t.user).version, '2026.12.20');
    assert.deepEqual(fs.readdirSync(t.user), [`${mac.UPDATE_PREFIX}2026.12.20`]);
  } finally {
    t.done();
  }
});

test('a yt-dlp zip with another SHA-256 is rejected and nothing changes', async () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    const gh = fakeGitHub('2026.12.20', { hash: 'f'.repeat(64) });
    let unpacked = false;
    const result = await mac.update({
      bundledBinDir: t.bundled,
      userBinDir: t.user,
      fetchFn: gh.fetchFn,
      unzip: async () => { unpacked = true; },
      runExe: async () => '2026.12.20',
    });
    assert.equal(result.updated, false);
    assert.equal(result.version, '2026.12.12');
    assert.match(result.error, /SHA-256 mismatch/);
    assert.equal(unpacked, false);
    assert.deepEqual(fs.readdirSync(t.user), []);
    assert.equal(mac.current(t.bundled, t.user).version, '2026.12.12');
  } finally {
    t.done();
  }
});

test('a new yt-dlp that does not start as the expected version is not used', async () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    const result = await mac.update({
      bundledBinDir: t.bundled,
      userBinDir: t.user,
      fetchFn: fakeGitHub('2026.12.20').fetchFn,
      unzip: async (zip, dir) => folder(dir),
      runExe: async () => { throw new Error('killed'); },
    });
    assert.equal(result.updated, false);
    assert.match(result.error, /killed/);
    assert.deepEqual(fs.readdirSync(t.user), []);
  } finally {
    t.done();
  }
});

test('two update requests at once share one download', async () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    const gh = fakeGitHub('2026.12.12');
    const options = { bundledBinDir: t.bundled, userBinDir: t.user, fetchFn: gh.fetchFn };
    const [a, b] = await Promise.all([mac.update(options), mac.update(options)]);
    assert.deepEqual(a, b);
    assert.equal(gh.calls.length, 1);
  } finally {
    t.done();
  }
});
