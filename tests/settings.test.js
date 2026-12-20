'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_SETTINGS, normalizeSettings, networkArguments } = require('../electron/settings');

test('missing settings fall back to defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
});

test('invalid values keep the previous setting', () => {
  const base = normalizeSettings({ maxConcurrent: 4, proxy: 'socks5://127.0.0.1:1080', language: 'fr' });
  const next = normalizeSettings({ maxConcurrent: 'x', proxy: 'javascript:alert(1)', language: 'de', speedLimitKBps: -5 }, base);
  assert.equal(next.maxConcurrent, 4);
  assert.equal(next.proxy, 'socks5://127.0.0.1:1080');
  assert.equal(next.language, 'fr');
  assert.equal(next.speedLimitKBps, 0);
});

test('an empty proxy clears it', () => {
  const base = normalizeSettings({ proxy: 'http://proxy:8080' });
  assert.equal(normalizeSettings({ proxy: '  ' }, base).proxy, '');
});

test('network settings become yt-dlp arguments', () => {
  assert.deepEqual(networkArguments(DEFAULT_SETTINGS), []);
  assert.deepEqual(
    networkArguments(normalizeSettings({ speedLimitKBps: 500, proxy: 'http://p:3128' })),
    ['--limit-rate', '500K', '--proxy', 'http://p:3128']
  );
});

test('the theme follows the system unless a valid choice is saved', () => {
  assert.equal(DEFAULT_SETTINGS.theme, 'system');
  assert.equal(normalizeSettings({ theme: 'dark' }).theme, 'dark');
  assert.equal(normalizeSettings({ theme: 'pink' }, normalizeSettings({ theme: 'light' })).theme, 'light');
});
