'use strict';

// The watch and the recordings, from one live to the next, with the real yt-dlp and FFmpeg on a
// small live site served from this computer. Only the waiting times are shortened. The channels
// are watched through the previous list (dvr.js); the main list shares everything but its loop,
// which is tested in channel-watch.test.js.
const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;
const Manager = require('../electron/yt-dlp-manager');
const { LIVE_TIMES } = require('../electron/manager-live');
const { DownloadQueue } = require('../electron/download-queue');
const { LiveRecorder } = require('../electron/live-recorder');
const { TaskStore } = require('../electron/task-store');
const { normalizeSettings } = require('../electron/settings');
const { setupDvr } = require('../electron/dvr');
const { LiveSite } = require('./helpers/live-site');

const ytDlp = path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const skip = fs.existsSync(ytDlp) ? false : 'yt-dlp is not in bin/';
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

Object.assign(LIVE_TIMES, { stalled: 5000, startStalled: 20000, firstWait: 500, longestWait: 1000, afterEnd: 500, confirm: 400, steady: 3000, giveUp: 25000 });

let root;
before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-cycle-'));
  fs.mkdirSync(path.join(root, 'pieces'));
  if (!skip) LiveSite.makePieces(path.join(root, 'pieces'));
});
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

/** The app without its window: list of channels, watch, recordings, saved tasks. */
class App {
  static async open(name, channels, { status = 'PRO', maxConcurrent = 10 } = {}) {
    const app = new App();
    app.site = await LiveSite.open(path.join(root, 'pieces'));
    app.dir = path.join(root, name);
    app.out = path.join(app.dir, 'out');
    fs.mkdirSync(app.out, { recursive: true });
    app.data = { watchlist: channels.map(channel => ({ id: channel, url: app.site.url(channel), name: channel })) };
    app.plan = { status, maxConcurrent };
    app.events = [];
    app.logs = [];
    app.launch();
    return app;
  }

  launch() {
    const store = { get: (key, fallback) => (key in this.data ? structuredClone(this.data[key]) : fallback), set: (key, value) => { this.data[key] = structuredClone(value); } };
    this.taskStore = new TaskStore(path.join(this.dir, 'tasks.json'), { debounceMs: 20 });
    this.taskStore.load();
    const manager = Object.create(Manager.prototype);
    const getSettings = () => normalizeSettings({ maxConcurrent: this.plan.maxConcurrent });
    Object.assign(manager, {
      language: 'en', tasks: new Map(), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(1),
      held: false, shuttingDown: false, completedSinceIdle: 0, aria2: null, taskStore: this.taskStore, tempDir: null,
      getLicenseStatus: () => this.plan.status, getSettings, getWindow: () => null,
      getFfmpegBin: () => ffmpeg, getFfmpegDir: () => ffmpeg, getFfprobeBin: () => ffprobe, getYtDlpPath: () => ytDlp,
      sendLog: (id, message) => this.logs.push(`${id} ${message}`), _checkLive: async (url) => this.site.check(url),
    });
    manager.applyPlan();
    const send = (channel, payload) => this.events.push([channel, payload]);
    const persist = manager.sendToWindow;
    manager.sendToWindow = (channel, payload) => { persist.call(manager, channel, payload); send(channel, payload); };
    const recorder = new LiveRecorder({ getManager: () => manager, startDownload: (id, url, options) => manager.download(id, url, options), send, store });
    manager.onLiveEnded = (task, status, error) => recorder.ended(task, status, error);
    manager.restore();
    manager.recoverLives();
    const checkChannel = async (url) => {
      const id = recorder.active(url);
      if (id) return { state: 'recording', id };
      const answer = this.site.check(url);
      if (answer.state === 'offline') recorder.offline(url);
      return answer;
    };
    this.dvr = setupDvr({ ipcMain: { handle() {} }, store, getManager: () => manager, getSettings, getDefaultFolder: () => this.out, checkChannel, recorder, send });
    this.dvr.stop();
    this.timer = setInterval(() => this.dvr.check(), 300);
    Object.assign(this, { manager, recorder });
  }

