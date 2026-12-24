'use strict';

// The addresses of channels, and the plan's number of channels over both lists. The window
// (autoRecord.ts), the previous list (dvr.js) and the recorder all read watched-channels.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { channelKey, liveAddress, autoRecorded } = require('../electron/watched-channels');
const { AutomaticChannels } = require('../electron/automatic-channels');
const { makeWatchItem } = require('../electron/dvr');
const { limitsFor } = require('../electron/plan');
const { normalizeSettings } = require('../electron/settings');
const { loadTypeScript } = require('./helpers/load-typescript');

const window = loadTypeScript(path.join(__dirname, '..', 'src', 'autoRecord.ts'));
const UC = 'UCabcDEF_123-xyz';

test('one channel, however its address is written', () => {
  const same = [
    ['https://www.twitch.tv/SomeOne', 'http://twitch.tv/someone/', 'https://m.twitch.tv/someone?sr=a', 'https://www.twitch.tv/someone/videos', ' https://www.twitch.tv/someone?utm_source=x&referrer=raid '],
    ['https://kick.com/SomeOne', 'https://www.kick.com/someone/', 'https://kick.com/someone?utm_medium=share'],
    ['https://www.youtube.com/@SomeOne', 'https://youtube.com/@someone/live', 'https://m.youtube.com/@Someone/streams?si=AbC', 'https://www.youtube.com/@someone?feature=shared'],
    [`https://www.youtube.com/channel/${UC}`, `https://youtube.com/channel/${UC}/live?si=x`, `https://www.youtube.com/channel/${UC}/videos/`],
    ['https://www.youtube.com/watch?v=aBcDeF12345', 'https://youtu.be/aBcDeF12345?si=zz', 'https://www.youtube.com/live/aBcDeF12345?feature=share', 'https://m.youtube.com/watch?feature=youtu.be&v=aBcDeF12345'],
    ['https://www.tiktok.com/@SomeOne/live', 'https://www.tiktok.com/@someone?_t=8x&_r=1&is_from_webapp=1'],
    ['https://live.example.org/room?id=42&lang=fr', 'https://live.example.org/room/?lang=fr&id=42&utm_campaign=x&fbclid=y'],
  ];
  for (const group of same) assert.deepEqual([...new Set(group.map(channelKey))].length, 1, group.map(channelKey).join('\n'));
  assert.equal(new Set(same.map(group => channelKey(group[0]))).size, same.length);
});

test('what tells two channels or videos apart is kept, capitals included', () => {
  for (const [one, other] of [
    [`https://www.youtube.com/channel/${UC}`, `https://www.youtube.com/channel/${UC.toLowerCase()}`],
    ['https://www.youtube.com/watch?v=aBcDeF12345', 'https://www.youtube.com/watch?v=abcdef12345'],
    ['https://youtu.be/aBcDeF12345', 'https://youtu.be/ABCDEF12345'],
    ['https://live.example.org/room?id=42', 'https://live.example.org/room?id=43'],
    ['https://live.example.org/Room', 'https://live.example.org/room'],
    ['https://live.example.org/?channel=a', 'https://live.example.org/'],
    ['https://live.example.org/#/room/1', 'https://live.example.org/#/room/2'],
    ['https://live.example.org:8443/a', 'https://live.example.org/a'],
    ['https://www.twitch.tv/videos/123', 'https://www.twitch.tv/videos/124'],
    ['https://www.twitch.tv/someone', 'https://kick.com/someone'],
    ['https://www.youtube.com/@someone', 'https://www.youtube.com/c/someone'],
  ]) assert.notEqual(channelKey(one), channelKey(other), one);
  assert.equal(liveAddress(`https://www.youtube.com/channel/${UC}?si=x`), `https://www.youtube.com/channel/${UC}/live`, 'yt-dlp gets the exact number');
  assert.equal(channelKey('not a link'), 'not a link');
});

test('the window and the previous list agree on what is the same channel', () => {
  const shared = 'https://m.youtube.com/@Someone/videos?si=abc';
  const list = [{ id: '1', url: 'https://www.youtube.com/@someone' }];
  assert.equal(makeWatchItem({ url: shared }, list).duplicate, true);
  assert.deepEqual(window.importedChannels(list, [{ url: shared }, { url: 'https://kick.com/someone' }]).map(one => one.url), ['https://kick.com/someone']);
  assert.equal(window.autoRecordCount([{ id: 'a', url: shared, enabled: true }, { id: 'b', url: 'https://youtube.com/@someone/live', enabled: true }], { max: 50, previousList: [list[0].url] }), 1);
  const other = `https://www.youtube.com/channel/${UC}`;
  assert.equal(makeWatchItem({ url: other.toLowerCase() }, [{ url: other }]).duplicate, undefined);
  // The window's file is the main process's own: one source.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'autoRecord.ts'), 'utf8'), /from '\.\.\/electron\/watched-channels\.js'/);
});

