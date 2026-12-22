'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SiteLogin, siteForUrl, isSignedIn, toNetscape, parseNetscape, browserUserAgent } = require('../electron/site-login');

test('links map to the site whose account can open them', () => {
  assert.equal(siteForUrl('https://www.twitch.tv/videos/2960737245'), 'twitch');
  assert.equal(siteForUrl('https://clips.twitch.tv/abc'), 'twitch');
  assert.equal(siteForUrl('https://youtu.be/xyz'), 'youtube');
  assert.equal(siteForUrl('https://m.youtube.com/watch?v=1'), 'youtube');
  assert.equal(siteForUrl('https://nottwitch.tv/videos/1'), null);
  assert.equal(siteForUrl('https://twitch.tv.evil.com/'), null);
  assert.equal(siteForUrl('not a url'), null);
});

test('signed in only with the site\'s session cookie', () => {
  assert.equal(isSignedIn('twitch', [{ domain: '.twitch.tv', name: 'auth-token', value: 'x' }]), true);
  assert.equal(isSignedIn('twitch', [{ domain: '.twitch.tv', name: 'auth-token', value: '' }]), false);
  assert.equal(isSignedIn('twitch', [{ domain: '.evil.com', name: 'auth-token', value: 'x' }]), false);
  assert.equal(isSignedIn('youtube', [{ domain: '.youtube.com', name: 'LOGIN_INFO', value: 'x' }]), true);
});

test('cookies.txt round trip in the Netscape format yt-dlp reads', () => {
  const text = toNetscape([
    { domain: '.twitch.tv', name: 'auth-token', value: 'abc', path: '/', secure: true, httpOnly: false, expirationDate: 2000000000.5 },
    { domain: 'www.twitch.tv', hostOnly: true, name: 'login', value: 'someone', path: '/', secure: true, httpOnly: true, session: true },
    { domain: '.twitch.tv', name: 'bad', value: 'line\nbreak' },
  ]);
  const lines = text.trim().split('\n').filter(line => line && !line.startsWith('# '));
  assert.equal(lines[0], '.twitch.tv\tTRUE\t/\tTRUE\t2000000000\tauth-token\tabc');
  assert.equal(lines[1], '#HttpOnly_www.twitch.tv\tFALSE\t/\tTRUE\t0\tlogin\tsomeone');
  assert.equal(lines.length, 2, 'the cookie with a line break is dropped');
  assert.deepEqual(parseNetscape(text).map(c => c.name), ['auth-token', 'login']);
});

test('sign-in pages get a plain Chrome user agent', () => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) live-and-vod-downloader/1.5.0 Chrome/126.0.6478.234 Electron/31.7.7 Safari/537.36';
  assert.equal(browserUserAgent(ua), 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.234 Safari/537.36');
});

function fakeSession(cookies) {
  const listeners = [];
  return {
    cookies: {
      get: async () => cookies,
      on: (_name, fn) => listeners.push(fn),
      removeListener: () => {},
    },
    clearStorageData: async () => { cookies.length = 0; },
  };
}

function fakeWindow() {
  const handlers = {};
  const win = {
    destroyed: false,
    loaded: null,
    isDestroyed: () => win.destroyed,
    on: (name, fn) => { handlers[name] = fn; },
    loadURL: (url) => { win.loaded = url; },
    close: () => { win.destroyed = true; handlers.closed && handlers.closed(); },
    focus: () => {},
  };
  return win;
}

