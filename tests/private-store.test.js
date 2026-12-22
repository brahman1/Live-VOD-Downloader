'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SimpleStore } = require('../electron/simple-store');

test('the settings file is written whole and kept private', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-store-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{"old":1}', { mode: 0o644 });
  const store = new SimpleStore('config', () => dir);
  store.set('bridge_token', 'x');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { old: 1, bridge_token: 'x' });
  assert.deepEqual(fs.readdirSync(dir), ['config.json'], 'no temporary file left behind');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- Secrets encrypted with the account's key (secret-box.js) ---------------------------------

const { secretBox } = require('../electron/secret-box');

/** Electron's safeStorage, as far as the box uses it: a key only this "account" has. */
function fakeSafeStorage({ key = 7, available = true, backend } = {}) {
  const flip = (buffer) => Buffer.from(buffer.map((byte) => byte ^ key));
  return {
    isEncryptionAvailable: () => available,
    ...(backend ? { getSelectedStorageBackend: () => backend } : {}),
    encryptString: (text) => flip(Buffer.from(`ok:${text}`, 'utf8')),
    decryptString: (buffer) => {
      const text = flip(buffer).toString('utf8');
      if (!text.startsWith('ok:')) throw new Error('not for this account');
      return text.slice(3);
    },
  };
}

test('the bridge token and the licence key are kept encrypted, the rest stays readable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-store-'));
  const file = path.join(dir, 'config.json');
  try {
    const store = new SimpleStore('config', () => dir, { secrets: ['bridge_token', 'license_key'], box: secretBox(fakeSafeStorage()) });
    store.set('bridge_token', 'a'.repeat(64));
    store.set('license_key', 'AAAA-BBBB');
    store.set('output_folder', 'D:\\Downloads');
    const onDisk = fs.readFileSync(file, 'utf8');
    assert.ok(!onDisk.includes('a'.repeat(64)) && !onDisk.includes('AAAA-BBBB'), 'neither secret is in the file');
    assert.match(JSON.parse(onDisk).bridge_token, /^enc:v1:/);
    assert.equal(JSON.parse(onDisk).output_folder, 'D:\\Downloads');
    assert.equal(store.get('bridge_token', ''), 'a'.repeat(64));
    assert.equal(store.get('license_key'), 'AAAA-BBBB');
    assert.equal(store.get('missing', 'default'), 'default');

    // The file copied to another account or another computer: its secrets cannot be read there.
    const elsewhere = new SimpleStore('config', () => dir, { secrets: ['bridge_token', 'license_key'], box: secretBox(fakeSafeStorage({ key: 9 })) });
    assert.equal(elsewhere.get('bridge_token', ''), '');
    assert.equal(elsewhere.get('license_key'), '');
    assert.equal(elsewhere.get('output_folder'), 'D:\\Downloads');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a secret left in clear by an older version is encrypted the first time it is read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-store-'));
  const file = path.join(dir, 'config.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ bridge_token: 'b'.repeat(64), settings: { language: 'fr' } }));
    const store = new SimpleStore('config', () => dir, { secrets: ['bridge_token'], box: secretBox(fakeSafeStorage()) });
    assert.equal(store.get('bridge_token'), 'b'.repeat(64), 'the pairing is kept');
    assert.ok(!fs.readFileSync(file, 'utf8').includes('b'.repeat(64)));
    assert.equal(store.get('bridge_token'), 'b'.repeat(64));
    assert.deepEqual(store.get('settings'), { language: 'fr' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('where the system offers no key, the store works as before', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-store-'));
  try {
    for (const storage of [fakeSafeStorage({ available: false }), fakeSafeStorage({ backend: 'basic_text' }), null]) {
      const box = secretBox(storage, { platform: 'linux' });
      assert.equal(box.usable(), false);
      const store = new SimpleStore('config', () => dir, { secrets: ['bridge_token'], box });
      store.set('bridge_token', 'c'.repeat(64));
      assert.equal(store.get('bridge_token'), 'c'.repeat(64));
    }
    assert.equal(secretBox(fakeSafeStorage({ backend: 'gnome_libsecret' }), { platform: 'linux' }).usable(), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
