'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DownloadQueue } = require('../electron/download-queue');

function drain(queue) {
  const started = [];
  let id;
  while ((id = queue.startNext()) !== null) started.push(id);
  return started;
}

test('never starts more downloads than the concurrency limit', () => {
  const queue = new DownloadQueue(2);
  ['a', 'b', 'c'].forEach(id => queue.enqueue(id));
  assert.deepEqual(drain(queue), ['a', 'b']);
  assert.equal(queue.activeCount, 2);
  assert.ok(queue.isWaiting('c'));
});

test('releasing a slot (pause) lets the next waiting download start', () => {
  const queue = new DownloadQueue(2);
  ['a', 'b', 'c'].forEach(id => queue.enqueue(id));
  drain(queue);
  assert.equal(queue.release('a'), true);
  assert.deepEqual(drain(queue), ['c']);
  assert.equal(queue.release('a'), false, 'a slot is released only once');
});

test('a resumed download goes back to the end of the queue', () => {
  const queue = new DownloadQueue(1);
  ['a', 'b'].forEach(id => queue.enqueue(id));
  drain(queue);
  queue.release('a');
  queue.enqueue('a');
  assert.deepEqual(drain(queue), ['b']);
  queue.release('b');
  assert.deepEqual(drain(queue), ['a']);
});

test('enqueue ignores ids that are already waiting or active', () => {
  const queue = new DownloadQueue(1);
  assert.equal(queue.enqueue('a'), true);
  assert.equal(queue.enqueue('a'), false);
  drain(queue);
  assert.equal(queue.enqueue('a'), false);
});

test('raising the limit starts more; lowering it only delays new starts', () => {
  const queue = new DownloadQueue(1);
  ['a', 'b', 'c', 'd'].forEach(id => queue.enqueue(id));
  assert.deepEqual(drain(queue), ['a']);
  queue.setMaxConcurrent(3);
  assert.deepEqual(drain(queue), ['b', 'c']);
  queue.setMaxConcurrent(1);
  assert.equal(queue.activeCount, 3, 'running downloads are not stopped');
  queue.release('a');
  queue.release('b');
  assert.deepEqual(drain(queue), [], 'still above the new limit');
  queue.release('c');
  assert.deepEqual(drain(queue), ['d']);
});

test('limit is clamped between 1 and 10 and ignores junk', () => {
  const queue = new DownloadQueue(3);
  assert.equal(queue.setMaxConcurrent(0), 1);
  assert.equal(queue.setMaxConcurrent(99), 10);
  assert.equal(queue.setMaxConcurrent('abc'), 10);
});

test('cancelling a waiting download removes it without touching slots', () => {
  const queue = new DownloadQueue(1);
  ['a', 'b'].forEach(id => queue.enqueue(id));
  drain(queue);
  assert.equal(queue.remove('b'), false);
  assert.equal(queue.activeCount, 1);
  queue.release('a');
  assert.deepEqual(drain(queue), []);
});

test('waiting downloads can be reordered; active ones cannot', () => {
  const queue = new DownloadQueue(1);
  ['a', 'b', 'c', 'd'].forEach(id => queue.enqueue(id));
  drain(queue); // a active
  assert.equal(queue.move('a', 'up'), false);
  assert.equal(queue.move('d', 'top'), true);
  assert.deepEqual(queue.waitingIds, ['d', 'b', 'c']);
  assert.equal(queue.move('d', 'up'), false, 'already first');
  assert.equal(queue.move('b', 'down'), true);
  assert.deepEqual(queue.waitingIds, ['d', 'c', 'b']);
  queue.release('a');
  assert.deepEqual(drain(queue), ['d']);
});
