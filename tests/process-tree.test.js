'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const { ownGroup, signalTree } = require('../electron/process-tree');

test('Windows keeps its spawn options and its taskkill', () => {
  const options = { windowsHide: true };
  assert.equal(ownGroup(options, 'win32'), options);
  assert.equal(signalTree({ pid: 42, kill() { throw new Error('must not be called'); } }, 'SIGINT', { platform: 'win32' }), false);
});

test('macOS and Linux start the process in a group of its own and signal the group', () => {
  assert.deepEqual(ownGroup({ stdio: 'pipe' }, 'darwin'), { stdio: 'pipe', detached: true });
  const sent = [];
  assert.equal(signalTree({ pid: 42 }, 'SIGINT', { platform: 'darwin', kill: (pid, signal) => sent.push([pid, signal]) }), true);
  assert.deepEqual(sent, [[-42, 'SIGINT']]);
});

test('a process without a group of its own is still stopped', () => {
  const own = [];
  const proc = { pid: 42, kill: (signal) => own.push(signal) };
  assert.equal(signalTree(proc, 'SIGTERM', { platform: 'linux', kill: () => { throw new Error('ESRCH'); } }), true);
  assert.deepEqual(own, ['SIGTERM']);
});

test('stopping a process also stops the child it started', { skip: process.platform === 'win32' }, async () => {
  // A shell that starts a long child, like yt-dlp starting ffmpeg.
  const parent = spawn('/bin/sh', ['-c', 'sleep 30 & echo $!; wait'], ownGroup({ stdio: ['ignore', 'pipe', 'ignore'] }));
  const childPid = Number(await new Promise((resolve) => parent.stdout.once('data', (data) => resolve(String(data).trim()))));
  const exited = new Promise((resolve) => parent.on('exit', resolve));
  assert.equal(signalTree(parent, 'SIGTERM'), true);
  await exited;
  const alive = () => { try { process.kill(childPid, 0); return true; } catch (_) { return false; } };
  for (let i = 0; i < 20 && alive(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(alive(), false, 'the child is gone too');
});

test('a stop that is not obeyed is repeated, then enforced; a recording still being written is left alone', (t) => {
  const { insistOnStop } = require('../electron/process-tree');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const proc = { pid: 42 };

  // Stuck: nothing changes on disk and the programs never end.
  const sent = [];
  insistOnStop(proc, { isClosed: () => false, activity: () => 'same', patienceMs: 1000, signal: (p, s) => sent.push(s) });
  t.mock.timers.tick(999);
  assert.deepEqual(sent, [], 'the first request gets its time');
  for (let i = 0; i < 5; i++) t.mock.timers.tick(1000);
  assert.deepEqual(sent.slice(0, 5), ['SIGINT', 'SIGINT', 'SIGTERM', 'SIGKILL', 'SIGKILL']);

  // yt-dlp is closing a long recording: its files change, nothing is sent; once still, it is.
  const later = [];
  let state = 0; let moving = true; let closed = false;
  insistOnStop(proc, { isClosed: () => closed, activity: () => (moving ? String(state++) : 'still'), patienceMs: 1000, signal: (p, s) => later.push(s) });
  for (let i = 0; i < 30; i++) t.mock.timers.tick(1000);
  assert.deepEqual(later, [], 'left alone for as long as it writes');
  moving = false;
  t.mock.timers.tick(1000); // the first still look only notes the change
  t.mock.timers.tick(1000);
  assert.deepEqual(later, ['SIGINT']);
  // Ended: nothing more is sent.
  closed = true;
  for (let i = 0; i < 5; i++) t.mock.timers.tick(1000);
  assert.deepEqual(later, ['SIGINT']);

  // Called off (the task finished): no signal at all.
  const none = [];
  const off = insistOnStop(proc, { isClosed: () => false, activity: () => 'same', patienceMs: 1000, signal: (p, s) => none.push(s) });
  off();
  for (let i = 0; i < 5; i++) t.mock.timers.tick(1000);
  assert.deepEqual(none, []);
});

test('a real program that ignores SIGINT is ended, with the child it started', { skip: process.platform === 'win32' }, async () => {
  const { spawn } = require('child_process');
  const { insistOnStop } = require('../electron/process-tree');
  // Like yt-dlp with its ffmpeg: a parent and a child, both deaf to SIGINT.
  const proc = spawn('sh', ['-c', 'trap "" INT; (trap "" INT; sleep 30) & wait'], ownGroup({ stdio: 'ignore' }));
  let closed = false;
  const ended = new Promise((resolve) => proc.once('close', (code, signal) => { closed = true; resolve(signal || code); }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  signalTree(proc, 'SIGINT');
  insistOnStop(proc, { isClosed: () => closed, activity: () => 'same', patienceMs: 150 });
  const how = await Promise.race([ended, new Promise((resolve) => setTimeout(() => resolve('still running'), 5000))]);
  assert.match(String(how), /SIGTERM|SIGKILL/);
  // Nothing of the group is left behind.
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.throws(() => process.kill(-proc.pid, 0), /ESRCH/);
});
