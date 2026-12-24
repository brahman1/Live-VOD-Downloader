'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');

const { createLimiter, queuedLiveCheck, LIVE_CHECK_PARALLEL } = require('../electron/live-check');

test('the limiter never runs more jobs at once than allowed, and runs them all', async () => {
  const limit = createLimiter(3);
  let active = 0;
  let peak = 0;
  const jobs = Array.from({ length: 20 }, (_, index) => limit(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active -= 1;
    if (index === 5) throw new Error('one check fails');
    return index;
  }));
  const results = await Promise.allSettled(jobs);
  assert.equal(peak, 3);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 19);
  assert.equal(results[5].status, 'rejected');
});

test('a hundred channel checks start yt-dlp a few at a time', async () => {
  let running = 0;
  let peak = 0;
  let started = 0;
  const spawnFn = () => {
    started += 1;
    running += 1;
    peak = Math.max(peak, running);
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.kill = () => {};
    setTimeout(() => {
      proc.stdout.emit('data', Buffer.from('False|not_live|x\n'));
      running -= 1;
      proc.emit('close', 0);
    }, 3);
    return proc;
  };
  const checks = Array.from({ length: 100 }, (_, i) => queuedLiveCheck('yt-dlp', `https://www.twitch.tv/channel${i}`, [], spawnFn));
  const results = await Promise.all(checks);
  assert.equal(started, 100);
  assert.equal(peak, LIVE_CHECK_PARALLEL);
  assert.ok(results.every(({ state }) => state === 'offline'));
});