const urls = (count, name) => Array.from({ length: count }, (_, index) => `https://www.twitch.tv/${name}${index}`);
function automatic(status, { ticked, previous = [] }) {
  const data = { watchlist: previous.map(url => ({ url })), ...(ticked ? { ticked_channels: ticked } : {}) };
  const channels = new AutomaticChannels({ store: { get: (key, fallback) => data[key] ?? fallback, set: (key, value) => { data[key] = value; } }, getLimits: () => limitsFor(status) });
  return { channels, data, on: (list) => list.filter(url => channels.includes(url)) };
}

test('Free: one channel in all, the same one for the window and for the main process', () => {
  const all = [...urls(3, 'main'), ...urls(3, 'old')];
  for (const [ticked, previous, expected] of [
    [urls(3, 'main'), urls(3, 'old'), 'https://www.twitch.tv/main0'],
    [[], urls(3, 'old'), 'https://www.twitch.tv/old0'],
    [urls(1, 'main'), [], 'https://www.twitch.tv/main0'],
  ]) {
    assert.deepEqual(automatic('FREE', { ticked, previous }).on(all), [expected]);
    const rows = urls(3, 'main').map((url, index) => ({ id: String(index), url, enabled: ticked.includes(url) }));
    const inWindow = window.recordingChannels(rows, { max: 1, free: true, previousList: previous });
    assert.deepEqual([...inWindow], [channelKey(expected)]);
    assert.equal(rows.filter(row => window.recordsItself(rows, row.id, { max: 1, free: true, previousList: previous })).length, ticked.length ? 1 : 0);
  }
  assert.deepEqual(automatic('FREE', { previous: urls(2, 'old') }).on(all), [], 'the window has not told what is ticked: none rather than one too many');
});

test('Pro and the trial: every ticked channel records, above 50 too, with the previous list', () => {
  const main = urls(60, 'main');
  const old = urls(5, 'old');
  for (const status of ['PRO', 'TRIAL', 'ELITE']) assert.equal(automatic(status, { ticked: main, previous: old }).on([...main, ...old]).length, 65);
  assert.equal(autoRecorded({ main: ['https://twitch.tv/a'], previous: ['https://m.twitch.tv/A'], max: 50, free: false }).size, 1);
});

test('a channel added to the previous list counts with those ticked in the main one', () => {
  const add = (max, ticked, url = 'https://kick.com/new') => makeWatchItem({ url }, [], max, ticked);
  assert.equal(add(1, ['https://www.twitch.tv/a']).error, 'PLAN_CHANNEL_LIMIT');
  assert.ok(add(1, []).item);
  assert.ok(add(1, ['https://kick.com/NEW/']).item, 'already the one that counts');
  assert.equal(add(50, urls(50, 'main')).error, 'PLAN_CHANNEL_LIMIT');
  assert.equal(add(50, urls(60, 'main')).error, 'PLAN_CHANNEL_LIMIT');
  assert.ok(add(50, urls(49, 'main')).item);
});

test('what the window tells is checked and saved only when it changes', () => {
  const { channels, data } = automatic('PRO', {});
  channels.setTicked('no');
  assert.equal(channels.ticked(), null);
  channels.setTicked(['https://kick.com/a', 5, null, `https://kick.com/${'x'.repeat(3000)}`]);
  assert.deepEqual(data.ticked_channels, ['https://kick.com/a']);
  const before = data.ticked_channels;
  channels.setTicked(['https://kick.com/a']);
  assert.equal(data.ticked_channels, before);
});

test('settings saved before the option existed keep their behaviour', () => {
  const saved = { scheduleEnabled: true, scheduleStart: '01:00', scheduleStop: '05:00', maxConcurrent: 4 };
  const settings = normalizeSettings(saved);
  assert.equal(settings.liveOutsideSchedule, false);
  assert.deepEqual({ ...saved }, Object.fromEntries(Object.keys(saved).map(key => [key, settings[key]])));
  assert.equal(normalizeSettings({ liveOutsideSchedule: true }, settings).liveOutsideSchedule, true);
  assert.equal(normalizeSettings({ liveOutsideSchedule: 'yes' }, settings).liveOutsideSchedule, false);
});
