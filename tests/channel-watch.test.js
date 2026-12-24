'use strict';

// The watch over weeks, on a simulated clock: the main list's loop (src/channelWatch.ts), the
// previous list (dvr.js), the decision to record (live-recorder.js) and the real manager and
// queue. Only yt-dlp is replaced; it is real in live-cycle.test.js.
const { mock, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const v8 = require('v8');
const vm = require('vm');
const Manager = require('../electron/yt-dlp-manager');
const { DownloadQueue } = require('../electron/download-queue');
const { LiveRecorder } = require('../electron/live-recorder');
const { AutomaticChannels } = require('../electron/automatic-channels');
const { Scheduler } = require('../electron/scheduler');
const { channelKey } = require('../electron/watched-channels');
const { normalizeSettings } = require('../electron/settings');
const { setupDvr } = require('../electron/dvr');
const { loadTypeScript } = require('./helpers/load-typescript');

const source = (name) => loadTypeScript(path.join(__dirname, '..', 'src', name));
const { ChannelWatch } = source('channelWatch.ts');
const { recordsItself } = source('autoRecord.ts');

const MINUTE = 60 * 1000;
const settle = async () => { for (let turn = 0; turn < 3; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
afterEach(() => mock.timers.reset());

/** The app, its two lists and the sites. `lives` is what is on: channel address -> live id. */
function open({ status = 'PRO', maxConcurrent = 10, channels = [], previous = [], intervalMinutes = 1, settings = {} } = {}) {
  const plan = { status };
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.UTC(2026, 0, 1) });
  const app = { lives: new Map(), offline: false, checks: new Map(), recorded: [], ended: [], errors: [], saved: { watchlist: previous.map(url => ({ id: url, url })) } };
  app.channels = channels.map(url => ({ id: url, url, enabled: true, status: 'waiting' }));
  const store = { get: (key, fallback) => (key in app.saved ? structuredClone(app.saved[key]) : fallback), set: (key, value) => { app.saved[key] = structuredClone(value); } };

  const liveOf = (url) => [...app.lives].find(([address]) => channelKey(address) === channelKey(url))?.[1];
  const manager = Object.create(Manager.prototype);
  const send = (channel, { id, error }) => {
    if (channel === 'download-complete') { app.ended.push(id); watch.ended(id, true); }
    if (channel === 'download-error') { app.errors.push(error); watch.ended(id, false); }
  };
  Object.assign(manager, {
    language: 'en', tasks: new Map(), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(1),
    held: false, shuttingDown: false, completedSinceIdle: 0, aria2: null, taskStore: null,
    getLicenseStatus: () => plan.status, getSettings: () => normalizeSettings({ maxConcurrent, ...settings }), getWindow: () => null, sendToWindow: send, sendLog() {},
    _executeYtDlp(id, url, options) { if (options.isLive) app.recorded.push({ id, url, liveId: liveOf(url) }); },
  });
  manager.applyPlan();
  const recorder = new LiveRecorder({ getManager: () => manager, startDownload: (id, url, options) => manager.download(id, url, options), send, store, recordsItself: (url) => automatic.includes(url) });
  const automatic = new AutomaticChannels({ store, getLimits: () => manager.planLimits() });
  manager.onLiveEnded = (task, how, error) => recorder.ended(task, how, error);
  // As main.js does it.
  const checkChannel = async (url) => {
    app.checks.set(url, (app.checks.get(url) || 0) + 1);
    const id = recorder.active(url);
    if (id) return { state: 'recording', id };
    await null;
    if (app.offline) return { state: 'unknown', code: 'NETWORK' };
    const liveId = liveOf(url);
    if (liveId) return { state: 'live', liveId };
    recorder.offline(url);
    return { state: 'offline' };
  };
  const options = { format: 'optimized', outputFolder: os.tmpdir() };
  // As desktop-integration.js does it.
  const scheduler = new Scheduler({ getSettings: () => (manager.planLimits().proFeatures ? manager.getSettings() : { scheduleEnabled: false }), onChange: (hours) => manager.setHeld(!hours) });
  scheduler.start();
  // As the window does it: it tells the ticked channels each time they change.
  const tell = () => automatic.setTicked(app.channels.filter(one => one.enabled).map(one => one.url));
  tell();
  const watch = new ChannelWatch({
    channels: () => app.channels,
    update: (id, patch) => { app.channels = app.channels.map(one => (one.id === id ? { ...one, ...patch } : one)); },
    check: checkChannel,
    record: async (channel, liveId) => recorder.record({ url: channel.url, title: channel.url, liveId, options }).id,
    records: channel => channel.enabled && recordsItself(app.channels, channel.id, { max: manager.planLimits().maxChannels, free: plan.status === 'FREE', previousList: previous }),
    clock: () => '',
  });
  watch.start(intervalMinutes * MINUTE);
  const dvr = setupDvr({ ipcMain: { handle() {} }, store, getManager: () => manager, getSettings: () => ({}), getDefaultFolder: os.tmpdir, getTicked: () => automatic.ticked() || [], checkChannel, recorder, send });
  return Object.assign(app, {
    manager, recorder, watch, options, plan, settings, tell,
    async minutes(count) { for (let minute = 0; minute < count; minute += 1) { mock.timers.tick(MINUTE); await settle(); } },
    task: (url) => [...manager.tasks.values()].find(task => channelKey(task.url) === channelKey(url)),
    state: (url) => app.channels.find(one => one.url === url),
    async finish(url, how = 'completed', error) { manager._finishTask(this.task(url).id, how, error); await settle(); },
    async over(url) { app.lives.delete(url); await this.finish(url); },
    close() { watch.stop(); dvr.stop(); scheduler.stop(); },
  });
}
const twitch = (name) => `https://www.twitch.tv/${name}`;

test('three lives in a row on one channel, on Twitch, Kick and YouTube, in either list', async () => {
  for (const url of [twitch('a'), 'https://kick.com/a', 'https://www.youtube.com/@a']) {
    for (const lists of [{ channels: [url] }, { previous: [url] }]) {
      const app = open(lists);
      for (const live of ['one', 'two', 'three']) {
        app.lives.set(url, live);
        await app.minutes(4);
        assert.equal(app.task(url).liveId, live);
        await app.over(url);
        await app.minutes(4);
        assert.equal(app.manager.tasks.size, 0);
      }
      assert.deepEqual(app.recorded.map(one => one.liveId), ['one', 'two', 'three']);
      app.close();
      mock.timers.reset();
    }
  }
});

test('the chosen interval is kept, during a recording and after it', async () => {
  const app = open({ channels: [twitch('a'), twitch('b')], intervalMinutes: 5 });
  await app.minutes(60);
  assert.equal(app.checks.get(twitch('a')), 12);
  app.lives.set(twitch('a'), 'one');
  await app.minutes(60);
  await app.over(twitch('a')); // one more check at once
  await app.minutes(60);
  assert.equal(app.checks.get(twitch('a')), 37);
  assert.equal(app.checks.get(twitch('b')), 36);
  app.close();
});

test('a channel in both lists, written differently, is recorded once', async () => {
  const app = open({ channels: ['https://www.twitch.tv/SomeOne'], previous: ['https://m.twitch.tv/someone/'] });
  app.lives.set('https://www.twitch.tv/SomeOne', 'one');
  await app.minutes(30);
  assert.equal(app.recorded.length, 1);
  assert.equal(app.manager.tasks.size, 1);
  app.close();
});

test('no Internet: nothing is taken for the end of a live, and the watch goes on when it returns', async () => {
  const app = open({ channels: [twitch('a'), twitch('b')] });
  app.lives.set(twitch('a'), 'one');
  await app.minutes(2);
  app.offline = true;
  await app.minutes(120);
  assert.equal(app.recorded.length, 1);
  assert.equal(app.state(twitch('b')).status, 'error');
  app.offline = false;
  app.lives.set(twitch('b'), 'other');
  app.watch.checkAll(); // what the window does when the network or the computer comes back
  await settle();
  assert.deepEqual(app.recorded.map(one => one.liveId), ['one', 'other']);
  app.close();
});

test('stopped by hand: not recorded again until another live, even after a wrong "offline"', async () => {
  const app = open({ channels: [twitch('a')], previous: [twitch('a')] });
  app.lives.set(twitch('a'), 'one');
  await app.minutes(2);
  app.task(twitch('a')).userStopped = true;
  await app.finish(twitch('a'));
  await app.minutes(60);
  app.lives.delete(twitch('a'));
  app.watch.checkAll();
  await settle();
  app.lives.set(twitch('a'), 'one');
  await app.minutes(60);
  assert.equal(app.recorded.length, 1, 'the same live stays stopped');
  app.lives.set(twitch('a'), 'two');
  await app.minutes(2);
  assert.deepEqual(app.recorded.map(one => one.liveId), ['one', 'two']);
  app.close();
});

test('put on pause and forgotten: that live waits, the next ones are recorded', async () => {
  const app = open({ channels: [twitch('a')] });
  app.lives.set(twitch('a'), 'one');
  await app.minutes(2);
  const paused = app.task(twitch('a'));
  app.manager.pause(paused.id);
  await app.minutes(60);
  assert.equal(app.recorded.length, 1);
  app.lives.set(twitch('a'), 'two');
  await app.minutes(2);
  assert.deepEqual(app.recorded.map(one => one.liveId), ['one', 'two']);
  assert.ok(app.manager.tasks.has(paused.id), 'the paused one is still there');
  app.close();
});

test('stopped by hand, then "Record" on the same live: recorded', async () => {
  const app = open({ channels: [twitch('a')] });
  app.lives.set(twitch('a'), 'one');
  await app.minutes(2);
  app.task(twitch('a')).userStopped = true;
  await app.finish(twitch('a'));
  assert.ok(app.recorder.record({ url: twitch('a'), title: 'a', options: app.options, manual: true }).id);
  app.close();
});

test('a recording that keeps failing is tried less and less, and the next live at once', async () => {
  const app = open({ channels: [twitch('a')] });
  app.lives.set(twitch('a'), 'one');
  for (let minute = 0; minute < 600; minute += 1) {
    await app.minutes(1);
    if (app.task(twitch('a'))) await app.finish(twitch('a'), 'failed', 'CRASH|1');
  }
  assert.ok(app.recorded.length >= 20 && app.recorded.length <= 26, `${app.recorded.length} tries in ten hours`);
  app.lives.set(twitch('a'), 'two');
  await app.minutes(1);
  assert.equal(app.recorded.at(-1).liveId, 'two');
  app.close();
});

test('the next live begins while the file of the last one is being finished', async () => {
  const app = open({ channels: [twitch('a')] });
  app.lives.set(twitch('a'), 'one');
  await app.minutes(2);
  const first = app.task(twitch('a'));
  first.state = 'finalizing';
  await app.minutes(3);
  assert.equal(app.recorded.length, 1, 'the same live is not started twice');
  app.lives.set(twitch('a'), 'two');
  await app.minutes(2);
  assert.deepEqual(app.recorded.map(one => one.liveId), ['one', 'two']);
  app.close();
});

test('Free records one live at a time, silently; Pro ten, and the eleventh waits', async () => {
  const names = Array.from({ length: 11 }, (_, index) => twitch(`c${index}`));
  const free = open({ status: 'FREE', channels: [names[0]] });
  free.lives.set(names[0], 'one');
  assert.ok(free.recorder.record({ url: names[1], title: 'by hand', options: free.options, manual: true }).id);
  await free.minutes(30);
  assert.equal(free.manager.tasks.size, 1);
  assert.deepEqual(free.errors, [], 'no error, no licence window at each check');
  await free.finish(names[1]);
  await free.minutes(4);
  assert.equal(free.recorded.length, 2, 'the channel as soon as there is room');
  free.close();
  mock.timers.reset();

  const pro = open({ channels: names });
  for (const url of names) pro.lives.set(url, 'one');
  await pro.minutes(5);
  assert.equal(pro.recorded.length, 10);
  assert.equal(pro.manager.tasks.size, 11);
  await pro.over(names[0]);
  assert.equal(pro.recorded.length, 11);
  assert.deepEqual(pro.errors, []);
  pro.close();
});

test('Free: one channel records by itself, both lists together', async () => {
  const cases = [
    // The first ticked of the main list, and nothing of the previous one.
    [{ channels: [twitch('a'), twitch('b')], previous: [twitch('old')] }, twitch('a')],
    // Nothing ticked in the main list: the first of the previous one.
    [{ previous: [twitch('old'), twitch('older')] }, twitch('old')],
    // The same channel in both.
    [{ channels: [twitch('a')], previous: ['https://m.twitch.tv/A/?utm_source=share', twitch('old')] }, twitch('a')],
  ];
  for (const [lists, only] of cases) {
    const app = open({ status: 'FREE', ...lists });
    for (const live of ['one', 'two', 'three']) {
      for (const url of [...(lists.channels || []), ...lists.previous]) app.lives.set(url, live);
      await app.minutes(10);
      assert.deepEqual([...app.manager.tasks.values()].map(task => channelKey(task.url)), [channelKey(only)]);
      app.lives.clear();
      await app.finish(only);
      await app.minutes(10);
    }
    assert.equal(app.recorded.length, 3);
    app.close();
    mock.timers.reset();
  }
});

test('the end of the trial: from all channels to one, and back with Pro, without changing the lists', async () => {
  const main = [twitch('a'), twitch('b')];
  const app = open({ status: 'TRIAL', channels: main, previous: [twitch('old')] });
  const all = [...main, twitch('old')];
  const round = async (live) => {
    app.recorded.length = 0;
    for (const url of all) app.lives.set(url, live);
    await app.minutes(5);
    const urls = app.recorded.map(one => one.url).sort();
    app.lives.clear();
    for (const task of [...app.manager.tasks.values()]) app.manager._finishTask(task.id, 'completed');
    await app.minutes(5);
    return urls;
  };
  assert.deepEqual(await round('trial'), all);
  app.plan.status = 'FREE';
  assert.deepEqual(await round('free'), [twitch('a')]);
  assert.ok(app.channels.every(one => one.enabled) && app.saved.watchlist.length === 1, 'nothing removed or unticked');
  // The first one unticked by the user: the next one takes its place.
  app.channels = app.channels.map(one => (one.url === twitch('a') ? { ...one, enabled: false } : one));
  app.tell();
  assert.deepEqual(await round('free again'), [twitch('b')]);
  app.plan.status = 'PRO';
  assert.deepEqual(await round('pro'), [twitch('b'), twitch('old')]);
  app.close();
});

test('scheduled hours: the option decides for the lives of watched channels, and for nothing else', async () => {
  // The simulated clock starts at midnight UTC; hours far from it, whatever the computer's zone.
  const at = (hours) => new Date(Date.UTC(2026, 0, 1) + hours * 60 * MINUTE).toTimeString().slice(0, 5);
  const hours = { scheduleEnabled: true, scheduleStart: at(4), scheduleStop: at(8) };
  for (const allowed of [undefined, false, true]) {
    for (const lists of [{ channels: [twitch('a')] }, { previous: [twitch('a')] }]) {
      const app = open({ ...lists, settings: { ...hours, ...(allowed === undefined ? {} : { liveOutsideSchedule: allowed }) } });
      app.manager.download('file', 'https://example.org/file', { format: 'video_all', outputFolder: os.tmpdir() });
      app.lives.set(twitch('a'), 'one');
      await app.minutes(120);
      assert.equal(app.manager.held, true);
      assert.equal(app.recorded.length, allowed ? 1 : 0);
      assert.equal(app.manager.tasks.get('file').state, 'queued', 'files wait for the hours');
      assert.deepEqual(app.errors, []);
      // Recorded by hand outside the hours: waits like any download the user adds.
      const byHand = app.recorder.record({ url: twitch('hand'), title: 'hand', options: app.options, manual: true });
      assert.equal(app.manager.tasks.get(byHand.id).state, 'queued');
      await app.minutes(125);
      assert.equal(app.manager.held, false);
      assert.equal(app.recorded.filter(one => one.url === twitch('a')).length, 1, 'still on when the hours begin: recorded once');
      assert.equal(app.manager.tasks.get('file').state, 'running');
      // The hours end: the live goes on, the file is paused.
      await app.minutes(240);
      assert.equal(app.manager.held, true);
      assert.equal(app.task(twitch('a')).state, 'running');
      assert.equal(app.manager.tasks.get('file').isPaused, true);
      app.close();
      mock.timers.reset();
    }
  }
});

test('the option turned on during a live, outside the hours: recorded at the next check', async () => {
  const at = (hours) => new Date(Date.UTC(2026, 0, 1) + hours * 60 * MINUTE).toTimeString().slice(0, 5);
  const app = open({ channels: [twitch('a')], settings: { scheduleEnabled: true, scheduleStart: at(4), scheduleStop: at(8) } });
  app.lives.set(twitch('a'), 'one');
  await app.minutes(10);
  assert.equal(app.recorded.length, 0);
  app.settings.liveOutsideSchedule = true;
  await app.minutes(1);
  assert.equal(app.recorded.length, 1);
  app.close();
});

test('a full queue: a live goes before the files that wait, and is queued once', async () => {
  const app = open({ maxConcurrent: 2, channels: [twitch('a')] });
  const started = [];
  const execute = app.manager._executeYtDlp;
  app.manager._executeYtDlp = function run(id, url, options) { started.push(id); execute.call(this, id, url, options); };
  for (let index = 0; index < 6; index += 1) app.manager.download(`file${index}`, `https://example.org/${index}`, { format: 'video_all', outputFolder: os.tmpdir() });
  app.lives.set(twitch('a'), 'one');
  await app.minutes(20);
  assert.equal(app.manager.tasks.size, 7);
  assert.equal(app.recorded.length, 0);
  app.manager._finishTask('file0', 'completed');
  assert.equal(started.at(-1), app.task(twitch('a')).id);
  app.close();
});

test('removed or turned off while the site was answering: not recorded', async () => {
  for (const change of [list => [], list => list.map(one => ({ ...one, enabled: false }))]) {
    const app = open({ channels: [twitch('a')] });
    app.lives.set(twitch('a'), 'one');
    app.watch.checkAll();
    app.channels = change(app.channels);
    await settle();
    assert.equal(app.recorded.length, 0);
    app.close();
    mock.timers.reset();
  }
});

test('four weeks without a restart: every live once, and nothing piles up', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const channels = Array.from({ length: 9 }, (_, index) => twitch(`c${index}`));
  const app = open({ channels, previous: [twitch('old'), channels[0]], intervalMinutes: 5 });
  const all = [...channels, twitch('old')];
  let expected = 0;
  let early = 0;
  for (let day = 0; day < 28; day += 1) {
    for (let live = 0; live < 3; live += 1) {
      for (const url of all) { app.lives.set(url, `${day}-${live}`); expected += 1; }
      await app.minutes(60);
      app.offline = live === 1; // an hour without Internet every day
      await app.minutes(60);
      app.offline = false;
      for (const url of all) await app.over(url);
      await app.minutes(60);
    }
    if (day === 6) { gc(); early = process.memoryUsage().heapUsed; }
  }
  assert.equal(app.recorded.length, expected);
  assert.equal(new Set(app.recorded.map(one => `${one.url} ${one.liveId}`)).size, expected, 'no live twice');
  assert.equal(app.ended.length, expected);
  for (const [name, count] of Object.entries({ tasks: app.manager.tasks.size, processes: app.manager.processes.size, destinations: app.manager.destinations.size, active: app.manager.queue.activeCount, checks: app.watch.busy, failures: app.recorder.failures.size, stopped: Object.keys(app.saved.stopped_lives || {}).length })) assert.equal(count, 0, name);
  gc();
  const grown = (process.memoryUsage().heapUsed - early) / 1024 / 1024;
  assert.ok(grown < 3, `the memory does not grow from the first week to the fourth: ${grown.toFixed(1)} MB`);
  app.close();
});
