'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const rules = require('../electron/twitch-ready');
const { normalizeSettings, DEFAULT_SETTINGS } = require('../electron/settings');

const H264 = { codec: 'h264', pixFmt: 'yuv420p', width: 1920, height: 1080, fps: 60, duration: 100 };
const AAC = { codec: 'aac', profile: 'LC', sampleRate: 48000, channels: 2, duration: 100 };
const judge = (over = {}) => rules.judge({ probe: { video: H264, audio: AAC, duration: 100 }, scan: { maxGap: 2, kbps: 4500 }, announced: 100, chain: { ok: true }, framesIdentical: true, ...over });
const level = (report, id) => report.checks.find(c => c.id === id)?.level;

test('the mode is off by default and never touches lives, files or sound-only downloads', () => {
  assert.equal(DEFAULT_SETTINGS.outputProfile, 'best');
  assert.equal(normalizeSettings({ outputProfile: 'nope' }).outputProfile, 'best');
  assert.equal(normalizeSettings({ twitchBitrateKbps: 9000 }).twitchBitrateKbps, 6000);
  assert.equal(rules.isTwitchReady({ outputProfile: 'best' }), false);
  assert.equal(rules.isTwitchReady({ outputProfile: 'twitch', format: 'video_all' }), true);
  for (const other of [{ isLive: true }, { engine: 'aria2' }, { format: 'audio' }, { format: 'video_only' }]) {
    assert.equal(rules.isTwitchReady({ outputProfile: 'twitch', ...other }), false);
  }
});

test('sound: 44.1 kHz is converted, AAC 48 kHz stereo is copied, the picture always is', () => {
  const converted = rules.prepareArguments('in', 'out', { ...AAC, sampleRate: 44100 }).join(' ');
  assert.match(converted, /-c:v copy -bsf:v filter_units=remove_types=6 -c:a aac -b:a 160k -ar 48000 -ac 2/);
  const copied = rules.prepareArguments('in', 'out', AAC).join(' ');
  assert.match(copied, /-c:v copy .*-c:a copy/);
  assert.equal(rules.audioIsReady({ ...AAC, channels: 6 }), false);
  assert.equal(rules.audioIsReady({ ...AAC, profile: 'HE-AAC' }), false);
});

test('keyframes: 2 s is fine, 3 s is usable, 6 s needs a look', () => {
  assert.deepEqual([2, 2.002, 3, 4, 6].map(maxGap => level(judge({ scan: { maxGap, kbps: 4500 } }), 'keyframes')), ['ok', 'ok', 'usable', 'usable', 'warn']);
  assert.deepEqual([2, 3, 6].map(maxGap => judge({ scan: { maxGap, kbps: 4500 } }).state), ['ready', 'ready', 'check']);
  const late = judge({ scan: { maxGap: 6, kbps: 4500 } });
  assert.equal(late.checks.find(c => c.id === 'keyframes').value, '6 s');
  assert.equal(late.canReencode, true);
});

test('the longest gap counts the end of the file, and B-frames do not disturb it', () => {
  const scan = new rules.KeyframeScan();
  for (const line of ['0.0,1000,K_', '0.2,100,__', '0.1,100,__', '2.0,1000,K_', '7.5,100,__\r']) scan.line(line);
  assert.equal(scan.result().maxGap, 5.5);
  assert.equal(scan.result().keyframes, 2);
});

test('what Twitch refuses, or an incomplete file, is never called ready', () => {
  const withVideo = video => judge({ probe: { video: { ...H264, ...video }, audio: AAC } }).state;
  assert.equal(withVideo({ codec: 'av1' }), 'incompatible');
  assert.equal(withVideo({ pixFmt: 'yuv420p10le' }), 'incompatible');
  assert.equal(withVideo({ width: 2560, height: 1440 }), 'incompatible');
  assert.equal(withVideo({ fps: 120 }), 'incompatible');
  assert.equal(judge({ probe: { video: H264, audio: { ...AAC, sampleRate: 44100 } } }).state, 'incompatible');
  assert.equal(judge({ probe: { video: H264, audio: null } }).canReencode, false);
  assert.equal(judge({ chain: { ok: false, error: 'Packet is missing PTS' } }).state, 'incompatible');
  assert.equal(judge({ framesIdentical: false }).state, 'incompatible');
  const cut = judge({ announced: 200 });
  assert.equal(cut.state, 'incompatible');
  assert.equal(cut.canReencode, false, 're-encoding cannot bring missing minutes back');
  assert.equal(judge({ scan: { maxGap: 2, kbps: 7000 } }).state, 'check');
  assert.equal(level(judge({ probe: { video: H264, audio: { ...AAC, duration: 98.5 } } }), 'sync'), 'warn');
});

test('announced duration and size come out of yt-dlp\'s output', () => {
  const { info, rest } = rules.takeInfo(`LVD-TWITCH|634|1000|4000|${path.join(path.parse(process.cwd()).root, 'a', 'name.source.mp4')}\r\n[download] 1%\n`);
  assert.deepEqual(info, { duration: 634, size: 1000, fileName: 'name.source.mp4' });
  assert.match(rest, /^\[download\] 1%/);
  assert.equal(rules.takeInfo('LVD-TWITCH|10|0|8000|a.mp4').info.size, 10_000_000, 'estimated from the bitrate');
});

test('codec names shown when there is no H.264', () => {
  assert.deepEqual(rules.codecFamilies(['none', 'av01.0.09M.08', 'vp9', 'vp09.00.41.08', null]), ['AV1', 'VP9']);
});

test('names: source, result, and never over an existing file', () => {
  const name = file => file.replace(/\\/g, '/');
  assert.equal(name(rules.targetFor('/v/a.source.mp4')), '/v/a_Twitch.mp4');
  assert.equal(name(rules.targetFor('/v/a_Twitch.mp4', { reencoded: true })), '/v/a_Twitch_reencode.mp4');
  const taken = new Set(['/v/a_Twitch.mp4']);
  assert.equal(name(rules.targetFor('/v/a.source.mp4', { exists: f => taken.has(name(f)) })), '/v/a_Twitch_2.mp4');
});

test('re-encoding stays within the limits and puts a keyframe every 2 s', () => {
  const args = rules.reencodeArguments('in', 'out', { video: { ...H264, fps: 120 }, audio: AAC }, rules.ENCODERS[3], 99999);
  const text = args.join(' ');
  assert.match(text, /fps=60,format=yuv420p/);
  assert.match(text, /-b:v 6000k -maxrate 6000k/);
  assert.match(text, /-g 120 -force_key_frames expr:gte\(t,n_forced\*2\)/);
});
