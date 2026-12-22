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
