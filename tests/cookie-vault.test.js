'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CookieVault, useCookieFile, setCookieVault } = require('../electron/cookie-vault');
const { SiteLogin, toNetscape } = require('../electron/site-login');
const { secretBox } = require('../electron/secret-box');

/** A key only this "account" has (see private-store.test.js). */
function fakeBox({ key = 7, available = true } = {}) {
  const flip = (buffer) => Buffer.from(buffer.map((byte) => byte ^ key));
  return secretBox({
    isEncryptionAvailable: () => available,
    encryptString: (text) => flip(Buffer.from(`ok:${text}`, 'utf8')),
    decryptString: (buffer) => {
      const text = flip(buffer).toString('utf8');
      if (!text.startsWith('ok:')) throw new Error('not for this account');
      return text.slice(3);
    },
  });
}

const SIGNED_IN = toNetscape([{ domain: '.twitch.tv', name: 'auth-token', value: 'twitch-secret', path: '/', secure: true, expirationDate: 4102444800 }]);
const SIGNED_OUT = toNetscape([{ domain: '.twitch.tv', name: 'unique_id', value: 'visitor', path: '/', secure: true, expirationDate: 4102444800 }]);

function vaultIn(dir, { busy = () => false, box = fakeBox(), clock = { now: 1_000_000 } } = {}) {
  const login = new SiteLogin({ userDataDir: dir, getSession: () => null, createWindow: () => null, box, isBusy: busy });
  login.vault.now = () => clock.now;
  return { login, vault: login.vault, clock, accounts: path.join(dir, 'accounts') };
}

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aval-vault-'));

test('an account\'s cookies are encrypted on disk, and in clear only while a yt-dlp may use them', () => {
  const dir = tempDir();
  try {
    let running = false;
    const { login, vault, clock, accounts } = vaultIn(dir, { busy: () => running });
    vault.write('twitch', SIGNED_IN);
    assert.deepEqual(fs.readdirSync(accounts), ['twitch.cookies.enc'], 'no plain file left by a sign-in');
    assert.ok(!fs.readFileSync(path.join(accounts, 'twitch.cookies.enc'), 'utf8').includes('twitch-secret'));
    assert.equal(login.status().find(a => a.site === 'twitch').signedIn, true, 'the app still reads them');

    // A download starts: the plain file is put back for yt-dlp.
    const { file } = login.cookieFileFor('https://www.twitch.tv/videos/1');
    assert.equal(fs.existsSync(file), false);
    setCookieVault(vault);
    assert.equal(useCookieFile(file), file);
    assert.equal(fs.readFileSync(file, 'utf8'), SIGNED_IN);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    running = true;
    clock.now += 10 * 60_000;
    vault.sealIdle();
    assert.equal(fs.existsSync(file), true, 'kept while yt-dlp runs, however long');

    // yt-dlp ends and has written the file again (renewed cookies): those are the ones kept.
    const renewed = SIGNED_IN.replace('twitch-secret', 'twitch-renewed');
    fs.writeFileSync(file, renewed);
    running = false;
    useCookieFile(file); // the next download in the queue is being prepared
    vault.sealIdle();
    assert.equal(fs.existsSync(file), true, 'just asked for: a yt-dlp is about to start');
    clock.now += 61_000;
    vault.sealIdle();
    assert.deepEqual(fs.readdirSync(accounts), ['twitch.cookies.enc']);
    assert.match(vault.read('twitch'), /twitch-renewed/);

    // Another program's cookies file is none of the vault's business.
    const own = path.join(dir, 'mine.cookies.txt');
    assert.equal(useCookieFile(own), own);
    assert.equal(fs.existsSync(own), false);
  } finally {
    setCookieVault(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a cut or empty file left by yt-dlp never replaces a sign-in that is still good', () => {
  const dir = tempDir();
  try {
    const { vault, accounts } = vaultIn(dir);
    vault.write('twitch', SIGNED_IN);
    for (const left of ['', '# Netscape HTTP Cookie File\n', SIGNED_OUT]) {
      fs.writeFileSync(vault.plainFile('twitch'), left);
      vault.sealIdle({ force: true });
      assert.deepEqual(fs.readdirSync(accounts), ['twitch.cookies.enc']);
      assert.match(vault.read('twitch'), /twitch-secret/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the plain files of an older version are encrypted at start; a copy of the folder cannot be read elsewhere', () => {
  const dir = tempDir();
  try {
    const accounts = path.join(dir, 'accounts');
    fs.mkdirSync(accounts);
    fs.writeFileSync(path.join(accounts, 'twitch.cookies.txt'), SIGNED_IN);
    const { login, vault } = vaultIn(dir);
    vault.sealIdle({ force: true });
    assert.deepEqual(fs.readdirSync(accounts), ['twitch.cookies.enc']);
    assert.equal(login.status().find(a => a.site === 'twitch').signedIn, true, 'the sign-in is kept');

    const elsewhere = vaultIn(dir, { box: fakeBox({ key: 9 }) });
    assert.equal(elsewhere.vault.read('twitch'), '');
    assert.equal(elsewhere.login.cookieFileFor('https://www.twitch.tv/videos/1'), null);

    // Signing out removes both copies.
    fs.writeFileSync(vault.plainFile('twitch'), SIGNED_IN);
    vault.forget('twitch');
    assert.deepEqual(fs.readdirSync(accounts), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('where the system offers no key, the cookies stay in a private plain file as before', () => {
  const dir = tempDir();
  try {
    const { login, vault, accounts } = vaultIn(dir, { box: fakeBox({ available: false }) });
    vault.write('twitch', SIGNED_IN);
    vault.sealIdle({ force: true });
    assert.deepEqual(fs.readdirSync(accounts), ['twitch.cookies.txt']);
    assert.equal(login.cookieFileFor('https://www.twitch.tv/videos/1').file, vault.plainFile('twitch'));
    assert.equal(vault.open(vault.plainFile('twitch')), vault.plainFile('twitch'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
