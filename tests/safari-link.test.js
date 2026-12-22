'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SafariPairing, SharedSessions, groupFolder, GROUP_ID } = require('../electron/safari-link');
const { toNetscape, cleanCookies } = require('../electron/native-bridge');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aval-safari-'));

test('the pairing goes to the App Group folder, only from Aval\'s own signed build', async () => {
  const home = tmp();
  try {
    let pairing = { token: 'a'.repeat(64), port: 9090, language: 'fr' };
    const own = new SafariPairing({ home, platform: 'darwin', getPairing: () => pairing, isOwnBuild: async () => true });
    assert.equal(await own.refresh(), true);
    const file = path.join(groupFolder(home), 'bridge.json');
    assert.ok(file.includes(path.join('Library', 'Group Containers', GROUP_ID)));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), pairing);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'only the user can read it');
    pairing = { ...pairing, port: 9091 };
    await own.refresh();
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).port, 9091, 'kept up to date');

    // Left from before with open rights, or a link set in its place: neither is kept nor followed.
    if (process.platform !== 'win32') {
      const elsewhere = path.join(home, 'elsewhere');
      fs.writeFileSync(elsewhere, 'untouched');
      fs.symlinkSync(elsewhere, `${file}.tmp`);
      fs.chmodSync(groupFolder(home), 0o755);
      pairing = { ...pairing, port: 9092 };
      assert.equal(await own.refresh(), true);
      assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'untouched');
      assert.equal(fs.lstatSync(file).isFile(), true);
      assert.equal(fs.statSync(groupFolder(home)).mode & 0o777, 0o700);
    }

    const otherHome = tmp();
    const test = new SafariPairing({ home: otherHome, platform: 'darwin', getPairing: () => pairing, isOwnBuild: async () => false });
    assert.equal(await test.refresh(), false, 'a test build never touches the App Group');
    const windows = new SafariPairing({ home: otherHome, platform: 'win32', getPairing: () => pairing, isOwnBuild: async () => true });
    assert.equal(await windows.refresh(), false);
    assert.equal(fs.existsSync(path.join(otherHome, 'Library')), false);
    fs.rmSync(otherHome, { recursive: true, force: true });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a shared sign-in serves its own site only, and only for this run', () => {
  const dir = tmp();
  try {
    const sessions = new SharedSessions({ dir, toNetscape, cleanCookies });
    const { file, count } = sessions.add({
      domains: ['x.com', 'twitter.com'],
      cookies: [
        { domain: '.x.com', name: 'auth_token', value: 'secret', path: '/', secure: true },
        { domain: 'api.twitter.com', name: 'ct0', value: 'v', path: '/' },
        { domain: '.evil.example', name: 'other', value: 'x', path: '/' },
      ],
    });
    assert.equal(count, 2, 'cookies of other sites are dropped');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('evil.example'));
    assert.equal(sessions.fileFor('https://x.com/someone/status/1'), file);
    assert.equal(sessions.fileFor('https://mobile.twitter.com/a'), file);
    assert.equal(sessions.fileFor('https://notx.com/a'), null, 'a look-alike domain is not the site');
    assert.equal(sessions.fileFor('https://www.youtube.com/watch?v=1'), null);
    assert.throws(() => sessions.add({ domains: ['youtube.com'], cookies: [{ domain: '.google.com', name: 'SID', value: 'v' }] }), /NO_SESSION/);
    sessions.clear();
    assert.equal(sessions.fileFor('https://x.com/a'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a sign-in shared for an exact host keeps the cookies of the domain above it, not of a suffix', () => {
  const dir = tmp();
  try {
    const sessions = new SharedSessions({ dir, toNetscape, cleanCookies });
    const { file, count } = sessions.add({
      domains: ['www.example.com'],
      cookies: [
        { domain: '.example.com', name: 'session', value: 'a', path: '/' },
        { domain: 'www.example.com', name: 'prefs', value: 'b', path: '/' },
        { domain: '.com', name: 'wide', value: 'c', path: '/' },
        { domain: 'other.example.com', name: 'sibling', value: 'd', path: '/' },
        { domain: '.ample.com', name: 'lookalike', value: 'e', path: '/' },
      ],
    });
    assert.equal(count, 2);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.includes('session') && text.includes('prefs'));
    assert.ok(!text.includes('wide') && !text.includes('sibling') && !text.includes('lookalike'));
    assert.equal(sessions.fileFor('https://www.example.com/video/1'), file);
    assert.equal(sessions.fileFor('https://example.com/video/1'), null, 'the host that was shared, not the ones beside it');
    assert.equal(sessions.fileFor('https://other.example.com/'), null);
    assert.throws(() => sessions.add({ domains: ['www.example.co.uk'], cookies: [{ domain: '.co.uk', name: 'x', value: 'v' }] }), /NO_SESSION/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
