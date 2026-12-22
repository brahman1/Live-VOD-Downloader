'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('Windows: a shared trial folder made beforehand as a link is not used', { skip: process.platform !== 'win32' }, () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { TrialClock } = require('../electron/license');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-trial-'));
  const elsewhere = path.join(root, 'elsewhere');
  const programData = path.join(root, 'ProgramData');
  const userData = path.join(root, 'user');
  fs.mkdirSync(elsewhere);
  fs.mkdirSync(programData);
  fs.mkdirSync(userData);
  fs.symlinkSync(elsewhere, path.join(programData, 'LiveAndVODDownloader'), 'junction');
  const values = {};
  const store = { get: (k, d) => (k in values ? values[k] : d), set: (k, v) => { values[k] = v; } };
  const clock = new TrialClock({ store, userDataDir: userData, platform: 'win32', env: { PROGRAMDATA: programData } });
  assert.equal(path.dirname(clock.globalFile), userData);
  fs.rmSync(root, { recursive: true, force: true });
});
