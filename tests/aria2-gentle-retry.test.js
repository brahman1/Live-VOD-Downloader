'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Aria2Tasks = require('../electron/manager-aria2');

const TOO_MANY = { status: 'error', errorCode: '22', errorMessage: 'The response status is not successful. status=429', totalLength: '100', completedLength: '40' };

/** The manager around one file download; `answers` are what aria2 reports for each try. */
function fakeManager(answers, options = {}) {
  const added = [];
  const agents = [];
  const finished = [];
  const logs = [];
  const task = { id: 't1', url: 'https://files.example/big.dat', options: { fileName: 'big.dat', outputFolder: 'C:/dl', ...options }, finished: false };
  const manager = {
    tasks: new Map([['t1', task]]),
    gidToTask: new Map(),
    destinations: new Map(),
    getSettings: () => ({}),
    sendLog: (id, message) => logs.push(message),
    sendToWindow() {},
    _finishTask: (id, status, error) => { task.finished = true; finished.push([status, error]); },
    aria2: {
      start: async () => {},
      has: () => false,
      add: async (url, given) => { added.push(given.connections); agents.push(given.headers.some(header => header.startsWith('User-Agent: Mozilla')) ? 'browser' : 'aria2'); return `g${added.length}`; },
    },
  };
  for (const name of ['_executeAria2', '_onAria2Status', '_retryGently']) manager[name] = Aria2Tasks.prototype[name];
  /** One try: aria2 takes the file, then reports the next answer. */
  const run = async () => {
    await manager._executeAria2(task);
    manager._onAria2Status({ gid: `g${added.length}`, ...answers[added.length - 1] });
  };
  return { manager, task, added, agents, finished, logs, run };
}

test('the tries get gentler and never use more connections than the download had', () => {
  assert.deepEqual(Aria2Tasks.gentlerTry(0, 16), { connections: 4, waitMs: 5000, ownAgent: true });
  assert.deepEqual(Aria2Tasks.gentlerTry(1, 4), { connections: 1, waitMs: 15000, ownAgent: false });
  assert.equal(Aria2Tasks.gentlerTry(0, 2).connections, 2, 'a site rule of 2 connections stays at 2');
  assert.equal(Aria2Tasks.gentlerTry(3, 1), null, 'no endless tries');
});

test('"too many requests": the file is asked again later over fewer connections, then finishes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = { status: 'complete', totalLength: '100', completedLength: '100', files: [] };
  const { manager, task, added, agents, finished, logs, run } = fakeManager([TOO_MANY, TOO_MANY, done]);
  await run();
  assert.deepEqual(finished, [], 'not failed: a new try is planned');
  assert.deepEqual(added, [16]);
  assert.match(logs.join('\n'), /status=429/);

  t.mock.timers.tick(4999);
  assert.deepEqual(added, [16], 'not before the wait is over');
  t.mock.timers.tick(1);
  await new Promise(setImmediate);
  assert.deepEqual(added, [16, 4]);
  manager._onAria2Status({ gid: 'g2', ...TOO_MANY });
  t.mock.timers.tick(15000);
  await new Promise(setImmediate);
  assert.deepEqual(added, [16, 4, 1]);
  manager._onAria2Status({ gid: 'g3', ...done });
  assert.deepEqual(finished, [['completed', undefined]]);
  assert.equal(task.retryTimer, null);
  assert.deepEqual(agents, ['browser', 'browser', 'browser'], 'asking too much has nothing to do with the name given');
});

test('a server that keeps refusing: the download fails after the last try, with aria2\'s reason', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, added, finished, run } = fakeManager([TOO_MANY, TOO_MANY, TOO_MANY, TOO_MANY]);
  await run();
  for (const wait of [5000, 15000, 30000]) {
    t.mock.timers.tick(wait);
    await new Promise(setImmediate);
    manager._onAria2Status({ gid: `g${added.length}`, ...TOO_MANY });
  }
  assert.deepEqual(added, [16, 4, 1, 1]);
  assert.deepEqual(finished, [['failed', 'ARIA2|22|The response status is not successful. status=429']]);
});

test('a cut connection or a busy server is tried again too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [errorCode, errorMessage] of [['1', 'Got EOF from the server.'], ['1', 'Failed to receive data, cause: protocol error'], ['1', 'Network problem has occurred. cause:A connection attempt failed'], ['2', 'Timeout.'], ['6', 'Network problem has occurred.'], ['22', 'The response status is not successful. status=503']]) {
    const { finished, task, run } = fakeManager([{ status: 'error', errorCode, errorMessage }]);
    await run();
    assert.deepEqual(finished, [], errorMessage);
    assert.equal(task.gentleConnections, 4, errorMessage);
  }
});

test('a server that cuts a "browser": the tries alternate with aria2\'s own name', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cut = { status: 'error', errorCode: '1', errorMessage: 'Got EOF from the server.' };
  const done = { status: 'complete', totalLength: '100', completedLength: '100', files: [] };
  const { manager, added, agents, finished, run } = fakeManager([cut, cut, cut, done]);
  await run();
  for (const wait of [5000, 15000, 30000]) {
    t.mock.timers.tick(wait);
    await new Promise(setImmediate);
    manager._onAria2Status({ gid: `g${added.length}`, ...[cut, cut, cut, done][added.length - 1] });
  }
  assert.deepEqual(agents, ['browser', 'aria2', 'browser', 'aria2']);
  assert.deepEqual(added, [16, 4, 1, 1]);
  assert.deepEqual(finished, [['completed', undefined]]);
});

test('another error, or a cancelled download, is not tried again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [errorCode, errorMessage] of [['3', 'Resource not found'], ['22', 'The response status is not successful. status=403'], ['1', 'Unknown error'], ['9', 'Not enough disk space'], ['32', 'Checksum error']]) {
    const first = fakeManager([{ status: 'error', errorCode, errorMessage }]);
    await first.run();
    assert.deepEqual(first.finished, [['failed', `ARIA2|${errorCode}|${errorMessage}`]]);
  }

  const second = fakeManager([TOO_MANY]);
  await second.manager._executeAria2(second.task);
  second.task.isCancelled = true;
  second.manager._onAria2Status({ gid: 'g1', ...TOO_MANY });
  assert.equal(second.finished.length, 1);
  assert.equal(second.task.retryTimer, undefined);
});

test('paused when the refusal comes: nothing restarts by itself, resuming asks gently', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, task, added, finished } = fakeManager([TOO_MANY]);
  await manager._executeAria2(task);
  task.isPaused = true;
  manager._onAria2Status({ gid: 'g1', ...TOO_MANY });
  t.mock.timers.tick(60000);
  await new Promise(setImmediate);
  assert.deepEqual(added, [16], 'still paused');
  assert.deepEqual(finished, []);
  task.isPaused = false;
  await manager._executeAria2(task);
  assert.deepEqual(added, [16, 4]);
});
