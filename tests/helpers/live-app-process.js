'use strict';

// The app without its window, in a process of its own: live-kill.test.js ends it by force, the
// way the system does, and starts it again on the same folder.
//   node live-app-process.js <folder> <address of the live site>
// Watches the channel "a" and records its lives into <folder>/out. A line on its input quits it.
const fs = require('fs');
const http = require('http');
const path = require('path');
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;
const Manager = require('../../electron/yt-dlp-manager');
const { LIVE_TIMES } = require('../../electron/manager-live');
const { DownloadQueue } = require('../../electron/download-queue');
const { LiveRecorder } = require('../../electron/live-recorder');
const { TaskStore } = require('../../electron/task-store');
const { normalizeSettings } = require('../../electron/settings');
const { setupDvr } = require('../../electron/dvr');

const [dir, base] = process.argv.slice(2);
const out = path.join(dir, 'out');
const ytDlp = path.join(__dirname, '..', '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
Object.assign(LIVE_TIMES, { stalled: 5000, startStalled: 20000, firstWait: 500, longestWait: 1000, afterEnd: 500, confirm: 400, steady: 3000, giveUp: 25000 });
fs.mkdirSync(out, { recursive: true });

const address = `${base}/c/a`;
const data = { watchlist: [{ id: 'a', url: address, name: 'a' }] };
const store = { get: (key, fallback) => (key in data ? structuredClone(data[key]) : fallback), set: (key, value) => { data[key] = structuredClone(value); } };
const log = (line) => fs.appendFileSync(path.join(dir, 'log.txt'), `${line}\n`);
/** What the site says of the channel: it sends to the live's own address while one is on. */
const ask = () => new Promise((resolve) => {
  const request = http.request(address, { method: 'HEAD' }, (answer) => {
    answer.resume();
    const liveId = /\/l\/(.+)\.m3u8$/.exec(answer.headers.location || '');
    resolve(liveId ? { state: 'live', liveId: liveId[1] } : { state: 'offline' });
  });
  request.on('error', () => resolve({ state: 'unknown', code: 'NETWORK' }));
  request.end();
});

const taskStore = new TaskStore(path.join(dir, 'tasks.json'), { debounceMs: 20 });
taskStore.load();
const manager = Object.create(Manager.prototype);
const getSettings = () => normalizeSettings({ maxConcurrent: 10 });
Object.assign(manager, {
  language: 'en', tasks: new Map(), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(1),
  held: false, shuttingDown: false, completedSinceIdle: 0, aria2: null, taskStore, tempDir: null,
  getLicenseStatus: () => 'PRO', getSettings, getWindow: () => null,
  getFfmpegBin: () => ffmpeg, getFfmpegDir: () => ffmpeg, getFfprobeBin: () => ffprobe, getYtDlpPath: () => ytDlp,
  sendLog: (id, message) => log(`${id} ${message}`), _checkLive: ask,
});
manager.applyPlan();
const recorder = new LiveRecorder({ getManager: () => manager, startDownload: (id, url, options) => manager.download(id, url, options), send() {}, store });
manager.onLiveEnded = (task, status, error) => recorder.ended(task, status, error);
manager.restore();
manager.recoverLives();
const checkChannel = async (url) => {
  const id = recorder.active(url);
  if (id) return { state: 'recording', id };
  const answer = await ask();
  if (answer.state === 'offline') recorder.offline(url);
  return answer;
};
const dvr = setupDvr({ ipcMain: { handle() {} }, store, getManager: () => manager, getSettings, getDefaultFolder: () => out, checkChannel, recorder, send() {} });
dvr.stop();
const timer = setInterval(() => dvr.check(), 300);

process.stdin.once('data', () => {
  clearInterval(timer);
  manager.shutdown();
  process.exit(0);
});
