'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Manager = require('../electron/yt-dlp-manager');

const proto = (Manager.YtDlpManager || Manager).prototype;

function parse(line) {
  const sent = [];
  const fake = { language: 'en', tasks: new Map(), destinations: new Map(), sendToWindow: (_c, p) => sent.push(p), sendLog() {}, _markStreamStarted() {} };
  proto._publishYtDlpProgress.call(fake, 'id', line);
  return sent[0];
}

test('progress lines from yt-dlp, plain and fragmented', () => {
  assert.deepEqual(parse('[download]   1.1% of  614.43KiB at    5.76MiB/s ETA 00:00'),
    { id: 'id', percent: 1.1, speed: '5.76MiB/s', eta: '00:00', size: '614.43KiB' });
  assert.deepEqual(parse('[download]  12.3% of ~   1.21GiB at   10.02MiB/s ETA 02:10 (frag 245/1990)'),
    { id: 'id', percent: 12.3, speed: '10.02MiB/s', eta: '02:10', size: '1.21GiB' });
});

test('--print keeps --progress, or yt-dlp goes quiet and tasks stay at 0%', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'electron', 'yt-dlp-manager.js'), 'utf8');
  assert.match(source, /'--print', 'after_move:filepath',[\s\S]{0,200}'--progress'/);
});

test('YouTube keeps yt-dlp\'s own player clients (forcing android leaves only images)', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'electron', 'yt-dlp-manager.js'), 'utf8');
  assert.doesNotMatch(source, /'--extractor-args',\s*'youtube:player_client=/);
});
