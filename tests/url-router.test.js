'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isDownloadLink, classifyByUrl, probeUrl, sanitizeFileName, torrentInfo } = require('../electron/url-router');

function response({ status = 200, headers = {}, url } = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { ok: status >= 200 && status < 300, status, url, headers: { get: (name) => lower[name.toLowerCase()] ?? null } };
}

test('video sites and streams go to yt-dlp, file links to aria2', () => {
  assert.equal(classifyByUrl('https://www.youtube.com/watch?v=x'), 'media');
  assert.equal(classifyByUrl('https://cdn.example.com/live/index.m3u8'), 'media');
  assert.equal(classifyByUrl('https://example.com/setup.exe?token=1'), 'file');
  assert.equal(classifyByUrl('https://example.com/movie.mp4'), 'file');
  assert.equal(classifyByUrl('ftp://mirror.example.com/pub/x'), 'file');
  assert.equal(classifyByUrl('https://example.com/download?id=3'), 'unknown');
  assert.equal(classifyByUrl('file:///C:/Windows/win.ini'), 'unknown');
});

test('an ambiguous link served as an attachment is a file', async () => {
  const fetchFn = async () => response({
    url: 'https://example.com/download?id=3',
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf`,
      'content-length': '2048',
      'accept-ranges': 'bytes',
    },
  });
  const probe = await probeUrl('https://example.com/download?id=3', { fetchFn });
  assert.equal(probe.kind, 'file');
  assert.equal(probe.fileName, 'résumé.pdf');
  assert.equal(probe.size, 2048);
  assert.equal(probe.resumable, true);
});

test('a web page goes to yt-dlp', async () => {
  const fetchFn = async () => response({ headers: { 'content-type': 'text/html; charset=utf-8' } });
  assert.equal((await probeUrl('https://example.com/watch/123', { fetchFn })).kind, 'media');
});

test('HEAD rejected: falls back to a one-byte ranged GET', async () => {
  const methods = [];
  const fetchFn = async (_url, init) => {
    methods.push(init.method);
    if (init.method === 'HEAD') return response({ status: 405 });
    return response({ status: 206, url: 'https://example.com/big.iso', headers: { 'content-range': 'bytes 0-0/4294967296', 'content-type': 'application/x-iso9660-image' } });
  };
  const probe = await probeUrl('https://example.com/big.iso', { fetchFn });
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(probe.size, 4294967296);
  assert.equal(probe.resumable, true);
});

test('no network probe when not allowed (proxy set) or on network failure', async () => {
  let called = false;
  const fetchFn = async () => { called = true; throw new Error('offline'); };
  assert.equal((await probeUrl('https://example.com/a.zip', { fetchFn, allowNetwork: false })).kind, 'file');
  assert.equal(called, false);
  assert.equal((await probeUrl('https://example.com/page', { fetchFn })).kind, 'media');
});

test('file names cannot escape the download folder', () => {
  assert.equal(sanitizeFileName('../../evil.exe'), '_.._evil.exe');
  assert.ok(!sanitizeFileName('..\\..\\x.bat').includes('\\'));
  assert.equal(sanitizeFileName('CON.txt'), '_CON.txt');
  assert.equal(sanitizeFileName('a:b?.zip'), 'a_b_.zip');
});

test('magnets, .torrent and metalinks go to aria2 as torrents without a network probe', async () => {
  const noNetwork = async () => { throw new Error('must not fetch'); };
  const magnet = await probeUrl('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Debian%2012.iso', { fetchFn: noNetwork });
  assert.equal(magnet.kind, 'torrent');
  assert.equal(magnet.fileName, 'Debian 12.iso');
  assert.equal((await probeUrl('https://mirror.example/debian.torrent', { fetchFn: noNetwork })).kind, 'torrent');
  assert.equal((await probeUrl('https://mirror.example/app.meta4', { fetchFn: noNetwork })).kind, 'torrent');
  assert.equal(torrentInfo('magnet:?dn=no-hash'), null, 'a magnet needs an info hash');
});

test('only real links reach the engines, never a text they would read as an option', () => {
  for (const link of ['https://example.com/a.zip', 'http://example.com', 'ftp://example.com/a', 'magnet:?xt=urn:btih:abc']) {
    assert.equal(isDownloadLink(link), true, link);
  }
  for (const text of ['--exec', '-o', '--config-locations=C:/x', 'example.com', '', ' https://example.com', 'https://example.com/\n--exec', 'javascript:alert(1)', 'file:///C:/Windows/win.ini', null, 42, 'https://e.com/' + 'a'.repeat(20000)]) {
    assert.equal(isDownloadLink(text), false, String(text).slice(0, 40));
  }
  // A local file is accepted only for a torrent the user opened.
  assert.equal(isDownloadLink('file:///C:/Users/me/a.torrent', { fromFile: true }), true);
  assert.equal(isDownloadLink('--exec', { fromFile: true }), false);
});

test('a file name cannot hide its real type', () => {
  assert.equal(sanitizeFileName('Facture\u202Efdp.exe'), 'Facturefdp.exe', 'no right-to-left override');
  assert.equal(sanitizeFileName('a\u200B.exe'), 'a.exe');
  assert.equal(sanitizeFileName('setup.exe. . '), 'setup.exe', 'no trailing dots Windows would drop');
  assert.equal(sanitizeFileName('  .hidden'), 'hidden');
  for (const reserved of ['CON .txt', 'COM\u00b9.mp4', 'conin$', 'LPT9.log']) {
    assert.ok(sanitizeFileName(reserved).startsWith('_'), reserved);
  }
});

test('a stray % in an address does not break its classification', () => {
  assert.doesNotThrow(() => classifyByUrl('https://a.example/%E0%A4%A.zip'));
  assert.equal(classifyByUrl('https://a.example/%E0%A4%A.zip'), 'file');
});