  quit() { clearInterval(this.timer); this.manager.shutdown(); }

  /**
   * A forced close: nothing is stopped and nothing more is saved. yt-dlp and FFmpeg go on
   * by themselves, as they do when the app is killed. Returns their process numbers.
   */
  crash() {
    clearInterval(this.timer);
    this.taskStore.flush();
    this.taskStore._scheduleSave = () => {};
    const manager = this.manager;
    manager.shuttingDown = true;
    manager.sendToWindow = () => {};
    for (const task of manager.tasks.values()) { clearInterval(task.liveMonitor); clearTimeout(task.retryTimer); }
    const left = [...manager.processes.values()];
    for (const proc of left) {
      proc.removeAllListeners();
      for (const stream of [proc.stdout, proc.stderr]) if (stream) { stream.removeAllListeners(); stream.resume(); }
    }
    manager.processes.clear();
    return left.map(proc => proc.pid);
  }

  recording(channel) { return [...this.manager.tasks.values()].find(task => task.url === this.site.url(channel) && task.options.isLive); }

  /** Waits until the channel's recording has received data. */
  async records(channel, liveId) {
    await this.until(() => { const task = this.recording(channel); return task && task.liveLastSize > 0 && (!liveId || task.liveId === liveId); }, `recording of ${channel} ${liveId || ''}`);
    return this.recording(channel);
  }

  done() { return this.taskStore.all().filter(record => record.status === 'completed'); }

  async until(test, what, ms = 40000) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (test()) return;
    assert.fail(`${what} not reached. Tasks: ${JSON.stringify(this.taskStore.all().map(({ id, status, errorMsg }) => ({ id, status, errorMsg })))}\n${this.logs.filter(line => !/Process:/.test(line)).slice(-25).join('\n')}`);
  }

  async close() {
    this.quit();
    this.taskStore.flush();
    this.site.close();
    await wait(500);
  }
}

const seconds = (file) => Number(spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true }).stdout);
const print = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const videos = (app) => fs.readdirSync(app.out).filter(name => /\.mp4$/.test(name));
/** Nothing half-made is left beside the videos, and every finished record has its own valid file. */
function checkFiles(app, count) {
  const files = app.done().map(record => record.destination);
  assert.equal(files.length, count, app.logs.slice(-15).join('\n'));
  assert.equal(new Set(files).size, count, 'one file each');
  for (const file of files) assert.ok(seconds(file) > 1, `${file} is a video`);
  assert.equal(videos(app).length, count);
  assert.deepEqual(fs.readdirSync(app.out).filter(name => !/\.mp4$/.test(name)), []);
}

