'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Manager = require('../electron/yt-dlp-manager');

const proto = (Manager.YtDlpManager || Manager).prototype;

function fakeManager(record) {
  return {
    language: 'en',
    tasks: new Map(),
    destinations: new Map(),
    sendLog() {},
    taskStore: { get: () => record, remove() {} },
    _deleteTaskFiles: proto._deleteTaskFiles,
  };
}

test('removing a finished download from history keeps the file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remove-'));
  try {
    const file = path.join(dir, 'video.mp4');
    fs.writeFileSync(file, 'x');
    proto.remove.call(fakeManager({ status: 'completed', destination: file }), 'a');
    assert.equal(fs.existsSync(file), true);

    proto.remove.call(fakeManager({ status: 'completed', destination: file }), 'a', { deleteFiles: true });
    assert.equal(fs.existsSync(file), false, 'only when explicitly asked');

    const partial = path.join(dir, 'unfinished.mp4');
    fs.writeFileSync(`${partial}.part`, 'x');
    proto.remove.call(fakeManager({ status: 'error', destination: partial }), 'b');
    assert.equal(fs.existsSync(`${partial}.part`), false, 'an unfinished download takes its partial file with it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
