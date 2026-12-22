'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const mac = require('../electron/ytdlp-mac');
const { verifyDetached } = require('../electron/openpgp-verify');

// A signing key of our own, standing in for yt-dlp's.
const TEST_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KEY = (({ n, e }) => ({ n, e }))(TEST_KEYS.publicKey.export({ format: 'jwk' }));

/** A detached OpenPGP signature of `data`, as `gpg --detach-sign` writes it (version 4, RSA, SHA-256). */
function sign(data, privateKey = TEST_KEYS.privateKey) {
  const hashed = Buffer.from([4, 0, 1, 8, 0, 0]);
  const trailer = Buffer.from([4, 0xff, 0, 0, 0, hashed.length]);
  let value = crypto.createSign('sha256').update(data).update(hashed).update(trailer).sign(privateKey);
  while (value[0] === 0) value = value.subarray(1);
  const bits = Buffer.alloc(2);
  bits.writeUInt16BE(value.length * 8 - Math.clz32(value[0]) + 24);
  const body = Buffer.concat([hashed, Buffer.from([0, 0, 0xab, 0xcd]), bits, value]);
  return Buffer.concat([Buffer.from([0xc2, ((body.length - 192) >> 8) + 192, (body.length - 192) & 0xff]), body]);
}

const bytesOf = (buffer) => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length);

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

/** A folder as Aval leaves it after an update: named after its version, and remembered. */
function installed(user, version) {
  const dir = folder(path.join(user, `${mac.UPDATE_PREFIX}${version}`), version);
  fs.mkdirSync(path.join(dir, '_internal'));
  fs.writeFileSync(path.join(dir, '_internal', 'lib.so'), 'library');
  mac.remember(user, dir);
  return dir;
}

const ZIP_BYTES = Buffer.from('a yt-dlp zip');
const ZIP_HASH = crypto.createHash('sha256').update(ZIP_BYTES).digest('hex');

/** A fetch that answers like GitHub for release `latest`. */
function fakeGitHub(latest, { hash = ZIP_HASH, signed = true } = {}) {
  const sums = Buffer.from(`${'1'.repeat(64)}  yt-dlp_macos\n${hash}  yt-dlp_macos.zip\n${'2'.repeat(64)}  yt-dlp.exe\n`);
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    calls.push(url);
    if (url.endsWith('/releases/latest')) {
      assert.equal(options.redirect, 'manual');
      return { ok: false, status: 302, headers: { get: (h) => (h === 'location' ? `https://github.com/yt-dlp/yt-dlp/releases/tag/${latest}` : null) } };
    }
    if (url.endsWith('/SHA2-256SUMS')) return { ok: true, status: 200, arrayBuffer: async () => bytesOf(sums) };
    if (url.endsWith('/SHA2-256SUMS.sig')) {
      // Unsigned: a signature of something else, as someone without the key could give.
      return { ok: true, status: 200, arrayBuffer: async () => bytesOf(sign(signed ? sums : Buffer.from('other'))) };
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
    installed(t.user, '2026.12.06');
    installed(t.user, '2026.12.12');
    assert.equal(mac.current(t.bundled, t.user).bundled, true);
    installed(t.user, '2026.12.20');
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
    const old = installed(t.user, '2026.12.06');
    const used = installed(t.user, '2026.12.20');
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
      signingKey: TEST_KEY,
      notBefore: 0,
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
    assert.deepEqual(fs.readdirSync(t.user).sort(), [mac.INSTALLED_FILE, `${mac.UPDATE_PREFIX}2026.12.20`]);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(t.user, mac.INSTALLED_FILE)).mode & 0o777, 0o600);
    assert.ok(gh.calls.some(url => url.endsWith('/SHA2-256SUMS.sig')), 'the signature of the checksums is asked for');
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
      signingKey: TEST_KEY,
      notBefore: 0,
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
      signingKey: TEST_KEY,
      notBefore: 0,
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

test('checksums that yt-dlp did not sign are refused before anything is downloaded', async () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    for (const options of [{ gh: fakeGitHub('2026.12.20', { signed: false }), signingKey: TEST_KEY, notBefore: 0 }, { gh: fakeGitHub('2026.12.20') /* yt-dlp's real key */ }]) {
      const result = await mac.update({ bundledBinDir: t.bundled, userBinDir: t.user, fetchFn: options.gh.fetchFn, signingKey: options.signingKey, notBefore: options.notBefore,
        unzip: async () => assert.fail('nothing to unpack'), runExe: async () => assert.fail('nothing to run') });
      assert.equal(result.updated, false);
      assert.match(result.error, /not signed by yt-dlp/);
      assert.equal(options.gh.calls.some(url => url.endsWith('.zip')), false);
      assert.deepEqual(fs.readdirSync(t.user), []);
    }
  } finally {
    t.done();
  }
});

