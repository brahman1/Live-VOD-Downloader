'use strict';

// The app ended by force during a live (a crash, the task manager, a power cut), for real: a
// process of its own, killed by the system, then started again on the same folder. What it had
// started (yt-dlp, FFmpeg) is not ended with it; the next start must end them, finish the file
// and go on recording. With the real yt-dlp and FFmpeg, on a small live site of this computer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const ffprobe = require('ffprobe-static').path;
const { LiveSite } = require('./helpers/live-site');
const { listProcesses } = require('../electron/left-recorders');

const ytDlp = path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const skip = fs.existsSync(ytDlp) ? false : 'yt-dlp is not in bin/';
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const seconds = (file) => Number(spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true }).stdout);

test('the app is ended by force during a live, then started again', { skip, timeout: 170000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-kill-'));
  const dir = path.join(root, 'app');
  const out = path.join(dir, 'out');
  fs.mkdirSync(path.join(root, 'pieces'));
  fs.mkdirSync(dir);
  LiveSite.makePieces(path.join(root, 'pieces'));
  const site = await LiveSite.open(path.join(root, 'pieces'));
  const apps = [];
  const open = () => {
    const app = spawn(process.execPath, [path.join(__dirname, 'helpers', 'live-app-process.js'), dir, site.base], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true });
    apps.push(app);
    return app;
  };
  /** The recorders of this test still running: their command line names its folder. */
  const recorders = async () => (await listProcesses()).filter(one => one.command.includes(path.basename(root)) && /yt-dlp|ffmpeg/i.test(one.command) && !/live-app-process/.test(one.command));
  const tasks = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8')); } catch (_) { return []; } };
  const logs = () => { try { return fs.readFileSync(path.join(dir, 'log.txt'), 'utf8'); } catch (_) { return ''; } };
  const partSize = () => fs.readdirSync(out).filter(name => /\.part$/.test(name)).reduce((sum, name) => sum + fs.statSync(path.join(out, name)).size, 0);
  const until = async (check, what, ms = 60000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (await check()) return;
    assert.fail(`${what} not reached. Tasks: ${JSON.stringify(tasks().map(({ id, status, errorMsg, recorderPid }) => ({ id, status, errorMsg, recorderPid })))}\n${logs().split('\n').filter(line => !/Process:/.test(line)).slice(-25).join('\n')}`);
  };
  t.after(async () => {
    for (const app of apps) if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL');
    site.close();
    for (const one of await recorders()) { try { process.kill(one.pid, 'SIGKILL'); } catch (_) { /* ended */ } }
    await wait(500);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  site.start('a', 'one');
  const first = open();
  await until(() => tasks().some(task => task.status === 'downloading' && task.recorderPid) && fs.existsSync(out) && partSize() > 0, 'the recording');
  await wait(3000);
  const cut = tasks()[0];

  // Ended the way the system does it: at once, and only that process.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(first.pid), '/F'], { windowsHide: true });
  else first.kill('SIGKILL');
  await until(() => first.exitCode !== null || first.signalCode !== null, 'the end of the app');
  await wait(3000);
  const left = await recorders();
  t.diagnostic(`left running after the forced close: ${left.map(one => `${one.pid} ${path.basename(one.command.split(/["\s]/).find(Boolean) || '')}`).join(', ') || 'nothing'}`);
  const before = partSize();
  await wait(2500);
  t.diagnostic(`the partial file ${partSize() > before ? 'is still growing' : 'no longer grows'}`);

  const second = open();
  await until(() => tasks().some(task => task.id === cut.id && task.status === 'completed'), 'the file cut by the forced close');
  const done = tasks().find(task => task.id === cut.id);
  assert.ok(seconds(done.destination) > 1, `${done.destination} is a video`);
  const leftPids = new Set(left.map(one => one.pid));
  assert.deepEqual((await recorders()).filter(one => leftPids.has(one.pid)), [], 'what the forced close had left running has ended');
  assert.doesNotMatch(logs(), /continue d.être écrit/, 'never given up as still being written');
  if (left.length) assert.match(logs(), /still running after a forced close/);

  // The live is still on: it is recorded again, once.
  await until(() => tasks().some(task => task.id !== cut.id && task.status === 'downloading' && task.recorderPid), 'the recording of the rest');
  // On a busy computer the recorder takes a while to start: wait for it, then count.
  const writing = async () => (await recorders()).filter(one => /ffmpeg/i.test(one.command) && /\.part/.test(one.command)).length;
  let seen = 0;
  for (let i = 0; i < 40 && !seen; i++) { await wait(500); seen = await writing(); }
  await wait(2500);
  assert.equal(await writing(), 1, 'one recorder for one live');
  site.end('a');
  await until(() => tasks().length === 2 && tasks().every(task => task.status === 'completed'), 'the rest of the live');
  for (const task of tasks()) assert.ok(seconds(task.destination) > 1, `${task.destination} is a video`);
  assert.deepEqual(fs.readdirSync(out).filter(name => !/\.mp4$/.test(name)), []);

  second.stdin.write('quit\n');
  await until(() => second.exitCode !== null, 'the normal end of the app');
  assert.deepEqual(await recorders(), [], 'nothing is left running');
});
