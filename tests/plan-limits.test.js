'use strict';

// Each figure of the plans, on the code that enforces it:
//              downloads   automatic channels   lives   quality
//   free           2               1              1      1080p
//   Pro           10              50             10      the source's own
// The quality is checked on real downloads in plan-enforcement.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FREE, PRO, limitsFor } = require('../electron/plan');
const { DownloadQueue } = require('../electron/download-queue');
const { normalizeSettings } = require('../electron/settings');
const { makeWatchItem } = require('../electron/dvr');
const Manager = require('../electron/yt-dlp-manager');
const { loadTypeScript } = require('./helpers/load-typescript');

const root = path.join(__dirname, '..');
const { autoRecordCount, autoRecordRoom, turnOn, importedChannels, recordsItself } = loadTypeScript(path.join(root, 'src', 'autoRecord.ts'));

/** The real manager and queue; only the engine is replaced: a started download just stays running. */
function managerFor(status, maxConcurrent = 10) {
  const refused = [];
  const manager = Object.create(Manager.prototype);
  Object.assign(manager, {
    language: 'en', tasks: new Map(), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(1),
    held: false, shuttingDown: false, completedSinceIdle: 0, aria2: null, taskStore: null,
    getLicenseStatus: () => status, getSettings: () => normalizeSettings({ maxConcurrent }), getWindow: () => null,
    sendToWindow: (channel, data) => { if (channel === 'download-error') refused.push(`${data.id}:${data.error}`); }, sendLog() {},
    _executeYtDlp() {},
  });
  manager.applyPlan();
  const add = (id, options = {}) => manager.download(id, `https://example.org/${id}`, { format: 'video_all', resolution: 'max', outputFolder: os.tmpdir(), ...options });
  const inState = (state) => [...manager.tasks.values()].filter(task => task.state === state).map(task => task.id);
  return { manager, add, inState, refused };
}
const many = (count, name) => Array.from({ length: count }, (_, index) => `${name}${index + 1}`);

test('the figures of both plans', () => {
  assert.deepEqual({ ...FREE }, { maxHeight: 1080, maxConcurrent: 2, maxLives: 1, maxChannels: 1, proFeatures: false });
  assert.deepEqual({ ...PRO }, { maxHeight: 0, maxConcurrent: 10, maxLives: 10, maxChannels: 50, proFeatures: true });
  for (const status of ['TRIAL', 'PRO', 'ELITE']) assert.equal(limitsFor(status), PRO);
});

for (const [status, limit] of [['FREE', 2], ['TRIAL', 10], ['PRO', 10]]) {
  test(`${status}: ${limit} downloads at a time, the next one waits for a place`, () => {
    const { manager, add, inState, refused } = managerFor(status);
    for (const id of many(limit + 1, 'd')) assert.equal(add(id), true);
    assert.equal(inState('running').length, limit);
    assert.deepEqual(inState('queued'), [`d${limit + 1}`]);
    manager.tasks.delete('d1');
    manager.queue.release('d1');
    manager._processQueue();
    assert.deepEqual(inState('queued'), [], 'it starts when a place is free');
    assert.equal(inState('running').length, limit);
    assert.deepEqual(refused, []);
  });
}

test('FREE: one live at a time, the second is refused, a video still starts', () => {
  const { add, inState, refused } = managerFor('FREE');
  assert.equal(add('l1', { isLive: true }), true);
  assert.equal(add('l2', { isLive: true }), false);
  assert.deepEqual(refused, ['l2:PLAN_LIVE_LIMIT']);
  assert.equal(add('v1'), true);
  assert.deepEqual(inState('running'), ['l1', 'v1']);
});

for (const status of ['TRIAL', 'PRO']) {
  test(`${status}: ten lives at a time, the eleventh waits and is recorded when a place is free`, () => {
    const { manager, add, inState, refused } = managerFor(status);
    for (const id of many(11, 'l')) assert.equal(add(id, { isLive: true }), true);
    assert.equal(inState('running').length, PRO.maxLives);
    assert.deepEqual(inState('queued'), ['l11']);
    // A live that lost its connection keeps its place while it tries again.
    manager.tasks.get('l2').state = 'retrying';
    manager._processQueue();
    assert.deepEqual(inState('queued'), ['l11']);
    manager.tasks.delete('l1');
    manager.queue.release('l1');
    manager._processQueue();
    assert.equal(manager.tasks.get('l11').state, 'running');
    assert.deepEqual(refused, []);
  });
}

test('the plan is followed when it changes: from Pro to the free version', () => {
  const { manager, add, inState } = managerFor('PRO');
  for (const id of many(4, 'd')) add(id);
  manager.getLicenseStatus = () => 'FREE';
  manager.applyPlan();
  assert.equal(inState('running').length, 4, 'nothing running is stopped');
  add('d5');
  assert.deepEqual(inState('queued'), ['d5']);
});

test('the previous list of channels follows the same figures', () => {
  const list = (count) => many(count, 'c').map(name => ({ url: `https://y.example/${name}` }));
  const add = (count, plan) => makeWatchItem({ url: 'https://y.example/new' }, list(count), plan.maxChannels);
  assert.ok(add(0, FREE).item);
  assert.equal(add(1, FREE).error, 'PLAN_CHANNEL_LIMIT');
  assert.ok(add(49, PRO).item);
  assert.equal(add(50, PRO).error, 'WATCHLIST_FULL');
});

