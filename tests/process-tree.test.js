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
