'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { SimpleStore } = require('../electron/simple-store');
const { License, PersistentQuota, tierFromMeta, FREE_LIMIT } = require('../electron/license');
const { AppUpdater, isNewerVersion, pickAsset } = require('../electron/app-updater');
const { isLiveNow, makeWatchItem, MAX_WATCHLIST } = require('../electron/dvr');
const { readAuthToken, channelsFromResponses } = require('../electron/twitch-follows');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lv-main-'));

test('the config store survives a corrupted file', () => {
  const dir = tmp();
  try {
    const store = new SimpleStore('config', () => dir);
    assert.equal(store.get('missing', 7), 7);
    store.set('a', { b: 1 });
    assert.deepEqual(store.get('a'), { b: 1 });
    store.delete('a');
    assert.equal(store.get('a', null), null);
    fs.writeFileSync(path.join(dir, 'config.json'), '{oops');
    assert.equal(store.get('a', 'fallback'), 'fallback');
    store.set('c', 3);
    assert.equal(store.get('c'), 3, 'a corrupted file is replaced on the next write');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function licenseWith(fetchFn) {
  const dir = tmp();
  const store = new SimpleStore('config', () => dir);
  const quota = new PersistentQuota({ store, userDataDir: dir, platform: 'linux', env: { HOME: dir } });
  return { dir, store, license: new License({ store, userDataDir: dir, fetchFn, masterKeys: ['DEV-KEY'], quota }) };
}

test('license tiers, invalid keys and the offline grace period', async () => {
  assert.equal(tierFromMeta({ variant_name: 'Elite yearly' }), 'ELITE');
  assert.equal(tierFromMeta({ product_name: 'Pro' }), 'PRO');

  let online = true;
  const fetchFn = async (_url, { body }) => {
    if (!online) throw new Error('offline');
    const { license_key: key } = JSON.parse(body);
    return { ok: true, json: async () => (key === 'GOOD' ? { valid: true, meta: { variant_name: 'Elite' } } : { valid: false, error: 'nope' }) };
  };
  const { dir, store, license } = licenseWith(fetchFn);
  try {
    assert.deepEqual(await license.activate('BAD'), { valid: false, status: 'FREE', error: 'LICENSE_INVALID' });
    assert.equal(license.status, 'FREE');
    assert.equal((await license.activate('GOOD')).status, 'ELITE');
    assert.equal(license.status, 'ELITE');

    online = false;
    await license.init();
    assert.equal(license.status, 'ELITE', 'validated less than 7 days ago: still valid offline');
    store.set('last_validation', Date.now() - 8 * 24 * 3600 * 1000);
    await license.init();
    assert.equal(license.status, 'FREE', 'grace period over');
    assert.equal(store.get('license_key', null), null);

    assert.equal((await license.validate('dev-key', false)).valid, false, 'master keys only work when typed by hand');
    online = true;
    assert.equal((await license.activate(' dev-key ')).status, 'ELITE');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the free quota counts downloads and keeps the highest copy', () => {
  const { dir, store, license } = licenseWith(async () => { throw new Error('unused'); });
  try {
    assert.equal(license.snapshot().remainingDownloads, FREE_LIMIT);
    assert.deepEqual(license.recordDownload(), { usedDownloads: 1, remainingDownloads: FREE_LIMIT - 1 });
    store.set('trial_used_count', 0); // deleting one copy does not reset the trial
    assert.equal(license.quota.getUsedCount(), 1);
    license.quota.saveCount(FREE_LIMIT);
    assert.equal(license.freeQuotaExhausted(), true);
    license.status = 'PRO';
    assert.equal(license.freeQuotaExhausted(), false);
    assert.equal(license.recordDownload(), null, 'paid plans are not counted');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('update versions and release assets', () => {
  assert.equal(isNewerVersion('1.10.0', '1.9.9'), true);
  assert.equal(isNewerVersion('1.2', '1.2.0'), false);
  assert.equal(isNewerVersion('1.2.0', '1.3.0'), false);
  const assets = [
    { name: 'App_macOS_x64.dmg' }, { name: 'App_macOS_arm64.dmg' }, { name: 'App_Setup.exe' }, { name: 'App_Setup.exe.sha256' },
  ];
  assert.deepEqual(pickAsset(assets, 'win32', 'x64'), { asset: assets[2], checksum: assets[3] });
  assert.deepEqual(pickAsset(assets, 'darwin', 'arm64'), { asset: assets[1], checksum: null });
  const windowsOnly = [{ name: 'App_Setup.exe' }, { name: 'App_Setup.exe.sha256' }];
  assert.deepEqual(pickAsset(windowsOnly, 'darwin', 'arm64'), { asset: null, checksum: null }, 'a Mac is never offered the Windows installer');
  assert.deepEqual(pickAsset(windowsOnly, 'linux', 'x64'), { asset: null, checksum: null });
});

test('watchlist entries are validated', () => {
  assert.equal(makeWatchItem({ url: 'javascript:alert(1)' }, []).error, 'INVALID_URL');
  assert.equal(makeWatchItem({ url: 'not a url' }, []).error, 'INVALID_URL');
  const { item } = makeWatchItem({ url: ' https://www.twitch.tv/someone ', name: '' }, []);
  assert.equal(item.url, 'https://www.twitch.tv/someone');
  assert.equal(item.name, 'www.twitch.tv');
  assert.match(item.id, /^[0-9a-f]{12}$/);
  assert.equal(makeWatchItem({ url: item.url }, [item]).duplicate, true);
  const full = Array.from({ length: MAX_WATCHLIST }, (_, i) => ({ url: `https://x.example/${i}` }));
  assert.equal(makeWatchItem({ url: 'https://y.example/' }, full).error, 'WATCHLIST_FULL');
});

test('live check reads yt-dlp is_live and fails closed', async () => {
  const fakeSpawn = (output, { fail = false } = {}) => (bin, args) => {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.kill = () => {};
    proc.args = args;
    setImmediate(() => {
      if (fail) return proc.emit('error', new Error('ENOENT'));
      proc.stdout.emit('data', Buffer.from(output));
      proc.emit('close', 0);
    });
    return proc;
  };
  assert.equal(await isLiveNow('yt-dlp', 'https://x', ['--proxy', 'http://p:1'], fakeSpawn('True\n')), true);
  assert.equal(await isLiveNow('yt-dlp', 'https://x', [], fakeSpawn('False\n')), false);
  assert.equal(await isLiveNow('yt-dlp', 'https://x', [], fakeSpawn('', { fail: true })), false);
});

test('twitch follows: token from cookies.txt and merged channel list', () => {
  const tabbed = ['# Netscape HTTP Cookie File', ['.twitch.tv', 'TRUE', '/', 'TRUE', '0', 'auth-token', 'abc123'].join('\t')].join('\n');
  assert.equal(readAuthToken(tabbed), 'abc123');
  assert.equal(readAuthToken('.twitch.tv TRUE / TRUE 0 auth-token xyz_9'), 'xyz_9');
  assert.equal(readAuthToken('nothing here'), '');
  const node = (login, live) => ({ node: { login, displayName: login.toUpperCase(), stream: live ? { id: '1' } : null } });
  const channels = channelsFromResponses([
    { data: { currentUser: { follows: { edges: [node('alice', true)] } } } },
    { data: { currentUser: { follows: { edges: [node('Alice', false), node('bob', false)] } } } },
  ]);
  assert.deepEqual(channels.map(c => [c.login, c.isLive]), [['alice', true], ['bob', false]]);
  assert.deepEqual(channelsFromResponses({ errors: [] }), []);
});

test('the live check never starts yt-dlp on a text that is not a link', async () => {
  let started = 0;
  const spawnFn = () => { started++; throw new Error('must not run'); };
  assert.equal(await isLiveNow('yt-dlp', '--exec', [], spawnFn), false);
  assert.equal(await isLiveNow('yt-dlp', 'twitch.tv/someone', [], spawnFn), false);
  assert.equal(started, 0);
});

test('an update file changed after its download is deleted instead of run', () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'update.txt');
    fs.writeFileSync(file, 'verified installer');
    const sent = [];
    const updater = new AppUpdater({ getWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }) });
    updater.updateFilePath = file;
    updater.updateHash = require('crypto').createHash('sha256').update('verified installer').digest('hex');
    fs.writeFileSync(file, 'something else');
    updater.install();
    assert.deepEqual(sent, [['app-update-error', 'UPDATE_CHECKSUM_MISMATCH']]);
    assert.equal(updater.updateFilePath, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
