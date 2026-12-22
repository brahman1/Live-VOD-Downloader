'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TaskStore } = require('../electron/task-store');

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-'));
  return path.join(dir, 'tasks.json');
}

test('records written to disk are read back', () => {
  const file = tempFile();
  const store = new TaskStore(file);
  store.create({ id: 'a', url: 'https://example.com/a', title: 'A', options: { format: 'master' } });
  store.update('a', { status: 'completed', progress: 100, destination: 'C:/x/a.mp4' });
  store.flush();

  const reloaded = new TaskStore(file);
  const [record] = reloaded.load();
  assert.equal(record.id, 'a');
  assert.equal(record.title, 'A');
  assert.equal(record.status, 'completed');
  assert.equal(record.destination, 'C:/x/a.mp4');
  assert.ok(!fs.existsSync(`${file}.tmp`), 'temp file is renamed away');
});

test('downloads running when the app stopped come back paused', () => {
  const file = tempFile();
  const store = new TaskStore(file);
  store.create({ id: 'run', url: 'u1', options: {} });
  store.update('run', { status: 'downloading', progress: 42 });
  store.create({ id: 'wait', url: 'u2', options: {} });
  store.create({ id: 'done', url: 'u3', options: {} });
  store.update('done', { status: 'completed' });
  store.flush();

  const byId = Object.fromEntries(new TaskStore(file).load().map(r => [r.id, r]));
  assert.equal(byId.run.status, 'paused');
  assert.equal(byId.run.interrupted, true);
  assert.equal(byId.run.progress, 42);
  assert.equal(byId.wait.status, 'paused');
  assert.equal(byId.done.status, 'completed');
  assert.equal(byId.done.interrupted, undefined);
});

test('a corrupted file starts empty instead of crashing', () => {
  const file = tempFile();
  fs.writeFileSync(file, '{ not json');
  const store = new TaskStore(file);
  assert.deepEqual(store.load(), []);
});

test('browser cookies are never written to disk', () => {
  const file = tempFile();
  const store = new TaskStore(file);
  store.create({
    id: 'x',
    url: 'u',
    options: { customCookies: 'sid=secret', cookies: 'sid=secret', rawHeaders: { Cookie: 'sid=secret', Referer: 'https://r' } },
  });
  store.flush();
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes('secret'));
  assert.ok(text.includes('https://r'));
});

test('updates to removed tasks are ignored and clearHistory keeps active ones', () => {
  const store = new TaskStore(tempFile());
  store.create({ id: 'a', url: 'u', options: {} });
  store.create({ id: 'b', url: 'u', options: {} });
  store.update('b', { status: 'error', errorMsg: 'CANCELED' });
  store.remove('a');
  assert.equal(store.update('a', { status: 'completed' }), null);
  store.clearHistory();
  assert.deepEqual(store.all(), []);
  store.create({ id: 'c', url: 'u', options: {} });
  store.clearHistory();
  assert.equal(store.all().length, 1);
  store.flush();
});

test('a finished download is kept on disk without its signature', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-sign-'));
  const file = path.join(dir, 'tasks.json');
  const store = new TaskStore(file);
  store.create({ id: 'done', url: 'https://cdn.example/a.zip?X-Amz-Signature=s1&v=2', status: 'completed', options: { rawUrl: 'https://cdn.example/m.m3u8?token=t1', fallbackUrl: 'https://mirror.example/a.zip?sig=f1' } });
  store.create({ id: 'paused', url: 'https://cdn.example/b.zip?X-Amz-Signature=s2', status: 'paused' });
  store.flush();
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes('s1') && !text.includes('t1'), 'the finished one has no signature');
  assert.ok(!text.includes('fallbackUrl') && !text.includes('f1'), 'nor the address its browser ended on');
  assert.ok(text.includes('v=2'));
  assert.ok(text.includes('s2'), 'an unfinished one keeps what it needs to resume');
  assert.equal(store.get('done').url, 'https://cdn.example/a.zip?X-Amz-Signature=s1&v=2', 'unchanged in memory');
  fs.rmSync(dir, { recursive: true, force: true });
});
