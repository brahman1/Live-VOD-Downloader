'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseExpected, verifyFile, aria2Checksum } = require('../electron/checksum');

// Known digests of the ASCII string "hello".
const HELLO = {
  md5: '5d41402abc4b2a76b9719d911017c592',
  sha1: 'aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d',
  sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
};

test('expected checksums are read in the usual published formats', () => {
  assert.deepEqual(parseExpected(HELLO.sha256), { algo: 'sha256', hex: HELLO.sha256 });
  assert.deepEqual(parseExpected(`SHA-256: ${HELLO.sha256.toUpperCase()}`), { algo: 'sha256', hex: HELLO.sha256 });
  assert.deepEqual(parseExpected(`md5=${HELLO.md5}`), { algo: 'md5', hex: HELLO.md5 });
  assert.deepEqual(parseExpected(`${HELLO.sha1}  *setup.exe`), { algo: 'sha1', hex: HELLO.sha1 });
  assert.equal(parseExpected('sha256:abc'), null, 'length must match the algorithm');
  assert.equal(parseExpected('not a hash'), null);
  assert.equal(parseExpected(''), null);
});

test('a file is verified against the expected value', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-sum-'));
  const file = path.join(dir, 'hello.txt');
  fs.writeFileSync(file, 'hello');
  try {
    assert.deepEqual(await verifyFile(file, HELLO.md5), { success: true, algo: 'md5', actual: HELLO.md5, match: true });
    assert.equal((await verifyFile(file, HELLO.sha256.replace(/^2/, '3'))).match, false);
    assert.deepEqual(await verifyFile(file, ''), { success: true, algo: 'sha256', actual: HELLO.sha256, match: null });
    assert.deepEqual(await verifyFile(file, 'xyz'), { success: false, error: 'CHECKSUM_FORMAT' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('aria2 receives its own algorithm names', () => {
  assert.equal(aria2Checksum(HELLO.sha256), `sha-256=${HELLO.sha256}`);
  assert.equal(aria2Checksum(HELLO.sha1), `sha-1=${HELLO.sha1}`);
  assert.equal(aria2Checksum('nope'), null);
});
