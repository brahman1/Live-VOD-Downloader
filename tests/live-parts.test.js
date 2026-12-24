'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;
const Manager = require('../electron/yt-dlp-manager');

const proto = (Manager.YtDlpManager || Manager).prototype;

function fakeManager(dir) {
  const logs = [];
  return {
    logs,
    tempDir: path.join(dir, 'tmp'),
    processes: new Map(),
    sendLog: (_id, message) => logs.push(message),
    getFfmpegBin: () => ffmpeg,
    getFfprobeBin: () => ffprobe,
    _runFfmpeg: proto._runFfmpeg,
    _validateMediaFile: proto._validateMediaFile,
    _joinLiveParts: proto._joinLiveParts,
    _liveParts: proto._liveParts,
    _rememberLivePart: proto._rememberLivePart,
    _stoppedLiveDone: proto._stoppedLiveDone,
    _liveToAudio: proto._liveToAudio,
    _probe: proto._probe,
    _liveTimesOff: proto._liveTimesOff,
    _settleLiveFrames: proto._settleLiveFrames,
  };
}

/** A few seconds of MPEG-TS, like a live .part written by yt-dlp. */
function tsPart(file, seconds, frequency) {
  const result = spawnSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', `testsrc=size=160x120:rate=25:duration=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=${seconds}`, '-c:v', 'libx264', '-preset', 'ultrafast',
    '-c:a', 'aac', '-f', 'mpegts', file], { windowsHide: true });
  assert.equal(result.status, 0, String(result.stderr).slice(-300));
}

function duration(file) {
  return Number(spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout);
}