test('the embedded key is yt-dlp\'s, and checks a real release of theirs', () => {
  const key = mac.YTDLP_SIGNING_KEY;
  // The key's fingerprint, as OpenPGP computes it (version 4, RSA).
  const mpi = (text) => {
    const value = Buffer.from(text, 'base64url');
    const bits = Buffer.alloc(2);
    bits.writeUInt16BE(value.length * 8 - Math.clz32(value[0]) + 24);
    return Buffer.concat([bits, value]);
  };
  const created = Buffer.alloc(4);
  created.writeUInt32BE(1677455406); // when yt-dlp made its key
  const body = Buffer.concat([Buffer.from([4]), created, Buffer.from([1]), mpi(key.n), mpi(key.e)]);
  const head = Buffer.from([0x99, body.length >> 8, body.length & 0xff]);
  assert.equal(crypto.createHash('sha1').update(head).update(body).digest('hex').toUpperCase(), 'AC0CBBE6848D6A873464AF4E57CF65933B5A7581');

  const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name));
  const sums = fixture('yt-dlp-2026.12.12-SHA2-256SUMS');
  const signature = fixture('yt-dlp-2026.12.12-SHA2-256SUMS.sig');
  assert.equal(verifyDetached(sums, signature, key), true);
  const changed = Buffer.from(sums);
  changed[0] ^= 1;
  assert.equal(verifyDetached(changed, signature, key), false, 'one changed byte');
  assert.equal(verifyDetached(sums, signature, TEST_KEY), false, 'another key');
  assert.equal(verifyDetached(sums, signature.subarray(0, 200), key), false, 'a signature cut short');
  assert.equal(verifyDetached(sums, Buffer.alloc(0), key), false);
  assert.equal(verifyDetached(sums, sign(sums), TEST_KEY), true, 'our own test signature is well formed');
});

test('a downloaded yt-dlp runs only while it is what Aval installed', () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    // Dropped there by something else: never remembered, never run.
    folder(path.join(t.user, `${mac.UPDATE_PREFIX}2027.03.03`), '2027.03.03');
    assert.equal(mac.current(t.bundled, t.user).bundled, true);
    // Installed by Aval, but under a name that is not its version.
    const misnamed = folder(path.join(t.user, `${mac.UPDATE_PREFIX}2027.09.09`), '2027.02.02');
    fs.writeFileSync(path.join(t.user, mac.INSTALLED_FILE), JSON.stringify({ '2027.02.02': mac.folderDigest(misnamed) }));
    assert.equal(mac.current(t.bundled, t.user).bundled, true);

    const dir = installed(t.user, '2027.01.01');
    assert.equal(mac.current(t.bundled, t.user).dir, dir);
    // Its program replaced: seen at the next start.
    fs.writeFileSync(path.join(dir, mac.EXE), '#!/bin/sh\necho changed\n');
    assert.equal(mac.current(t.bundled, t.user).bundled, true);
    // A library changed, a file added or a link set in place of a file: a different digest.
    const other = installed(t.user, '2027.01.02');
    const before = mac.folderDigest(other);
    fs.writeFileSync(path.join(other, '_internal', 'lib.so'), 'LIBRARY');
    assert.notEqual(mac.folderDigest(other), before);
    fs.writeFileSync(path.join(other, '_internal', 'lib.so'), 'library');
    assert.equal(mac.folderDigest(other), before);
    fs.writeFileSync(path.join(other, '_internal', 'extra.py'), '');
    assert.notEqual(mac.folderDigest(other), before);
    fs.rmSync(path.join(other, '_internal', 'extra.py'));
    if (process.platform !== 'win32') {
      fs.rmSync(path.join(other, '_internal', 'lib.so'));
      fs.symlinkSync(path.join(t.root, 'elsewhere'), path.join(other, '_internal', 'lib.so'));
      assert.notEqual(mac.folderDigest(other), before);
      // The folder itself replaced by a link.
      const linked = path.join(t.user, `${mac.UPDATE_PREFIX}2027.05.05`);
      fs.symlinkSync(dir, linked);
      assert.equal(mac.isInstalled(t.user, linked), false);
    }
  } finally {
    t.done();
  }
});

test('a signed list older than the yt-dlp shipped with Aval is refused before any download', async () => {
  const t = tmp();
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    const gh = fakeGitHub('2026.12.20');
    // Our test signatures carry no date: they count as older than any release.
    const result = await mac.update({ bundledBinDir: t.bundled, userBinDir: t.user, fetchFn: gh.fetchFn, signingKey: TEST_KEY, notBefore: 1,
      unzip: async () => assert.fail('nothing to unpack'), runExe: async () => assert.fail('nothing to run') });
    assert.equal(result.updated, false);
    assert.match(result.error, /older than the yt-dlp shipped/);
    assert.equal(gh.calls.some(url => url.endsWith('.zip')), false);
  } finally {
    t.done();
  }
});

test('with the Keychain, only a sealed record of what Aval installed counts', () => {
  const t = tmp();
  const fakeBox = (usable) => ({
    usable: () => usable,
    sealed: (value) => typeof value === 'string' && value.startsWith('enc:v1:'),
    seal: (text) => `enc:v1:${Buffer.from(text).toString('base64')}`,
    open: (value) => Buffer.from(value.slice(7), 'base64').toString(),
  });
  try {
    folder(path.join(t.bundled, mac.DIR_NAME), '2026.12.12');
    // Written before the Keychain was in use: not sealed.
    const plain = installed(t.user, '2027.01.01');
    assert.equal(mac.current(t.bundled, t.user).dir, plain);
    mac.protect(fakeBox(true));
    assert.equal(mac.current(t.bundled, t.user).bundled, true, 'a record anyone could have written no longer counts');
    const sealed = installed(t.user, '2027.01.02');
    assert.match(fs.readFileSync(path.join(t.user, mac.INSTALLED_FILE), 'utf8'), /^enc:v1:/);
    assert.equal(mac.current(t.bundled, t.user).dir, sealed);
    // The Keychain not answering: a sealed record cannot be read, the bundled yt-dlp is used.
    mac.protect(fakeBox(false));
    assert.equal(mac.current(t.bundled, t.user).bundled, true);
  } finally {
    mac.protect(null);
    t.done();
  }
});
