'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { SimpleStore } = require('../electron/simple-store');
const { License, TrialClock, tierFromMeta } = require('../electron/license');
const { limitsFor, TRIAL_DAYS } = require('../electron/plan');
const { AppUpdater, isNewerVersion, pickAsset, releaseFromPage, installerName } = require('../electron/app-updater');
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

const DAY = 24 * 60 * 60 * 1000;

/** A licence whose clock the test moves; `clock.at` is the current time. */
function licenseWith(fetchFn, clock) {
  // Without a clock of its own, a test runs after the trial: the plan is the key's.
  const expired = !clock;
  if (expired) clock = { at: Date.now() - 30 * DAY };
  const dir = tmp();
  const store = new SimpleStore('config', () => dir);
  const trial = new TrialClock({ store, userDataDir: dir, platform: 'linux', env: { HOME: dir }, now: () => clock.at });
  if (expired) {
    trial.start();
    clock.at += 30 * DAY;
  }
  return { dir, store, license: new License({ store, userDataDir: dir, fetchFn, masterKeys: ['DEV-KEY'], trial }), clock };
}

/** A stand-in for the licence service: one key, "GOOD", for `limit` PCs. */
function licenceService({ variant = 'Elite', limit = 2 } = {}) {
  const service = { online: true, instances: [], calls: [] };
  service.fetch = async (url, { body }) => {
    if (!service.online) throw new Error('offline');
    const action = url.split('/').pop();
    const { license_key: key, instance_id: id, instance_name: name } = JSON.parse(body);
    service.calls.push(action);
    const meta = { variant_name: variant };
    const license_key = { activation_limit: limit, activation_usage: service.instances.length };
    let data = {};
    if (action === 'activate') {
      if (key !== 'GOOD' || service.instances.length >= limit) data = { activated: false, error: 'refused', license_key: key === 'GOOD' ? license_key : undefined };
      else {
        const instance = { id: `pc-${service.instances.length + 1}-${name}` };
        service.instances.push(instance.id);
        data = { activated: true, instance, meta };
      }
    } else if (action === 'validate') data = { valid: key === 'GOOD' && service.instances.includes(id), meta };
    else if (action === 'deactivate') {
      service.instances = service.instances.filter(other => other !== id);
      data = { deactivated: true };
    }
    return { ok: true, json: async () => data };
  };
  return service;
}

