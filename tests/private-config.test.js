'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { privateArgs, configText } = require('../electron/private-config');

test('cookies go in a private file, never on the command line', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-test-'));
  const cookie = `Cookie: a=1; b="x y"; c=it's`;
  const run = privateArgs(['--add-header', cookie], base);
  assert.equal(run.args[0], '--config-locations');
  assert.ok(!run.args.join(' ').includes('a=1'), 'the cookie value is not an argument');
  const file = run.args[1];
  assert.equal(fs.readFileSync(file, 'utf8'), `--add-header 'Cookie: a=1; b="x y"; c=it'"'"'s'\n`);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }
  run.dispose();
  run.dispose();
  assert.equal(fs.existsSync(path.dirname(file)), false, 'removed when the run ends');
  fs.rmSync(base, { recursive: true, force: true });
});

test('nothing to hide: no file', () => {
  const run = privateArgs([]);
  assert.deepEqual(run.args, []);
});

test('a value cannot add a second option line', () => {
  assert.throws(() => configText(['--add-header', 'Cookie: a=1\n--exec calc']));
  assert.throws(() => configText(['not-an-option']));
  assert.equal(configText(['--no-mtime']), '--no-mtime\n');
});
