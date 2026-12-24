'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { SimpleStore } = require('../electron/simple-store');
const { License, TrialClock, readPurchase, GUMROAD_PRODUCT_ID, MAX_ACTIVATIONS } = require('../electron/license');
const { limitsFor, TRIAL_DAYS } = require('../electron/plan');
const { AppUpdater, isNewerVersion, pickAsset, releaseFromPage, installerName } = require('../electron/app-updater');
const { makeWatchItem, MAX_WATCHLIST } = require('../electron/dvr');
const { checkLive } = require('../electron/live-check');
const { liveAddress, channelKey } = require('../electron/watched-channels');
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

/** A stand-in for Gumroad's licence check: one key, "GOOD", sold for `product`. */
function licenceService({ product = GUMROAD_PRODUCT_ID, variants = '(Lifetime)', soldAt = new Date().toISOString(), purchase = {} } = {}) {
  const service = { online: true, uses: 0, calls: [], purchase: { variants, sale_timestamp: soldAt, quantity: 1, refunded: false, chargebacked: false, disputed: false, dispute_won: false, ...purchase } };
  service.fetch = async (url, { body }) => {
    if (!service.online) throw new Error('offline');
    const params = new URLSearchParams(body);
    const count = params.get('increment_uses_count') === 'true';
    service.calls.push(count ? 'count' : 'check');
    if (params.get('license_key') !== 'GOOD' || params.get('product_id') !== product) {
      return { ok: false, status: 404, json: async () => ({ success: false, message: 'That license does not exist for the provided product.' }) };
    }
    if (count) service.uses += 1;
    return { ok: true, status: 200, json: async () => ({ success: true, uses: service.uses, purchase: service.purchase }) };
  };
  return service;
}

