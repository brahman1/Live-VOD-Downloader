'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { verifyRelease, signedText, RELEASE_KEYS } = require('../electron/update-signature');
const { sign, publicKeyOf } = require('../scripts/sign-release');
const { AppUpdater } = require('../electron/app-updater');

// A key made for this test only: the real one never enters the tests.
const { privateKey } = crypto.generateKeyPairSync('ed25519');
const KEYS = [publicKeyOf(privateKey)];
const HASH = 'a'.repeat(64);

test('a release is accepted only with the publisher\'s signature of its version, name and checksum', () => {
  const signature = sign(privateKey, '1.7.8', 'Aval_Setup.exe', HASH);
  const ok = { version: '1.7.8', name: 'Aval_Setup.exe', sha256: HASH, signature };
  assert.equal(verifyRelease(ok, KEYS), true);
  assert.equal(verifyRelease({ ...ok, sha256: HASH.toUpperCase() }, KEYS), true, 'the case of the checksum does not matter');
  assert.equal(verifyRelease({ ...ok, version: '9.9.9' }, KEYS), false, 'an old release cannot be shown as a new one');
  assert.equal(verifyRelease({ ...ok, name: 'Aval_Linux_amd64.deb' }, KEYS), false, 'nor as another platform\'s file');
  assert.equal(verifyRelease({ ...ok, sha256: 'b'.repeat(64) }, KEYS), false);
  assert.equal(verifyRelease({ ...ok, signature: '' }, KEYS), false);
  assert.equal(verifyRelease({ ...ok, signature: 'not base64 !!' }, KEYS), false);
  assert.equal(verifyRelease(ok, [publicKeyOf(crypto.generateKeyPairSync('ed25519').privateKey)]), false, 'another key signs nothing');
  assert.equal(verifyRelease(ok, []), false);
  assert.equal(verifyRelease({ ...ok, version: '1.7.8\n9.9.9' }, KEYS), false, 'no line break can be slipped in');
  assert.throws(() => signedText('1.7.8', '', HASH));
});

test('the app carries a real public key', () => {
  assert.ok(RELEASE_KEYS.length >= 1);
  for (const key of RELEASE_KEYS) assert.equal(Buffer.from(key, 'base64').length, 32);
});

function updaterFor({ signatureText, verifySignature }) {
  const sent = [];
  const fetched = [];
  const fetchFn = async (url) => {
    fetched.push(url);
    if (url.endsWith('.sha256')) return { ok: true, text: async () => `${HASH}  Aval_Setup.exe\n` };
    if (url.endsWith('.sig')) return signatureText === null ? { ok: false, text: async () => 'Not Found' } : { ok: true, text: async () => signatureText };
    throw new Error(`unexpected request: ${url}`);
  };
  const updater = new AppUpdater({
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }),
    fetchFn, getVersion: () => '1.7.7', verifySignature,
  });
  updater.latest = {
    version: '1.7.8', fileName: 'Aval_Setup.exe', isDirectDownload: true,
    downloadUrl: 'https://github.com/brahman1/DownloaderWebSite/releases/download/v1.7.8/Aval_Setup.exe',
    checksumUrl: 'https://github.com/brahman1/DownloaderWebSite/releases/download/v1.7.8/Aval_Setup.exe.sha256',
    signatureUrl: 'https://github.com/brahman1/DownloaderWebSite/releases/download/v1.7.8/Aval_Setup.exe.sig',
  };
  return { updater, sent, fetched };
}

test('an update without a valid signature is refused before the installer is downloaded', async () => {
  const verify = (release) => verifyRelease(release, KEYS);
  for (const signatureText of [null, '', sign(privateKey, '1.7.6', 'Aval_Setup.exe', HASH), sign(privateKey, '1.7.8', 'Aval_Setup.exe', 'c'.repeat(64))]) {
    const { updater, sent, fetched } = updaterFor({ signatureText, verifySignature: verify });
    assert.deepEqual(await updater.download(), { success: false });
    assert.deepEqual(sent.filter(([channel]) => channel === 'app-update-error'), [['app-update-error', 'UPDATE_NOT_SIGNED']]);
    assert.ok(!fetched.some((url) => url.endsWith('.exe')), 'the installer is never fetched');
    assert.equal(updater.updateFilePath, null, 'nothing is kept to install');
  }
});

test('the signature is checked against the announced version, file name and checksum', async () => {
  const seen = [];
  const { updater } = updaterFor({ signatureText: 'sig', verifySignature: (release) => { seen.push(release); return false; } });
  await updater.download();
  assert.deepEqual(seen, [{ version: '1.7.8', name: 'Aval_Setup.exe', sha256: HASH, signature: 'sig' }]);
});