test('the parts of a live cut by drops are kept, then joined into one file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-parts-'));
  try {
    const first = path.join(dir, 'channel_20261218-100.mp4.part');
    const second = path.join(dir, 'channel_20261218-200.mp4.part');
    tsPart(first, 3, 440);
    tsPart(second, 4, 880);

    const manager = fakeManager(dir);
    const task = { livePartPath: first };
    manager._rememberLivePart(task); // drop: the next attempt writes another file
    task.livePartPath = second;
    manager._rememberLivePart(task);
    assert.deepEqual(manager._liveParts(task), [first, second]);

    const destination = path.join(dir, 'channel_stopped.mp4');
    assert.equal(await manager._joinLiveParts('t', manager._liveParts(task), destination), true, manager.logs.join('\n'));
    assert.ok(Math.abs(duration(destination) - 7) < 0.6, `joined duration ${duration(destination)}`);
    assert.equal(fs.existsSync(first) || fs.existsSync(second), false, 'parts removed once joined');
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes('.join')), [], 'no temporary segment left');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a part that cannot be read keeps every original file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-parts-'));
  try {
    const good = path.join(dir, 'a.mp4.part');
    const broken = path.join(dir, 'b.mp4.part');
    tsPart(good, 2, 440);
    fs.writeFileSync(broken, 'not a video');
    const manager = fakeManager(dir);
    const destination = path.join(dir, 'out.mp4');
    assert.equal(await manager._joinLiveParts('t', [good, broken], destination), false);
    assert.equal(fs.existsSync(good) && fs.existsSync(broken), true);
    assert.equal(fs.existsSync(destination), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a live that yt-dlp closed itself when stopped (macOS) ends as completed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-parts-'));
  try {
    // SIGINT: yt-dlp and FFmpeg finish the MP4 and move it from .part to its final name.
    const finished = path.join(dir, 'channel_20261221_x_720p.mp4');
    const ts = path.join(dir, 'source.ts');
    tsPart(ts, 2, 440);
    assert.equal(spawnSync(ffmpeg, ['-y', '-i', ts, '-c', 'copy', finished]).status, 0);
    const finishes = [];
    const manager = {
      ...fakeManager(dir),
      destinations: new Map(),
      sendToWindow: () => {},
      _finishTask: (id, status, code) => finishes.push([status, code]),
      _finishedLiveFile: proto._finishedLiveFile,
    };
    const task = { livePartPath: `${finished}.part` };
    await proto._finalizeLivePart.call(manager, 'live', task, dir);
    assert.deepEqual(finishes, [['completed', undefined]], manager.logs.join('\n'));
    assert.equal(manager.destinations.get('live'), finished);

    // Nothing usable at all: still a failure, as before.
    const empty = [];
    const none = { ...manager, destinations: new Map(), _finishTask: (id, status, code) => empty.push([status, code]) };
    await proto._finalizeLivePart.call(none, 'live2', { livePartPath: path.join(dir, 'missing.mp4.part') }, dir);
    assert.deepEqual(empty, [['failed', 'LIVE_EMPTY']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** The streams of a file, as "video,audio". */
function streams(file) {
  const result = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'csv=p=0', file], { windowsHide: true });
  return String(result.stdout).trim().split(/\r?\n/).map(line => line.trim()).sort().join(' ');
}

test('a stopped live keeps its picture, and only its sound when "audio only" was asked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-parts-'));
  try {
    const stop = async (name, options) => {
      const part = path.join(dir, `${name}.mp4.part`);
      tsPart(part, 2, 440);
      const finishes = [];
      const sizes = [];
      const manager = {
        ...fakeManager(dir),
        destinations: new Map(),
        sendToWindow: (channel, payload) => { if (channel === 'download-progress') sizes.push(payload.size); },
        _finishTask: (id, status, code) => finishes.push([status, code]),
        _waitForStableFile: async () => true,
        _formatFileSize: proto._formatFileSize,
      };
      await proto._finalizeLivePart.call(manager, name, { livePartPath: part, options }, dir);
      // The remux ends in ffmpeg's "close": wait for the task's end.
      for (let i = 0; i < 300 && !finishes.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
      assert.deepEqual(finishes, [['completed', undefined]], manager.logs.join('\n'));
      return { file: manager.destinations.get(name), part, shown: sizes[sizes.length - 1] };
    };

    const video = await stop('video', { format: 'optimized' });
    assert.match(path.basename(video.file), /^video_stopped-\d+\.mp4$/);
    assert.equal(streams(video.file), 'aac,audio h264,video');

    const audio = await stop('audio', { format: 'audio' });
    assert.match(path.basename(audio.file), /^audio_stopped-\d+\.mp3$/);
    assert.equal(streams(audio.file), 'mp3,audio');
    assert.ok(Math.abs(duration(audio.file) - 2) < 0.5);
    assert.equal(fs.existsSync(audio.part), false, 'the recorded part is gone once the MP3 is valid');
    // The row shows the size of the file that is kept, not of the recording it came from.
    assert.equal(audio.shown, proto._formatFileSize(fs.statSync(audio.file).size));
    assert.equal(video.shown, proto._formatFileSize(fs.statSync(video.file).size));
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith('audio')), [path.basename(audio.file)], 'no video left beside it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A part where two frames keep a display time hours away, as Twitch leaves them where its advert ends. */
function strayPart(file, seconds) {
  const clean = `${file}.clean.ts`;
  tsPart(clean, seconds, 440);
  const result = spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', clean, '-c', 'copy',
    '-bsf:v', 'setts=pts=if(between(N\\,30\\,31)\\,PTS+8865/TB\\,PTS)', '-f', 'mpegts', file], { windowsHide: true });
  assert.equal(result.status, 0, String(result.stderr));
  fs.unlinkSync(clean);
  // The fault is really in the file. (Copied as it is, FFmpeg 6 makes it claim hours; FFmpeg 8 no longer does.)
  const times = spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,dts_time', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout;
  const stray = times.split(/\r?\n/).filter(line => { const [pts, dts] = line.split(',').map(Number); return pts - dts > 10; });
  assert.equal(stray.length, 2, 'the test file has no stray frame');
}

test('a frame with a display time hours away does not make the finished live claim that length', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-parts-'));
  try {
    // Stopped or recovered: one part, copied into its final file.
    const part = path.join(dir, 'twitch.mp4.part');
    strayPart(part, 4);
    const finishes = [];
    const manager = {
      ...fakeManager(dir),
      destinations: new Map(),
      sendToWindow: () => {},
      _finishTask: (id, status, code) => finishes.push([status, code]),
      _waitForStableFile: async () => true,
      _formatFileSize: proto._formatFileSize,
    };
    await proto._finalizeLivePart.call(manager, 'one', { livePartPath: part, options: { format: 'optimized' } }, dir);
    for (let i = 0; i < 300 && !finishes.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(finishes, [['completed', undefined]], manager.logs.join('\n'));
    const one = manager.destinations.get('one');
    assert.ok(Math.abs(duration(one) - 4) < 0.6, `duration of the finished file: ${duration(one)}`);
    assert.equal(streams(one), 'aac,audio h264,video');

    // Stopped on macOS or Linux: yt-dlp closed the MP4 itself, with the stray frames in it.
    const own = path.join(dir, 'own.mp4');
    strayPart(`${own}.ts`, 4);
    assert.equal(spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', `${own}.ts`, '-c', 'copy', own], { windowsHide: true }).status, 0);
    fs.unlinkSync(`${own}.ts`);
    assert.equal(await proto._liveTimesOff.call(manager, own), true, 'the plain copy keeps the stray frames');
    finishes.length = 0;
    manager._finishedLiveFile = proto._finishedLiveFile;
    await proto._finalizeLivePart.call(manager, 'own', { livePartPath: `${own}.part`, options: { format: 'optimized' } }, dir);
    for (let i = 0; i < 300 && !finishes.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(finishes, [['completed', undefined]], manager.logs.join('\n'));
    assert.equal(manager.destinations.get('own'), own, 'the file keeps its name');
    assert.equal(await proto._liveTimesOff.call(manager, own), false, 'the frames are back at their turn');
    assert.ok(Math.abs(duration(own) - 4) < 0.6, `duration of the file yt-dlp closed: ${duration(own)}`);
    assert.equal(streams(own), 'aac,audio h264,video');
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith('own')), ['own.mp4'], 'no copy left beside it');

    // Cut by a drop: each part is copied, then they are joined.
    const first = path.join(dir, 'drop-100.mp4.part');
    const second = path.join(dir, 'drop-200.mp4.part');
    strayPart(first, 3);
    tsPart(second, 4, 880);
    const joined = path.join(dir, 'drop_full.mp4');
    assert.equal(await fakeManager(dir)._joinLiveParts('two', [first, second], joined), true);
    assert.ok(Math.abs(duration(joined) - 7) < 0.6, `duration of the joined file: ${duration(joined)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a long healthy live is never taken for one with stray frames', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-parts-'));
  try {
    // Long enough for FFprobe to answer in several pieces: a line cut in two must not count.
    const file = path.join(dir, 'long.mp4');
    const made = spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=30:duration=1500',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', file], { windowsHide: true });
    assert.equal(made.status, 0, String(made.stderr).slice(-300));
    const manager = fakeManager(dir);
    for (let i = 0; i < 6; i++) assert.equal(await manager._liveTimesOff(file), false, `read ${i + 1}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