test('invalid keys, the offline grace period and development keys', async () => {
  const service = licenceService();
  const { dir, store, license } = licenseWith(service.fetch);
  try {
    assert.deepEqual(await license.activate('BAD'), { valid: false, status: 'FREE', error: 'LICENSE_INVALID' });
    assert.equal(license.status, 'FREE');
    assert.equal((await license.activate('GOOD')).status, 'PRO');
    assert.equal(license.status, 'PRO');

    service.online = false;
    await license.init();
    assert.equal(license.status, 'PRO', 'validated less than 7 days ago: still valid offline');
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

test('the offline grace period only trusts what an online check left on this computer', async () => {
  const service = licenceService();
  service.online = false;
  const { dir, store, license } = licenseWith(service.fetch);
  try {
    // Typed by hand, with the licence service blocked: a check "in the future", any level.
    store.set('license_key', 'MADE-UP');
    store.set('license_instance', 'gumroad');
    store.set('license_tier', 'ELITE');
    store.set('last_validation', Date.now() + 10 * 365 * DAY);
    await license.init();
    assert.equal(license.status, 'FREE', 'a hand-made record unlocks nothing');
    assert.equal(store.get('license_key', null), null);

    service.online = true;
    assert.equal((await license.activate('GOOD')).status, 'PRO');
    service.online = false;
    store.set('license_tier', 'ELITE');
    await license.init();
    assert.equal(license.status, 'PRO', 'a real check stays valid offline, at the level Gumroad sells');

    store.set('last_validation', store.get('last_validation') + 3 * DAY);
    await license.init();
    assert.equal(license.status, 'FREE', 'moving the check date breaks the seal');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('development keys last one run and are never saved as a licence', async () => {
  const { dir, store, license } = licenseWith(licenceService().fetch);
  try {
    assert.equal((await license.activate('DEV-KEY')).status, 'ELITE');
    assert.equal(store.get('license_key', null), null);
    await license.init();
    assert.equal(license.status, 'FREE');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a key refunded while the app runs stops unlocking Pro at the next check', async () => {
  const service = licenceService();
  const { dir, license } = licenseWith(service.fetch);
  try {
    assert.equal((await license.activate('GOOD')).status, 'PRO');
    service.purchase.refunded = true;
    await license.refresh();
    assert.equal(license.status, 'FREE');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a key sold for another product is refused without counting an activation", async () => {
  const service = licenceService({ product: 'another-product' });
  const { dir, license } = licenseWith(service.fetch);
  try {
    assert.deepEqual(await license.activate('GOOD'), { valid: false, status: 'FREE', error: 'LICENSE_INVALID' });
    assert.deepEqual(service.calls, ['check']);
    assert.equal(service.uses, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a refunded, charged-back or disputed purchase gives nothing, also for a key already saved', async () => {
  assert.deepEqual(readPurchase({ refunded: true }), { error: 'LICENSE_INVALID' });
  assert.deepEqual(readPurchase({ chargebacked: true }), { error: 'LICENSE_INVALID' });
  assert.deepEqual(readPurchase({ disputed: true }), { error: 'LICENSE_INVALID' });
  assert.deepEqual(readPurchase({ disputed: true, dispute_won: true, variants: '(Lifetime)' }), { expiresAt: null });
  assert.deepEqual(readPurchase(undefined), { error: 'LICENSE_INVALID' });

  const service = licenceService();
  const { dir, store, license } = licenseWith(service.fetch);
  try {
    assert.equal((await license.activate('GOOD')).valid, true);
    service.purchase.refunded = true;
    await license.init();
    assert.equal(license.status, 'FREE');
    assert.equal(store.get('license_key', null), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the 1-year version ends a year after the purchase, also offline', async () => {
  const year = 365 * DAY;
  const soldAt = Date.UTC(2027, 0, 10);
  assert.deepEqual(readPurchase({ variants: '(Lifetime)', sale_timestamp: new Date(soldAt).toISOString() }, soldAt + 5 * year), { expiresAt: null });
  assert.deepEqual(readPurchase({ variants: '(1 year)', sale_timestamp: new Date(soldAt).toISOString() }, soldAt + 10 * DAY), { expiresAt: soldAt + year });
  assert.equal(readPurchase({ variants: '(1 year)', sale_timestamp: new Date(soldAt).toISOString() }, soldAt + year).error, 'LICENSE_EXPIRED');

  const clock = { at: soldAt + 300 * DAY };
  const service = licenceService({ variants: '(1 year)', soldAt: new Date(soldAt).toISOString() });
  const { dir, store } = licenseWith(service.fetch);
  const license = new License({ store, userDataDir: dir, fetchFn: service.fetch, trial: { daysLeft: () => 0, start() {} }, now: () => clock.at });
  try {
    assert.equal((await license.activate('GOOD')).status, 'PRO');
    assert.equal(store.get('license_expires_at'), soldAt + year);
    service.online = false;
    clock.at = soldAt + year + DAY;
    store.set('last_validation', clock.at - DAY);
    assert.deepEqual(await license.validate('GOOD'), { valid: false, status: 'FREE', error: 'LICENSE_EXPIRED' }, 'no offline grace after the end');
    service.online = true;
    assert.deepEqual(await license.activate('GOOD'), { valid: false, status: 'FREE', error: 'LICENSE_EXPIRED' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test(`a key counts one activation per PC, ${MAX_ACTIVATIONS} at most; later starts do not count again`, async () => {
  const service = licenceService();
  const pcs = Array.from({ length: MAX_ACTIVATIONS + 1 }, () => licenseWith(service.fetch));
  try {
    for (const pc of pcs.slice(0, MAX_ACTIVATIONS)) assert.equal((await pc.license.activate('GOOD')).valid, true);
    assert.deepEqual(await pcs.at(-1).license.activate('GOOD'), { valid: false, status: 'FREE', error: 'LICENSE_LIMIT' });
    assert.equal(service.uses, MAX_ACTIVATIONS, 'the refused PC took nothing');

    await pcs[0].license.init();
    assert.equal(pcs[0].license.status, 'PRO');
    assert.equal(service.calls.at(-1), 'check');
    assert.equal(service.uses, MAX_ACTIVATIONS);

    assert.deepEqual(await pcs[0].license.release(), { success: true });
    assert.equal(pcs[0].license.status, 'FREE');
    assert.equal(pcs[0].store.get('license_key', null), null);
  } finally {
    for (const pc of pcs) fs.rmSync(pc.dir, { recursive: true, force: true });
  }
});

test('a failing or rate-limited licence service counts as offline, not as a bad key', async () => {
  const service = licenceService();
  const { dir, store, license } = licenseWith(service.fetch);
  try {
    assert.equal((await license.activate('GOOD')).valid, true);
    license.fetchFn = async () => ({ ok: false, status: 503, json: async () => ({ success: false }) });
    await license.init();
    assert.equal(license.status, 'PRO');
    assert.equal(store.get('license_key'), 'GOOD');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('14 days of Pro trial, then the free plan, and a key lifts its limits', async () => {
  const clock = { at: Date.UTC(2027, 0, 1) };
  const { dir, store, license } = licenseWith(licenceService().fetch, clock);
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

test('the live check tells live, offline and "could not ask" apart', async () => {
  const fakeSpawn = (output, { fail = false, stderr = '' } = {}) => (bin, args) => {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = () => {};
    proc.args = args;
    setImmediate(() => {
      if (fail) return proc.emit('error', new Error('ENOENT'));
      proc.stdout.emit('data', Buffer.from(output));
      if (stderr) proc.stderr.emit('data', Buffer.from(stderr));
      proc.emit('close', stderr ? 1 : 0);
    });
    return proc;
  };
  const answer = (output, options) => checkLive('yt-dlp', 'https://x', ['--proxy', 'http://p:1'], fakeSpawn(output, options));
  assert.deepEqual(await answer('True|is_live|318940728152\n'), { state: 'live', liveId: '318940728152' });
  assert.deepEqual(await answer('False|not_live|abc\n'), { state: 'offline' });
  assert.deepEqual(await answer('False|is_upcoming|abc\n'), { state: 'offline' }, 'announced for later');
  assert.deepEqual(await answer('', { stderr: 'ERROR: [twitch:stream] monstercat: The channel is not currently live\n' }), { state: 'offline' });
  // Without an answer from the site, nothing says that a live is over.
  assert.deepEqual(await answer('', { stderr: 'ERROR: Unable to download webpage: getaddrinfo failed\n' }), { state: 'unknown', code: 'NETWORK' });
  assert.equal((await answer('', { stderr: 'ERROR: HTTP Error 429: Too Many Requests\n' })).code, 'RATE_LIMITED');
  assert.equal((await answer('', { stderr: 'ERROR: Sign in to confirm you’re not a bot\n' })).code, 'BOT_CHECK');
  assert.equal((await answer('', { fail: true })).state, 'unknown');
});

test('a YouTube channel is asked at its live address, never for all its videos', () => {
  for (const page of ['@Someone', '@Someone/', '@Someone/videos', '@Someone/streams', '@Someone/live', '@Someone/featured']) {
    assert.equal(liveAddress(`https://www.youtube.com/${page}`), 'https://www.youtube.com/@Someone/live');
  }
  assert.equal(liveAddress('https://m.youtube.com/channel/UCabc'), 'https://www.youtube.com/channel/UCabc/live');
  for (const other of ['https://www.youtube.com/watch?v=abc', 'https://www.youtube.com/playlist?list=x', 'https://www.twitch.tv/someone', 'https://kick.com/someone', 'not a link']) assert.equal(liveAddress(other), other);
  assert.equal(channelKey('https://m.twitch.tv/SomeOne/'), channelKey('https://www.twitch.tv/someone'));
  assert.equal(channelKey('https://youtube.com/@Someone'), channelKey('https://www.youtube.com/@someone/live'));
  assert.notEqual(channelKey('https://kick.com/someone'), channelKey('https://www.twitch.tv/someone'));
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
  assert.equal((await checkLive('yt-dlp', '--exec', [], spawnFn)).state, 'unknown');
  assert.equal((await checkLive('yt-dlp', 'twitch.tv/someone', [], spawnFn)).state, 'unknown');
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
  // This system's own installer and its .sha256 (Aval_Setup.exe on Windows, the Mac's own .dmg,
  // the same kind of Linux package).
  const name = installerName();
  assert.equal(found[0].isDirectDownload, true);
  assert.equal(found[0].downloadUrl, `https://github.com/brahman1/DownloaderWebSite/releases/download/v99.0.0/${name}`);
  assert.equal(found[0].checksumUrl, `https://github.com/brahman1/DownloaderWebSite/releases/download/v99.0.0/${name}.sha256`);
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

test('a second "install" while the first one works starts nothing, and a failed one can be tried again', async () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'Aval_macOS_arm64.dmg');
    fs.writeFileSync(file, 'verified image');
    const sent = [];
    let staging = 0;
    let release;
    const updater = new AppUpdater({
      getWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }),
      launch: async () => '',
      macInstaller: {
        // The check and the copy take a while: this is when the second click used to land.
        stageUpdate: () => { staging++; return new Promise((resolve, reject) => { release = () => reject(new Error('OTHER_DEVELOPER')); }); },
        scheduleSwap: () => assert.fail('nothing to swap'),
      },
    });
    updater.updateFilePath = file;
    updater.updateVersion = '1.7.9';
    // The platform's own path is not the point here: the guard is the same for the three.
    updater._install = function () { return this._installMac(file); };

    const first = updater.install();
    const second = updater.install();
    const third = updater.install();
    assert.equal(await second, undefined);
    assert.equal(await third, undefined);
    assert.equal(staging, 1, 'one installation, however many clicks');
    assert.equal(fs.existsSync(file), true, 'the file the first one uses is still there');
    release();
    await first;
    assert.deepEqual(sent.filter(([channel]) => channel === 'app-update-error'), [['app-update-error', 'UPDATE_REFUSED']]);
    // It ended without leaving the app: another try is allowed.
    fs.writeFileSync(file, 'verified image');
    updater.updateFilePath = file;
    const again = updater.install();
    assert.equal(staging, 2);
    release();
    await again;

    // Once the app is leaving, nothing more starts.
    updater.leaving = true;
    await updater.install();
    assert.equal(staging, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a second "update now" while the file downloads does not fetch it twice', async () => {
  const sent = [];
  let requests = 0;
  const sha = 'a'.repeat(64);
  const updater = new AppUpdater({
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }),
    fetchFn: async (url) => ({ ok: true, text: async () => (String(url).endsWith('.sig') ? 'signature' : `${sha}  Aval_Setup.exe`) }),
    verifySignature: () => true,
    // The transfer never answers: it stays "in progress".
    request: () => { requests++; return { on: () => {} }; },
  });
  updater.latest = { version: '1.7.9', fileName: 'Aval_Setup.exe', isDirectDownload: true, downloadUrl: 'https://example.com/Aval_Setup.exe', checksumUrl: 'https://example.com/Aval_Setup.exe.sha256', signatureUrl: 'https://example.com/Aval_Setup.exe.sig' };
  const [a, b] = await Promise.all([updater.download(), updater.download()]);
  assert.deepEqual([a, b], [{ success: true }, { success: true }]);
  assert.deepEqual(await updater.download(), { success: true });
  assert.equal(requests, 1);
  fs.rmSync(path.dirname(updater.updateFilePath), { recursive: true, force: true });

  // A check that fails before the transfer leaves the way open for a new try.
  const refused = new AppUpdater({ getWindow: () => null, fetchFn: async () => ({ ok: false, text: async () => '' }), verifySignature: () => true, request: () => assert.fail('no transfer') });
  refused.latest = updater.latest;
  assert.deepEqual(await refused.download(), { success: false });
  assert.equal(refused.downloading, false);
});
