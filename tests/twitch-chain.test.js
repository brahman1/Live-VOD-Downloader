'use strict';

// The broadcast test runs two FFmpeg, the first feeding the second. Whatever stops first, both
// end, the test answers, and the download's slot is free again.
const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;

const FLOOD = 'const b = Buffer.alloc(65536); const go = () => { while (process.stdout.write(b)); process.stdout.once("drain", go); }; go();';
const SHORT = 'process.stdout.write(Buffer.alloc(300000));';
const READ_ALL = 'process.stdin.resume();';

const real = childProcess.spawn;
let started = [];
let programs = null; // two scripts in place of the two FFmpeg of the broadcast test
childProcess.spawn = (bin, args, options) => {
  const isChain = args.includes('mpegts');
  const script = isChain && programs ? programs[args.includes('flv') ? 1 : 0] : null;
  const proc = script === 'missing' ? real(path.join(os.tmpdir(), 'no-such-program'), [], options)
    : script ? real(process.execPath, ['-e', script], options) : real(bin, args, options);
  if (isChain) started.push(proc);
  return proc;
};
const Manager = require('../electron/yt-dlp-manager');
const { DownloadQueue } = require('../electron/download-queue');
const { DEFAULT_SETTINGS } = require('../electron/settings');

const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (proc) => { try { return Boolean(proc.pid) && process.kill(proc.pid, 0); } catch (_) { return false; } };

/** The answer, or a failure: a test that waits for ever is what this file is about. */
async function answers(promise, what) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what}: no answer`)), 8000); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
}

async function released(manager, what) {
  const open = () => started.flatMap((proc) => [proc.stdin, proc.stdout, proc.stderr]).filter((stream) => stream && !stream.destroyed);
  for (let i = 0; i < 40 && (started.some(alive) || open().length); i++) await tick(50);
  const left = started.filter(alive);
  left.forEach((proc) => proc.kill('SIGKILL'));
  assert.equal(left.length, 0, `${what}: a process is still running`);
  assert.equal(manager.processes.size, 0, `${what}: the task still holds a process`);
  assert.equal(open().length, 0, `${what}: a pipe is still open`);
}

function setup(dir) {
  started = [];
  const records = new Map([['t', { id: 't', status: 'downloading' }]]);
  const manager = Object.create(Manager.prototype);
  Object.assign(manager, {
    language: 'en', tasks: new Map(), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(1),
    held: false, shuttingDown: false, completedSinceIdle: 0, tempDir: dir, aria2: null,
    getLicenseStatus: () => 'PRO', getSettings: () => DEFAULT_SETTINGS,
    getFfmpegBin: () => ffmpeg, getFfprobeBin: () => ffprobe, getWindow: () => null,
    taskStore: { get: (id) => records.get(id), has: (id) => records.has(id), remove: (id) => records.delete(id), flush() {}, update: (id, patch) => records.set(id, { ...records.get(id), ...patch }) },
    sendToWindow(channel, payload) { this._persistEvent(channel, payload); },
    sendLog() {},
  });
  const task = { id: 't', url: 'https://www.youtube.com/watch?v=x', state: 'running', parts: [], options: { outputProfile: 'twitch', format: 'video_all', outputFolder: dir } };
  manager.tasks.set('t', task);
  manager.queue.enqueue('t');
  manager.queue.startNext();
  return { manager, task, record: () => records.get('t') };
}

async function inTempDir(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-chain-'));
  try { await body(dir); } finally { programs = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

for (const [name, scripts, ok] of [
  ['the second stops with an error while the first is writing', [FLOOD, 'process.stdin.once("data", () => process.exit(1))'], false],
  ['the second stops without an error before the end of the file', [FLOOD, 'process.stdin.once("data", () => process.exit(0))'], false],
  ['the first has written everything when the second stops', [SHORT, 'process.stdin.once("data", () => setTimeout(() => process.exit(1), 100)).pause();'], false],
  ['the second stops before reading anything', [FLOOD, 'process.exit(1)'], false],
  ['the second does not start', [FLOOD, 'missing'], false],
  ['the first does not start', ['missing', READ_ALL], false],
  ['neither starts', ['missing', 'missing'], false],
  ['the first fails in the middle of the file', ['process.stdout.write(Buffer.alloc(300000), () => process.exit(1));', READ_ALL], false],
  ['the second reports a broken stream and ends well', [SHORT, `console.error("Timestamps are unset in a packet"); ${READ_ALL}`], false],
  ['both reach the end', [SHORT, READ_ALL], true],
]) {
  test(`the broadcast test ends: ${name}`, () => inTempDir(async (dir) => {
    programs = scripts;
    const { manager, task } = setup(dir);
    const result = await answers(manager._testChain(task, 'unused', () => {}), name).catch(async (error) => { await released(manager, name).catch(() => {}); throw error; });
    assert.equal(result.ok, ok, JSON.stringify(result));
    assert.equal(typeof result.error, 'string');
    await released(manager, name);
  }));
}

/** A few seconds of noise, far more than the pipes hold. */
function makeVideo(file) {
  const run = childProcess.spawnSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=640x360:r=30:d=8,geq=random(1)*255:128:128', '-f', 'lavfi', '-i', 'sine=duration=8:sample_rate=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', file], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(fs.statSync(file).size > 5e6);
}

test('real FFmpeg: the second one killed, a cancel, a pause and the end of the app', () => inTempDir(async (dir) => {
  const made = path.join(dir, 'made.mp4');
  makeVideo(made);
  const cases = {
    killed: (manager) => manager.processes.get('t').kill('SIGKILL'),
    cancel: (manager) => manager.cancel('t'),
    pause: (manager) => manager.pause('t'),
    shutdown: (manager) => manager.shutdown(),
  };
  for (const [name, act] of Object.entries(cases)) {
    const folder = path.join(dir, name);
    fs.mkdirSync(folder);
    const source = path.join(folder, 'v.source.mp4');
    fs.copyFileSync(made, source);
    const { manager, task, record } = setup(folder);
    const original = manager._testChain;
    manager._testChain = function (t, file, onBytes) {
      let done = false;
      return original.call(this, t, file, (bytes) => { onBytes(bytes); if (!done) { done = true; act(this); } });
    };
    await answers(manager._prepareForTwitch(task, source), name);
    await released(manager, name);
    const files = fs.readdirSync(folder);
    if (name === 'killed') {
      // Said in the report, never passed as ready, and nothing is lost.
      assert.equal(record().errorMsg, 'TWITCH_INCOMPATIBLE|chain');
      assert.equal(record().twitchReport.state, 'incompatible');
      assert.deepEqual(files, ['v_original.mp4']);
    } else {
      assert.ok(files.includes('v.source.mp4'), `${name}: the download is kept`);
      if (name !== 'shutdown') assert.deepEqual(files, ['v.source.mp4'], `${name} leaves no prepared file`);
    }
    if (name !== 'shutdown') assert.equal(manager.queue.activeCount, 0, `${name} frees the slot`);
  }
}));
