'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const os = require('os');
const { sameDownload } = require('../electron/same-download');

const dir = path.join(os.tmpdir(), 'aval-same');
const video = (extra = {}) => ({ url: 'https://example.com/watch?v=1', options: { format: 'optimized', resolution: '1080', outputFolder: dir, ...extra } });

test('the same link with the same choices is one download; another quality, folder or kind is not', () => {
  assert.equal(sameDownload(video(), video()), true);
  assert.equal(sameDownload(video(), { ...video(), url: ' https://example.com/watch?v=1 ' }), true);
  // The folder a running task keeps is its base folder (before the per-category sub-folder).
  assert.equal(sameDownload(video(), video({ outputFolder: path.join(dir, 'Video'), baseFolder: dir })), true);
  assert.equal(sameDownload(video({ outputFolder: undefined }), video({ outputFolder: undefined }), dir), true);

  assert.equal(sameDownload(video(), video({ format: 'audio' })), false, 'the sound alone is another download');
  assert.equal(sameDownload(video(), video({ resolution: '720' })), false);
  assert.equal(sameDownload(video(), video({ outputProfile: 'twitch' })), false);
  assert.equal(sameDownload(video(), video({ isLive: true })), false);
  assert.equal(sameDownload(video(), video({ outputFolder: path.join(dir, 'elsewhere') })), false);
  assert.equal(sameDownload(video(), { ...video(), url: 'https://example.com/watch?v=2' }), false);
  assert.equal(sameDownload(video(), null), false);
});

test('a plain file is never refused (aria2 renames the copy); a torrent asked twice is', () => {
  const file = { url: 'https://example.com/setup.exe', options: { engine: 'aria2', outputFolder: dir } };
  assert.equal(sameDownload(file, file), false);
  const magnet = { url: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=x', options: { engine: 'aria2', outputFolder: dir } };
  assert.equal(sameDownload(magnet, magnet), true);
  const torrent = { url: 'https://example.com/a.torrent', options: { engine: 'aria2', outputFolder: dir } };
  assert.equal(sameDownload(torrent, torrent), true);
  assert.equal(sameDownload(torrent, magnet), false);
});
