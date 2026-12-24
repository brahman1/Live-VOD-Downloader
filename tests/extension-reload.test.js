'use strict';

// The extension loaded from the app's folder follows the app's updates: the app tells it which
// version is in the folder, and it reloads itself when that one is newer.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { background, TOKEN } = require('./helpers/fake-browser');
const { shippedExtension, extensionIdFromKey, BUNDLED_PUBLIC_KEY, STORE_IDS, FIREFOX_ID } = require('../electron/native-setup');

/** An extension running `running`, told by the app that `shipped` is in the folder. */
async function told(running, shipped, stored = {}) {
  const browser = background({ stored });
  let reloads = 0;
  const { chrome } = browser.context;
  chrome.runtime.getManifest = () => ({ version: running });
  chrome.runtime.reload = () => { reloads += 1; };
  await browser.context.onNativeMessage({ type: 'paired', token: TOKEN, port: 9090, ...(shipped === undefined ? {} : { extension: shipped }) });
  return { reloads, storage: browser.storage };
}

test('a newer extension in the folder: the extension reloads itself, once', async () => {
  const first = await told('3.5.2', '3.6.0');
  assert.equal(first.reloads, 1);
  assert.equal(first.storage.reloadedFor, '3.6.0');
  // The browser still gives the old one after the reload: it is not tried again for that version.
  assert.equal((await told('3.5.2', '3.6.0', { reloadedFor: '3.6.0' })).reloads, 0);
  // A later version is a new reason.
  assert.equal((await told('3.5.2', '3.6.1', { reloadedFor: '3.6.0' })).reloads, 1);
});

test('the same version, an older one or none: nothing happens', async () => {
  for (const shipped of ['3.5.2', '3.5.1', '3.5', '2.99.99', undefined]) {
    assert.equal((await told('3.5.2', shipped)).reloads, 0, String(shipped));
  }
  // Numbers are compared as numbers.
  assert.equal((await told('3.9.0', '3.10.0')).reloads, 1);
  assert.equal((await told('3.10.0', '3.9.9')).reloads, 0);
});

test('what is not a version is ignored', async () => {
  for (const shipped of ['', 'latest', '9', '4.0.0-beta', '4..0', ' 4.0.0', '4.0.0.0.0', 400, null, { version: '4.0.0' }, '9'.repeat(40) + '.0']) {
    assert.equal((await told('3.5.2', shipped)).reloads, 0, JSON.stringify(shipped));
  }
});

test('the pairing is kept whatever the version says', async () => {
  const { storage } = await told('3.5.2', 'latest');
  assert.equal(storage.token, TOKEN);
});

test('the app tells the version to the extension of its own folder, and to no other', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-ext-'));
  try {
    const own = `chrome-extension://${extensionIdFromKey(BUNDLED_PUBLIC_KEY)}/`;
    assert.deepEqual(shippedExtension(own, dir), {}, 'no manifest');
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: '3.6.0' }));
    assert.deepEqual(shippedExtension(own, dir), { extension: '3.6.0' });
    for (const other of [`chrome-extension://${STORE_IDS.chrome}/`, `chrome-extension://${STORE_IDS.edge}/`, `firefox:${FIREFOX_ID}`, '', undefined]) {
      assert.deepEqual(shippedExtension(other, dir), {}, String(other));
    }
    fs.writeFileSync(path.join(dir, 'manifest.json'), '{ not json');
    assert.deepEqual(shippedExtension(own, dir), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
