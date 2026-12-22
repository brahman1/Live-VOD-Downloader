'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ownLivePart, ownFilesState } = require('../electron/live-part');

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-live-part-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const write = (dir, name, size, mtimeMs) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.alloc(size));
  fs.utimesSync(file, mtimeMs / 1000, mtimeMs / 1000);
  return file;
};

test('a live follows its own partial file, not the newest of a shared folder', (t) => {
  const dir = folder(t);
  const now = Date.now();
  const mine = write(dir, 'LofiGirl_1_480p.mp4.part', 1000, now - 4000);
  // Written after it, and larger: another live, a video in fragments, a file from aria2.
  write(dir, 'Buddha_2_1080p.mp4.part', 9000, now - 1000);
  write(dir, 'Buddha_3_1080p.mp4.part-Frag96.part', 5000, now - 500);
  write(dir, 'Buddha_3_1080p.mp4.ytdl', 70, now - 400);
  write(dir, 'archive.zip.aria2', 50, now - 300);

  assert.equal(ownLivePart(dir, ['LofiGirl_1_480p.mp4'], now - 10000).fullPath, mine);
  assert.equal(ownLivePart(dir, ['LofiGirl_1_480p.mp4'], now - 10000).stat.size, 1000);
  // Picture and sound written separately: both are this live's, the fragments are not.
  const video = write(dir, 'Lofi_7_1080p.f299.mp4.part', 3000, now - 200);
  write(dir, 'Lofi_7_1080p.f140.m4a.part', 300, now - 250);
  write(dir, 'Lofi_7_1080p.f299.mp4.part-Frag12.part', 800, now - 100);
  assert.equal(ownLivePart(dir, ['Lofi_7_1080p.mp4'], now - 10000).fullPath, video);
  // Nothing announced yet: no file is this live's, rather than someone else's.
  assert.equal(ownLivePart(dir, [], now - 10000), null);
  assert.equal(ownLivePart(dir, undefined, now - 10000), null);
  assert.equal(ownLivePart(dir, ['Other_9.mp4'], now - 10000), null);
});

test('after a drop the newest of the live\'s own files is the one being written', (t) => {
  const dir = folder(t);
  const now = Date.now();
  write(dir, 'chan_100.flv.part', 4000, now - 60000);
  const second = write(dir, 'chan_160.flv.part', 100, now - 1000);
  assert.equal(ownLivePart(dir, ['chan_100.flv', 'chan_160.flv'], now - 120000).fullPath, second);
  // A file last written before this recording started is an old one.
  assert.equal(ownLivePart(dir, ['chan_100.flv'], now - 30000), null);
});

test('a line cannot point the live at a file outside its folder', (t) => {
  const dir = folder(t);
  const outside = folder(t);
  const now = Date.now();
  write(outside, 'secret.mp4.part', 10, now);
  const inside = write(dir, 'secret.mp4.part', 20, now);
  for (const named of [path.join(outside, 'secret.mp4'), `..\\${path.basename(outside)}\\secret.mp4`, `../${path.basename(outside)}/secret.mp4`]) {
    assert.equal(ownLivePart(dir, [named], now - 5000).fullPath, inside, named);
  }
});

test('the state of a download\'s own files changes when one of them is written, not when a neighbour is', (t) => {
  const dir = folder(t);
  const now = Date.now();
  write(dir, 'chan_1_1080p.mp4.part', 100, now - 5000);
  write(dir, 'other_2_480p.mp4.part', 100, now - 5000);
  const before = ownFilesState(dir, ['chan_1_1080p.mp4']);
  write(dir, 'other_2_480p.mp4.part', 900, now);
  assert.equal(ownFilesState(dir, ['chan_1_1080p.mp4']), before, 'a neighbour does not count');
  write(dir, 'chan_1_1080p.temp.mp4', 50, now);
  assert.notEqual(ownFilesState(dir, ['chan_1_1080p.mp4']), before, 'yt-dlp closing the file counts');
  assert.equal(ownFilesState(dir, []), '');
  assert.equal(ownFilesState(path.join(dir, 'missing'), ['chan_1_1080p.mp4']), '');
});