test('signing in writes a private cookies.txt used for that site\'s links, signing out removes it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-login-'));
  try {
    const cookies = [];
    const ses = fakeSession(cookies);
    let win;
    const login = new SiteLogin({ userDataDir: dir, getSession: () => ses, createWindow: () => (win = fakeWindow()) });
    assert.equal(login.cookieFileFor('https://www.twitch.tv/videos/1'), null);

    const pending = login.signIn('twitch');
    await new Promise(r => setImmediate(r));
    assert.equal(win.loaded, 'https://www.twitch.tv/login');
    // The user signs in on the page: Twitch sets its session cookies.
    cookies.push({ domain: '.twitch.tv', name: 'auth-token', value: 'secret', path: '/', secure: true });
    cookies.push({ domain: '.twitch.tv', name: 'login', value: 'someone', path: '/', secure: true });
    cookies.push({ domain: '.google.com', name: 'other', value: 'not exported', path: '/' });
    const result = await pending;

    assert.equal(win.destroyed, true, 'the window closes by itself once signed in');
    const twitch = result.accounts.find(a => a.site === 'twitch');
    assert.deepEqual([twitch.signedIn, twitch.account], [true, 'someone']);
    const account = login.cookieFileFor('https://www.twitch.tv/videos/1');
    assert.equal(account.site, 'twitch');
    const written = fs.readFileSync(account.file, 'utf8');
    assert.match(written, /auth-token\tsecret/);
    assert.doesNotMatch(written, /google/, 'only the site\'s own cookies are exported');
    assert.equal(login.cookieFileFor('https://www.youtube.com/watch?v=1'), null);

    const after = await login.signOut('twitch');
    assert.equal(after.find(a => a.site === 'twitch').signedIn, false);
    assert.equal(fs.existsSync(account.file), false);
    assert.equal(cookies.length, 0, 'the sign-in session is cleared too');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('closing the window without signing in changes nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-login-'));
  try {
    let win;
    const login = new SiteLogin({ userDataDir: dir, getSession: () => fakeSession([]), createWindow: () => (win = fakeWindow()) });
    const pending = login.signIn('youtube');
    await new Promise(r => setImmediate(r));
    win.close();
    const result = await pending;
    assert.equal(result.accounts.find(a => a.site === 'youtube').signedIn, false);
    assert.equal((await login.signIn('nope')).error, 'UNKNOWN_SITE');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('links of Kick, Instagram, Facebook, TikTok and X find their sign-in', () => {
  assert.equal(siteForUrl('https://kick.com/somebody/videos/1'), 'kick');
  assert.equal(siteForUrl('https://www.instagram.com/reel/abc/'), 'instagram');
  assert.equal(siteForUrl('https://www.facebook.com/watch/?v=1'), 'facebook');
  assert.equal(siteForUrl('https://fb.watch/abc/'), 'facebook');
  assert.equal(siteForUrl('https://vm.tiktok.com/xyz/'), 'tiktok');
  assert.equal(siteForUrl('https://x.com/someone/status/1'), 'x');
  assert.equal(siteForUrl('https://twitter.com/someone/status/1'), 'x');
  assert.equal(siteForUrl('https://instagram.com.evil.net/'), null);
  assert.equal(isSignedIn('instagram', [{ domain: '.instagram.com', name: 'csrftoken', value: 'x' }]), false);
  assert.equal(isSignedIn('instagram', [{ domain: '.instagram.com', name: 'sessionid', value: 'x' }]), true);
  assert.equal(isSignedIn('facebook', [{ domain: '.facebook.com', name: 'c_user', value: '1' }]), true);
  assert.equal(isSignedIn('x', [{ domain: '.x.com', name: 'guest_id', value: '1' }]), false);
});

test('each account tells the interface which links it covers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-login-'));
  try {
    const login = new SiteLogin({ userDataDir: dir, getSession: () => null, createWindow: () => null });
    const byId = Object.fromEntries(login.status().map(entry => [entry.site, entry]));
    assert.deepEqual(Object.keys(byId), ['twitch', 'youtube', 'kick', 'instagram', 'facebook', 'tiktok', 'x']);
    assert.ok(byId.youtube.hosts.includes('youtu.be'));
    assert.ok(byId.facebook.hosts.includes('fb.watch'));
    assert.ok(byId.x.hosts.includes('twitter.com'));
    assert.ok(Object.values(byId).every(entry => entry.signedIn === false));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a sign-in window only shows the site and the accounts it signs in with', () => {
  const { allowedInSignIn } = require('../electron/site-login');
  for (const [site, url] of [
    ['twitch', 'https://id.twitch.tv/oauth2/authorize'],
    ['twitch', 'https://www.twitch.tv/login'],
    ['youtube', 'https://accounts.google.com/v3/signin'],
    ['youtube', 'https://accounts.google.fr/ServiceLogin'],
    ['youtube', 'https://consent.youtube.com/m'],
    ['tiktok', 'https://appleid.apple.com/auth/authorize'],
    ['instagram', 'https://www.facebook.com/login/'],
    ['facebook', 'https://fb.com/x'],
  ]) assert.equal(allowedInSignIn(site, url), true, url);
  for (const [site, url] of [
    ['twitch', 'https://evil.example/login'],
    ['twitch', 'https://twitch.tv.evil.example/login'],
    ['youtube', 'https://google.com.evil.example/'],
    ['twitch', 'http://www.twitch.tv/login'],
    ['twitch', 'https://user:pass@www.twitch.tv/'],
    ['twitch', 'javascript:alert(1)'],
  ]) assert.equal(allowedInSignIn(site, url), false, url);
});
