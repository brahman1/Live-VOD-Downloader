'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { markFromInternet, isRisky, zoneIdentifier, quarantineValue, plainAddress } = require('../electron/web-mark');

test('programs and shortcuts are told apart from media', () => {
  for (const name of ['setup.exe', 'Facture.pdf.lnk', 'x.CMD', 'run.command', 'a.desktop', 'p.ps1', 'k.url', 'App.app']) {
    assert.equal(isRisky(name), true, name);
  }
  for (const name of ['video.mp4', 'song.mp3', 'photo.jpg', 'doc.pdf', 'archive.zip', 'noext']) {
    assert.equal(isRisky(name), false, name);
  }
});

test('the mark keeps no token from the address', () => {
  assert.equal(plainAddress('https://u:p@cdn.example/f.exe?sig=SECRET#x'), 'https://cdn.example/f.exe');
  assert.equal(plainAddress('file:///C:/x'), '');
  const text = zoneIdentifier({ url: 'https://cdn.example/f.exe?token=abc', referrer: 'https://site.example/page?id=1' });
  assert.equal(text, '[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=https://site.example/page\r\nHostUrl=https://cdn.example/f.exe\r\n');
  assert.match(quarantineValue(0x65000000 * 1000, 'ID'), /^0081;65000000;Aval;ID$/);
});

test('Windows: every downloaded file gets the internet zone', { skip: process.platform !== 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-mark-'));
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'a.exe'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'b.lnk'), 'y');
  assert.equal(await markFromInternet(dir, { url: 'https://cdn.example/t' }), 2);
  assert.match(fs.readFileSync(path.join(dir, 'sub', 'b.lnk:Zone.Identifier'), 'utf8'), /ZoneId=3/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.exe'), 'utf8'), 'x', 'the file itself is untouched');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('macOS: the quarantine attribute is set', { skip: process.platform !== 'darwin' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-mark-'));
  const file = path.join(dir, 'run.command');
  fs.writeFileSync(file, 'echo hi');
  assert.equal(await markFromInternet(file), 1);
  const value = require('child_process').execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file], { encoding: 'utf8' });
  assert.match(value.trim(), /^0081;[0-9a-f]+;Aval;[0-9A-F-]{36}$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the downloads folder itself is never marked as a whole', async () => {
  const { coversRoot } = require('../electron/web-mark');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-root-'));
  fs.writeFileSync(path.join(dir, 'mine.exe'), 'x');
  assert.equal(coversRoot(dir, [dir]), true);
  assert.equal(coversRoot(path.dirname(dir), [dir]), true, 'nor a folder above it');
  assert.equal(coversRoot(path.join(dir, 'Pack'), [dir]), false);
  assert.equal(await markFromInternet(path.join(dir, '.'), {}, { roots: [dir] }), 0);
  assert.equal(await markFromInternet(dir, {}, { roots: [dir], platform: 'win32' }), 0);
  assert.equal(fs.existsSync(path.join(dir, 'mine.exe:Zone.Identifier')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Windows: a file already marked keeps its mark when opened', { skip: process.platform !== 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-keep-'));
  const file = path.join(dir, 'a.exe');
  fs.writeFileSync(file, 'x');
  await markFromInternet(file, { url: 'https://first.example/a.exe' });
  assert.equal(await markFromInternet(file, { url: 'https://other.example/' }, { keepExisting: true }), 0);
  assert.match(fs.readFileSync(`${file}:Zone.Identifier`, 'utf8'), /first\.example/);
  fs.rmSync(dir, { recursive: true, force: true });
});