describe('watching channels and recording their lives', { concurrency: 8, skip, timeout: 170000 }, () => {
  it('three lives in a row on one channel, without a restart: three recordings', async () => {
    const app = await App.open('three', ['a']);
    try {
      const kept = [];
      for (const [index, live] of ['one', 'two', 'three'].entries()) {
        app.site.start('a', live);
        await app.records('a', live);
        await wait(2000);
        app.site.end('a');
        await app.until(() => app.done().length === index + 1, `end of ${live}`);
        for (const [file, sum] of kept) assert.equal(print(file), sum, 'earlier recordings are untouched');
        const file = app.done().at(-1).destination;
        assert.match(path.basename(file), new RegExp(`_${live}-\\d+`));
        kept.push([file, print(file)]);
      }
      checkFiles(app, 3);
      assert.equal(app.manager.tasks.size, 0);
    } finally { await app.close(); }
  });

  it('several channels at once, each in its own file', async () => {
    const app = await App.open('several', ['a', 'b', 'c']);
    try {
      for (const channel of ['a', 'b', 'c']) app.site.start(channel, `live-${channel}`);
      await Promise.all(['a', 'b', 'c'].map(channel => app.records(channel)));
      assert.equal(app.manager.queue.activeCount, 3);
      await wait(2000);
      for (const channel of ['a', 'b', 'c']) app.site.end(channel);
      await app.until(() => app.done().length === 3, 'the three ends');
      checkFiles(app, 3);
    } finally { await app.close(); }
  });

  it('the Internet goes and comes back: one recording, joined, not two', async () => {
    const app = await App.open('cut', ['a']);
    try {
      app.site.start('a', 'one');
      const task = await app.records('a');
      await wait(4000);
      app.site.cut();
      await app.until(() => task.state === 'retrying', 'the cut seen');
      await wait(3000);
      assert.equal(app.done().length, 0, 'a cut is not the end');
      app.site.down = false;
      await app.until(() => task.state === 'running' && task.parts.length === 1 && task.liveLastSize > 0, 'the recording going on');
      await wait(3000);
      app.site.end('a');
      await app.until(() => app.done().length === 1, 'the end');
      checkFiles(app, 1);
      assert.match(app.done()[0].destination, /_full-\d+\.mp4$/);
      assert.ok(seconds(app.done()[0].destination) > 8, `both parts are there: ${seconds(app.done()[0].destination)} s`);
      assert.equal(app.events.filter(([name]) => name === 'download-added').length, 1);
    } finally { await app.close(); }
  });

  it('back from sleep: a connection that stays open but gives nothing is replaced', async () => {
    const app = await App.open('sleep', ['a']);
    try {
      app.site.start('a', 'one');
      const task = await app.records('a');
      await wait(2000);
      app.site.frozen = true;
      await app.until(() => task.state === 'retrying', 'the dead connection seen');
      app.site.frozen = false;
      await app.until(() => task.state === 'running' && task.liveLastSize > 0, 'the recording going on');
      await wait(2000);
      app.manager.stopLive(task.id);
      await app.until(() => app.done().length === 1, 'the stopped file');
      checkFiles(app, 1);
      assert.ok(seconds(app.done()[0].destination) > 7, `stopped after a cut: both parts are there, ${seconds(app.done()[0].destination)} s`);
    } finally { await app.close(); }
  });

  it('a live that starts again at once under another number: two recordings', async () => {
    const app = await App.open('restart', ['a']);
    try {
      app.site.start('a', 'one');
      await app.records('a', 'one');
      await wait(2000);
      app.site.end('a');
      app.site.start('a', 'two');
      await app.records('a', 'two');
      await wait(2000);
      app.site.end('a');
      await app.until(() => app.done().length === 2, 'both ends');
      checkFiles(app, 2);
      assert.deepEqual(app.done().map(record => path.basename(record.destination).match(/_(one|two)-\d+/)[1]).sort(), ['one', 'two']);
    } finally { await app.close(); }
  });

  it('stopped by hand: that live is left alone, the next one is recorded', async () => {
    const app = await App.open('stop', ['a']);
    try {
      app.site.start('a', 'one');
      const task = await app.records('a');
      await wait(2000);
      app.manager.stopLive(task.id);
      app.manager.stopLive(task.id); // a second click changes nothing
      await app.until(() => app.done().length === 1, 'the stopped file');
      const stopped = app.done()[0].destination;
      const sum = print(stopped);
      await wait(3000);
      assert.equal(app.taskStore.all().length, 1, 'the same live is not recorded again');
      app.site.end('a');
      await wait(1000);
      app.site.start('a', 'two');
      await app.records('a', 'two');
      await wait(2000);
      app.site.end('a');
      await app.until(() => app.done().length === 2, 'the next live');
      assert.equal(print(stopped), sum);
      checkFiles(app, 2);
    } finally { await app.close(); }
  });

  it('a recording that fails does not end the watch', async () => {
    const app = await App.open('failure', ['a']);
    try {
      app.site.refused.add('a');
      app.site.start('a', 'one');
      await app.until(() => app.taskStore.all().some(record => record.status === 'error'), 'the failure', 60000);
      await wait(1500);
      assert.equal(app.taskStore.all().length, 1, 'not tried again at every check');
      app.site.refused.clear();
      app.site.end('a');
      await wait(700);
      app.site.start('a', 'two');
      await app.records('a', 'two');
      await wait(2000);
      app.site.end('a');
      await app.until(() => app.done().length === 1, 'the next live');
    } finally { await app.close(); }
  });

  it('the app closes during a live: what it had is finished at the next start, and the watch goes on', async () => {
    const app = await App.open('reopen', ['a']);
    try {
      app.site.start('a', 'one');
      await app.records('a');
      await wait(3000);
      app.quit();
      await wait(1500);
      app.launch();
      await app.until(() => app.done().length === 1, 'the interrupted file');
      await app.records('a');
      await wait(2000);
      app.site.end('a');
      await app.until(() => app.done().length === 2, 'the rest of the live');
      checkFiles(app, 2);
      assert.equal(app.manager.tasks.size, 0);
    } finally { await app.close(); }
  });

  it('the app is killed during a live: the recorder left running is ended, its file finished, and the watch goes on', async () => {
    const app = await App.open('killed', ['a']);
    const running = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
    let left = [];
    try {
      app.site.start('a', 'one');
      const task = await app.records('a');
      await wait(3000);
      left = app.crash();
      assert.equal(left.length, 1);
      assert.equal(app.taskStore.get(task.id).recorderPid, left[0], 'the recorder is known to the saved list');
      // Still there and still writing once the app is gone.
      const part = () => fs.readdirSync(app.out).filter(name => /\.part$/.test(name)).map(name => fs.statSync(path.join(app.out, name)).size).join();
      const before = part();
      await wait(2500);
      assert.ok(running(left[0]), 'the recorder outlives the app');
      assert.notEqual(part(), before, 'and goes on writing');

      app.launch();
      await app.until(() => app.done().length === 1, 'the file cut by the forced close');
      assert.ok(!running(left[0]), 'the recorder left behind has ended');
      assert.equal(app.taskStore.get(task.id).recorderPid, undefined);
      assert.ok(app.logs.some(line => /still running after a forced close/.test(line)), app.logs.slice(-10).join('\n'));
      assert.ok(!app.logs.some(line => /continue d'être écrit/.test(line)), 'never given up as still being written');
      await app.records('a');
      await wait(2000);
      app.site.end('a');
      await app.until(() => app.done().length === 2, 'the rest of the live');
      checkFiles(app, 2);
      assert.equal(app.manager.tasks.size, 0);
      // The size shown is the finished file's, not the last one read before the forced close.
      for (const record of app.done()) assert.equal(record.size, app.manager._formatFileSize(fs.statSync(record.destination).size), record.destination);
    } finally {
      await app.close();
      for (const pid of left) if (running(pid)) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ended */ } }
    }
  });

  it('a recording given up as "still being written" by an earlier start is finished at the next one', async () => {
    const app = await App.open('stuck', ['a']);
    try {
      app.site.start('a', 'one');
      const task = await app.records('a');
      await wait(3000);
      app.quit();
      await wait(1500);
      // What the version before left: the row failed, its partial file kept for ever.
      const stored = JSON.parse(fs.readFileSync(path.join(app.dir, 'tasks.json'), 'utf8'));
      const list = Array.isArray(stored) ? stored : stored.tasks;
      const record = list.find(one => one.id === task.id);
      Object.assign(record, { status: 'error', errorMsg: 'LIVE_STILL_RECORDING', finishedAt: Date.now() });
      fs.writeFileSync(path.join(app.dir, 'tasks.json'), JSON.stringify(stored));
      app.site.end('a');
      app.launch();
      await app.until(() => app.done().length === 1, 'the file left by the earlier start');
      checkFiles(app, 1);
      assert.equal(app.taskStore.get(task.id).errorMsg, undefined);
    } finally { await app.close(); }
  });
});