test('license tiers, invalid keys and the offline grace period', async () => {
  assert.equal(tierFromMeta({ variant_name: 'Elite yearly' }), 'ELITE');
  assert.equal(tierFromMeta({ product_name: 'Pro' }), 'PRO');
  assert.equal(tierFromMeta({ product_name: 'Aval Pro', variant_name: 'Lifetime' }), 'PRO');

  const service = licenceService();
  const { dir, store, license } = licenseWith(service.fetch);
  try {
    assert.deepEqual(await license.activate('BAD'), { valid: false, status: 'FREE', error: 'LICENSE_INVALID' });
    assert.equal(license.status, 'FREE');
    assert.equal((await license.activate('GOOD')).status, 'ELITE');
    assert.equal(license.status, 'ELITE');

    service.online = false;
    await license.init();
    assert.equal(license.status, 'ELITE', 'validated less than 7 days ago: still valid offline');
    store.set('last_validation', Date.now() - 8 * 24 * 3600 * 1000);
    await license.init();
    assert.equal(license.status, 'FREE', 'grace period over');
    assert.equal(store.get('license_key', null), null);

    assert.equal((await license.validate('dev-key', false)).valid, false, 'master keys only work when typed by hand');
    service.online = true;
    assert.equal((await license.activate(' dev-key ')).status, 'ELITE');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a key is registered on each PC, refused beyond its number of PCs, and can be released', async () => {
  const service = licenceService({ variant: 'Pro', limit: 2 });
  const pcs = [licenseWith(service.fetch), licenseWith(service.fetch), licenseWith(service.fetch)];
  try {
    assert.equal((await pcs[0].license.activate('GOOD')).valid, true);
    assert.equal((await pcs[1].license.activate('GOOD')).valid, true);
    assert.deepEqual(await pcs[2].license.activate('GOOD'), { valid: false, status: 'FREE', error: 'LICENSE_LIMIT' });
    assert.equal(service.instances.length, 2);

    // Later launches check the registered PC, they do not take another place.
    await pcs[0].license.init();
    assert.equal(pcs[0].license.status, 'PRO');
    assert.equal(service.calls.at(-1), 'validate');
    assert.equal(service.instances.length, 2);

    assert.deepEqual(await pcs[0].license.release(), { success: true });
    assert.equal(pcs[0].license.status, 'FREE');
    assert.equal(pcs[0].store.get('license_key', null), null);
    assert.equal((await pcs[2].license.activate('GOOD')).valid, true, 'the freed place goes to the third PC');
  } finally {
    for (const pc of pcs) fs.rmSync(pc.dir, { recursive: true, force: true });
  }
});

test('14 days of Pro trial, then the free plan, and a key lifts its limits', async () => {
  const clock = { at: Date.UTC(2027, 0, 1) };
  const { dir, store, license } = licenseWith(licenceService({ variant: 'Pro' }).fetch, clock);
  try {
    await license.init();
    assert.equal(license.status, 'TRIAL');
    assert.deepEqual([license.snapshot().trialDaysLeft, license.snapshot().trialDays], [TRIAL_DAYS, TRIAL_DAYS]);
    assert.equal(license.limits.proFeatures, true, 'the trial unlocks everything');

    clock.at += 13.5 * DAY;
    assert.deepEqual([license.status, license.snapshot().trialDaysLeft], ['TRIAL', 1]);
    clock.at += DAY;
    assert.deepEqual([license.status, license.snapshot().trialDaysLeft], ['FREE', 0]);
    assert.deepEqual(license.limits, { maxHeight: 1080, maxConcurrent: 2, maxLives: 1, maxChannels: 1, proFeatures: false });

    // Setting the clock back, or deleting the app's own copy, does not bring the trial back.
    clock.at -= 10 * DAY;
    assert.equal(license.status, 'FREE');
    store.delete('trial_started_at');
    store.delete('trial_last_seen');
    const again = new TrialClock({ store, userDataDir: dir, platform: 'linux', env: { HOME: dir }, now: () => clock.at + 10 * DAY });
    assert.equal(again.daysLeft(), 0, 'the machine-wide copy keeps the first date');

    assert.equal((await license.activate('GOOD')).status, 'PRO');
    assert.equal(license.status, 'PRO');
    assert.equal(license.snapshot().trialDaysLeft, 0);
    assert.deepEqual(limitsFor('PRO'), limitsFor('TRIAL'));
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
  // An Intel Mac never gets the Apple Silicon image, whatever the order of the files.
  const macs = [{ name: 'Aval_macOS_arm64.dmg' }, { name: 'Aval_macOS_arm64.dmg.sha256' }, { name: 'Aval_macOS_x64.dmg' }, { name: 'Aval_macOS_x64.dmg.sha256' }];
  assert.deepEqual(pickAsset(macs, 'darwin', 'x64'), { asset: macs[2], checksum: macs[3] });
  assert.deepEqual(pickAsset(macs, 'darwin', 'arm64'), { asset: macs[0], checksum: macs[1] });
  assert.deepEqual(pickAsset([macs[0], macs[1]], 'darwin', 'x64'), { asset: null, checksum: null }, 'no Intel image: the website');
  assert.equal(installerName('darwin', 'arm64'), 'Aval_macOS_arm64.dmg');
  assert.equal(installerName('darwin', 'x64'), 'Aval_macOS_x64.dmg');
  assert.equal(installerName('win32', 'x64'), 'Aval_Setup.exe');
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

test('an installer that cannot be started reports it instead of crashing the app', { skip: process.platform !== 'win32' }, async () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'Aval_Setup.exe');
    fs.writeFileSync(file, 'verified installer');
    const sent = [];
    const started = [];
    const updater = new AppUpdater({
      getWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }),
      launch: async (target) => { started.push(target); return 'Access is denied.'; },
    });
    updater.updateFilePath = file;
    updater.updateHash = require('crypto').createHash('sha256').update('verified installer').digest('hex');
    await updater.install();
    assert.deepEqual(started, [file]);
    assert.deepEqual(sent, [['app-update-error', 'UPDATE_LAUNCH_FAILED']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('without the GitHub API, the update is found from the release page and notified once', async () => {
  const sent = [];
  const notified = [];
  const fetchFn = async (url, options = {}) => {
    if (url.includes('api.github.com')) return { ok: false, status: 403 };
    assert.equal(options.redirect, 'manual');
    return { ok: false, status: 302, headers: { get: (name) => (name === 'location' ? 'https://github.com/brahman1/DownloaderWebSite/releases/tag/v99.0.0' : null) } };
  };
  const updater = new AppUpdater({
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }),
    fetchFn,
    onNewVersion: (version) => notified.push(version),
    getVersion: () => '1.6.5',
  });
  await updater.check(true);
  await updater.check(true);
  const found = sent.filter(([channel]) => channel === 'app-update-available').map(([, payload]) => payload);
  assert.equal(found[0].version, '99.0.0');
  // This system's own installer and its .sha256 (Aval_Setup.exe on Windows, the Mac's own .dmg).
  const name = installerName();
  assert.equal(found[0].isDirectDownload, process.platform === 'win32' || process.platform === 'darwin');
  if (found[0].isDirectDownload) {
    assert.equal(found[0].downloadUrl, `https://github.com/brahman1/DownloaderWebSite/releases/download/v99.0.0/${name}`);
    assert.equal(found[0].checksumUrl, `https://github.com/brahman1/DownloaderWebSite/releases/download/v99.0.0/${name}.sha256`);
  }
  assert.deepEqual(notified, ['99.0.0']);
});

test('a release page without a tag gives no update', async () => {
  assert.equal(await releaseFromPage(async () => ({ status: 200, headers: { get: () => null } })), null);
});

test('macOS: the trial date in the keychain survives a deleted app folder', () => {
  const dir = tmp();
  try {
    let saved = null;
    const keychain = { read: () => { if (saved === null) throw new Error('not found'); return saved; }, write: (value) => { saved = value; } };
    const first = new TrialClock({ store: new SimpleStore('config', () => path.join(dir, 'a')), userDataDir: dir, platform: 'darwin', env: { HOME: dir }, now: () => 1_000 * DAY, keychain });
    assert.equal(first.start(), 1_000 * DAY);
    assert.equal(saved, 1_000 * DAY, 'the first start is written to the keychain');

    // The app's folder and the machine-wide file are gone; the keychain keeps the date.
    fs.rmSync(dir, { recursive: true, force: true });
    const later = new TrialClock({ store: new SimpleStore('config', () => path.join(dir, 'b')), userDataDir: dir, platform: 'darwin', env: { HOME: dir }, now: () => 1_030 * DAY, keychain });
    assert.equal(later.start(), 1_000 * DAY);
    assert.equal(later.daysLeft(), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a keychain that cannot be read or written never blocks the trial', () => {
  const dir = tmp();
  try {
    const broken = { read: () => { throw new Error('locked'); }, write: () => { throw new Error('locked'); } };
    const clock = new TrialClock({ store: new SimpleStore('config', () => dir), userDataDir: dir, platform: 'darwin', env: { HOME: dir }, now: () => 5_000, keychain: broken });
    assert.equal(clock.start(), 5_000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
