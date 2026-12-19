'use strict';

// Runs the real ffmpeg and ffprobe on short generated videos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;
const Manager = require('../electron/yt-dlp-manager');
const { DownloadQueue } = require('../electron/download-queue');
const { DEFAULT_SETTINGS } = require('../electron/settings');

const run = (args) => {
  const result = spawnSync(ffmpeg, ['-y', '-v', 'error', ...args], { windowsHide: true });
  assert.equal(result.status, 0, String(result.stderr).slice(-400));
};

function makeVideo(file, { seconds = 6, gop = 2, codec = ['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-sc_threshold', '0'], rate = 48000, extra = [] } = {}) {
  run(['-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=duration=${seconds}:sample_rate=${rate}`,
    ...codec, '-g', String(gop * 30), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', ...extra, file]);
}

/** Moves the SEI unit of every key sample behind the picture, as in the YouTube file that broke the broadcast. */
function moveSeiAfterKeyframe(file) {
  const tagged = `${file}.tagged.mp4`;
  run(['-i', file, '-c', 'copy', '-bsf:v', 'h264_metadata=sei_user_data=086f3693-b7b3-4f2c-9653-21492feee5b8+test', tagged]);
  const list = spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pos,size,flags', '-of', 'json', tagged], { encoding: 'utf8' });
  const data = fs.readFileSync(tagged);
  let moved = 0;
  for (const packet of JSON.parse(list.stdout).packets.filter(p => p.flags.includes('K'))) {
    const start = Number(packet.pos);
    const end = start + Number(packet.size);
    const units = [];
    for (let at = start; at < end; at += 4 + data.readUInt32BE(at)) units.push(Buffer.from(data.subarray(at, at + 4 + data.readUInt32BE(at))));
    const isSei = unit => (unit[4] & 31) === 6;
    if (units.some(isSei)) moved++;
    Buffer.concat([...units.filter(u => !isSei(u)), ...units.filter(isSei)]).copy(data, start);
  }
  fs.writeFileSync(file, data);
  fs.unlinkSync(tagged);
  assert.ok(moved > 1, 'the fixture has SEI units to move');
}

/** A manager without Electron: real queue, real pipeline, recorded events. */
function setup(dir, overrides = {}) {
  const records = new Map([['t', { id: 't', status: 'downloading' }]]);
  const events = [];
  const manager = Object.create(Manager.prototype);
  Object.assign(manager, {
    language: 'en', tasks: new Map(), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(1),
    held: false, shuttingDown: false, completedSinceIdle: 0, tempDir: dir, aria2: null,
    getLicenseStatus: () => 'PRO', getSettings: () => DEFAULT_SETTINGS,
    getFfmpegBin: () => ffmpeg, getFfprobeBin: () => ffprobe, getWindow: () => null,
    taskStore: {
      get: id => records.get(id), has: id => records.has(id), remove: id => records.delete(id), flush() {},
      update: (id, patch) => { if (records.has(id)) records.set(id, { ...records.get(id), ...patch }); },
    },
    sendToWindow(channel, payload) { events.push([channel, payload]); this._persistEvent(channel, payload); },
    sendLog() {},
  }, overrides);
  const task = { id: 't', url: 'https://www.youtube.com/watch?v=x', state: 'running', parts: [], options: { outputProfile: 'twitch', format: 'video_all', outputFolder: dir } };
  manager.tasks.set('t', task);
  manager.queue.enqueue('t');
  manager.queue.startNext();
  return { manager, task, record: () => records.get('t'), events };
}

async function inTempDir(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twitch-'));
  try { await body(dir); } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

const levelOf = (record, id) => record.twitchReport.checks.find(c => c.id === id).level;

test('44.1 kHz: sound converted, picture identical, original removed only at the end', () => inTempDir(async (dir) => {
  const source = path.join(dir, 'a.source.mp4');
  makeVideo(source, { rate: 44100 });
  const { manager, task, record, events } = setup(dir);
  task.twitchDuration = 6;
  await manager._prepareForTwitch(task, source);
  assert.equal(record().status, 'completed', JSON.stringify(record()));
  assert.equal(record().twitchReport.state, 'ready', JSON.stringify(record().twitchReport));
  assert.equal(levelOf(record(), 'frames'), 'ok');
  assert.deepEqual(fs.readdirSync(dir), ['a_Twitch.mp4']);
  const progress = events.filter(([c]) => c === 'download-progress').map(([, p]) => p.speed);
  assert.ok(progress.some(s => s.startsWith('Converting the sound')), progress.join('|'));
}));

test('keyframes every 2, 3 and 6 s give the three answers', () => inTempDir(async (dir) => {
  const seen = [];
  for (const gop of [2, 3, 6]) {
    const source = path.join(dir, `g${gop}.source.mp4`);
    makeVideo(source, { seconds: 12, gop });
    const { manager, task, record } = setup(dir);
    await manager._prepareForTwitch(task, source);
    seen.push([levelOf(record(), 'keyframes'), record().twitchReport.state]);
  }
  assert.deepEqual(seen, [['ok', 'ready'], ['usable', 'ready'], ['warn', 'check']]);
}));

test('an SEI unit after the keyframe breaks the broadcast, the prepared file does not', () => inTempDir(async (dir) => {
  const source = path.join(dir, 'sei.source.mp4');
  makeVideo(source);
  moveSeiAfterKeyframe(source);
  const { manager, task, record } = setup(dir);
  const raw = await manager._testChain(task, source, () => {});
  assert.equal(raw.ok, false);
  assert.match(raw.error, /PTS|Timestamps/i);
  await manager._prepareForTwitch(task, source);
  assert.equal(record().twitchReport.state, 'ready', JSON.stringify(record().twitchReport));
  assert.equal(levelOf(record(), 'frames'), 'ok');
}));

test('a file that is not H.264 is refused, kept, and never re-encoded on its own', () => inTempDir(async (dir) => {
  const source = path.join(dir, 'vp9.source.mp4');
  makeVideo(source, { seconds: 2, codec: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8'] });
  const { manager, task, record } = setup(dir);
  await manager._prepareForTwitch(task, source);
  assert.equal(record().status, 'error');
  assert.match(record().errorMsg, /^TWITCH_INCOMPATIBLE\|.*video/);
  assert.equal(record().twitchReport.canReencode, true);
  assert.deepEqual(fs.readdirSync(dir), ['vp9_original.mp4']);
  manager.tasks.clear();
  manager.remove('t');
  assert.deepEqual(fs.readdirSync(dir), ['vp9_original.mp4'], 'clearing the history line keeps the file');
}));

test('a download shorter than announced is never shown as finished', () => inTempDir(async (dir) => {
  const source = path.join(dir, 'short.source.mp4');
  makeVideo(source);
  const { manager, task, record } = setup(dir);
  task.twitchDuration = 60;
  await manager._prepareForTwitch(task, source);
  assert.equal(record().status, 'error');
  assert.match(record().errorMsg, /duration/);
  assert.deepEqual(fs.readdirSync(dir), ['short_incomplete.mp4']);
}));

test('cancel and pause stop the preparation; resume needs no new download', () => inTempDir(async (dir) => {
  const source = path.join(dir, 'c.source.mp4');
  makeVideo(source, { rate: 44100 });
  for (const action of ['pause', 'cancel']) {
    const { manager, task, record } = setup(dir);
    // Act as soon as ffmpeg writes the prepared file.
    const original = manager._runTwitchTool;
    manager._runTwitchTool = function (t, bin, args, onOutput) {
      const result = original.call(this, t, bin, args, onOutput);
      if (args.includes('filter_units=remove_types=6')) this[action]('t');
      return result;
    };
    await manager._prepareForTwitch(task, source);
    assert.deepEqual(fs.readdirSync(dir), ['c.source.mp4'], `${action} leaves no prepared file`);
    assert.equal(manager.queue.activeCount, 0, `${action} frees the slot`);
    if (action === 'cancel') assert.equal(record().errorMsg, 'CANCELED');
    else {
      assert.equal(record().status, 'paused');
      manager._runTwitchTool = original;
      let done;
      const finished = new Promise((resolve) => { done = resolve; });
      manager.onFinished = (_id, status) => done(status);
      manager.resume('t');
      assert.equal(await finished, 'completed');
      fs.unlinkSync(path.join(dir, 'c_Twitch.mp4'));
      makeVideo(source, { rate: 44100 });
    }
  }
}));

test('a full disk stops before writing, and during the work leaves only the original', () => inTempDir(async (dir) => {
  const source = path.join(dir, 'd.source.mp4');
  makeVideo(source);
  const before = setup(dir, { _freeBytes: () => 1000 });
  await before.manager._prepareForTwitch(before.task, source);
  assert.match(before.record().errorMsg, /^TWITCH_DISK_SPACE\|/);

  const during = setup(dir);
  const original = during.manager._runTwitchTool;
  during.manager._runTwitchTool = async function (t, bin, args, onOutput) {
    if (!args.includes('filter_units=remove_types=6')) return original.call(this, t, bin, args, onOutput);
    fs.writeFileSync(args[args.length - 1], 'half a file');
    return { code: 1, errors: 'av_interleaved_write_frame(): No space left on device' };
  };
  await during.manager._prepareForTwitch(during.task, source);
  assert.equal(during.record().errorMsg, 'DISK_FULL');
  assert.deepEqual(fs.readdirSync(dir), ['d.source.mp4']);
}));

test('not enough room for twice the size stops the download as soon as the size is known', () => inTempDir(async (dir) => {
  const { manager, task } = setup(dir, { _freeBytes: () => 1.5 * 1024 ** 3 });
  manager._readTwitchInfo('t', `LVD-TWITCH|60|${1024 ** 3}|0|a.source.mp4\n`, dir);
  assert.equal(task.hasFatalError, true);
  assert.equal(task.fatalErrorCode, 'TWITCH_DISK_SPACE|2.0|1.5');
}));

test('yt-dlp failures get a clear reason in this mode', async () => {
  const { manager, task } = setup(os.tmpdir(), { ytDlpVersion: async () => '2026.12.12', _listCodecs: async () => ['AV1', 'VP9'] });
  assert.equal(manager._noteTwitchError(task, 'ERROR: [youtube] x: Requested format is not available.'), true);
  assert.equal(await manager._twitchFailure(task), 'TWITCH_NO_H264|AV1, VP9');
  task.twitchNoFormat = false;
  assert.equal(manager._noteTwitchError(task, 'ERROR: unable to download video data: HTTP Error 403: Forbidden'), true);
  assert.equal(await manager._twitchFailure(task), 'YTDLP_403|2026.12.12');
  assert.equal(manager._noteTwitchError({ url: 'https://kick.com/x' }, 'HTTP Error 403: Forbidden'), false);
});

test('re-encoding on request: new file with 2 s keyframes, the chosen file is untouched', () => inTempDir(async (dir) => {
  const source = path.join(dir, 'r_Twitch.mp4');
  makeVideo(source, { seconds: 12, gop: 12 });
  const hash = fs.readFileSync(source).toString('base64');
  const { manager, task, record } = setup(dir);
  task.options.reencodeSource = source;
  task.options.reencode = true;
  await manager._prepareForTwitch(task, source);
  assert.equal(record().status, 'completed', record().errorMsg);
  assert.equal(record().twitchReport.state, 'ready', JSON.stringify(record().twitchReport));
  assert.ok(record().twitchReport.encoder);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['r_Twitch.mp4', 'r_Twitch_reencode.mp4']);
  assert.equal(fs.readFileSync(source).toString('base64'), hash);
}));