// The main list of channels.
const channels = (on, off = 0) => [
  ...many(on, 'on').map(id => ({ id, url: `https://www.twitch.tv/${id}`, enabled: true })),
  ...many(off, 'off').map(id => ({ id, url: `https://www.twitch.tv/${id}`, enabled: false })),
];
const onCount = (list) => list.filter(channel => channel.enabled).length;

for (const [name, plan] of [['free', FREE], ['Pro', PRO]]) {
  const max = plan.maxChannels;
  test(`${name}: automatic recording on ${max} channel(s), not one more`, () => {
    const last = turnOn(channels(max - 1, 2), ['off1'], { max });
    assert.deepEqual([last.turnedOn, last.refused, onCount(last.channels)], [['off1'], [], max]);
    const over = turnOn(last.channels, ['off2'], { max });
    assert.deepEqual([over.turnedOn, over.refused], [[], ['off2']]);
    assert.equal(over.channels, last.channels, 'the list is left as it was');
  });

  test(`${name}: turning everything on stops at ${max}`, () => {
    const list = channels(0, 80);
    const { channels: after, turnedOn, refused } = turnOn(list, list.map(channel => channel.id), { max });
    assert.equal(after.length, 80, 'every channel stays in the list');
    assert.deepEqual([onCount(after), turnedOn.length, refused.length], [max, max, 80 - max]);
    assert.equal(turnedOn[0], 'off1', 'in the order given');
  });

  test(`${name}: already above the limit, every channel stays on and only new ones are refused`, () => {
    const list = channels(max + 20, 3);
    const { channels: after, refused } = turnOn(list, list.map(channel => channel.id), { max });
    assert.equal(onCount(after), max + 20);
    assert.deepEqual(refused, ['off1', 'off2', 'off3']);
    assert.equal(autoRecordRoom(list, { max }), 0);
    // Still refused right at the limit, allowed one below it.
    assert.equal(turnOn(channels(max, 1), ['off1'], { max }).refused.length, 1);
    assert.equal(turnOn(channels(max - 1, 1), ['off1'], { max }).turnedOn.length, 1);
  });

  test(`${name}: an import adds every channel, with automatic recording off`, () => {
    const followed = many(200, 'f').map(id => ({ id, url: `https://www.twitch.tv/${id}`, enabled: true }));
    const added = importedChannels([{ url: 'https://www.twitch.tv/F1/' }], [...followed, followed[5]]);
    assert.equal(added.length, 199, 'without the one already there, nor the one given twice');
    assert.equal(onCount(added), 0);
    const list = [...channels(0, 1), ...added];
    assert.equal(onCount(turnOn(list, list.map(channel => channel.id), { max }).channels), max);
  });
}

test('channels of the previous list count too, once each', () => {
  const previousList = many(10, 'p').map(id => `https://www.youtube.com/@${id}`);
  const limit = { max: 50, previousList };
  assert.equal(autoRecordCount(channels(40), limit), 50);
  assert.deepEqual(turnOn(channels(40, 1), ['off1'], limit).refused, ['off1']);
  const both = [...channels(40), { id: 'same', url: `${previousList[0]}/`, enabled: false }, { id: 'again', url: previousList[0], enabled: false }];
  const result = turnOn(both, ['same', 'again'], limit);
  assert.deepEqual([result.turnedOn, result.refused], [['same', 'again'], []], 'the same channel, already counted, may be turned on here, on both its lines');
  assert.equal(autoRecordCount(result.channels, limit), 50);
});

test('what gets recorded: the first channel in the free version, all of them with Pro', () => {
  const list = [...channels(0, 1), ...channels(60)];
  const recorded = (plan, free) => list.filter(channel => recordsItself(list, channel.id, { max: plan.maxChannels, free })).map(channel => channel.id);
  assert.deepEqual(recorded(FREE, true), ['on1']);
  assert.equal(recorded(PRO, false).length, 60, 'those above the limit keep recording');
});

test('the texts of the plans give the same figures', () => {
  const locales = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales.json'), 'utf8'));
  const words = {
    en: { downloads: /(\d+) downloads at a time/, channels: /(\d+) channels? recorded automatically/, lives: /(\d+) lives? at a time/ },
    fr: { downloads: /(\d+) téléchargements à la fois/, channels: /(\d+) chaînes? enregistrées? automatiquement/, lives: /(\d+) lives? à la fois/ },
  };
  for (const language of ['en', 'fr']) {
    for (const [key, plan] of [['PLAN_FREE_DESC', FREE], ['PLAN_PRO_DESC', PRO]]) {
      const text = locales[language][key];
      const read = Object.fromEntries(Object.entries(words[language]).map(([name, pattern]) => [name, Number((text.match(pattern) || [])[1])]));
      assert.deepEqual(read, { downloads: plan.maxConcurrent, channels: plan.maxChannels, lives: plan.maxLives }, `${language} ${key}`);
      assert.doesNotMatch(text, /unlimited|no limit|illimit|sans limite/i);
    }
    assert.match(locales[language].PLAN_FREE_DESC, new RegExp(`${FREE.maxHeight}p`));
  }
});
