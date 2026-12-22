const test = require('node:test');
const assert = require('node:assert/strict');
const { getPlatform, getPlatformRule, liveArguments, streamPreference } = require('../electron/platform-adapters');

test('identifies supported page platforms without matching deceptive subdomains', () => {
  assert.equal(getPlatform('https://www.youtube.com/watch?v=abc'), 'youtube');
  assert.equal(getPlatform('https://www.twitch.tv/example'), 'twitch');
  assert.equal(getPlatform('https://notyoutube.com/watch?v=abc'), 'generic');
});

test('records live streams from now unless DVR capture is explicitly requested', () => {
  assert.deepEqual(liveArguments('https://www.twitch.tv/example', true), [
    '--fragment-retries', 'infinite', '--retry-sleep', 'linear=1::2'
  ]);
  assert.deepEqual(liveArguments('https://www.twitch.tv/example', true, true), [
    '--fragment-retries', 'infinite', '--retry-sleep', 'linear=1::2', '--live-from-start'
  ]);
  assert.deepEqual(liveArguments('https://www.facebook.com/example/live', true), [
    '--fragment-retries', 'infinite', '--retry-sleep', 'linear=1::2'
  ]);
  assert.deepEqual(liveArguments('https://www.youtube.com/watch?v=abc', false), []);
});

test('marks protected platform content as requiring explicit user cookies', () => {
  assert.equal(getPlatformRule('https://www.tiktok.com/@creator/live').needsCookiesForRestrictedContent, true);
  assert.equal(getPlatformRule('https://example.org/video').needsCookiesForRestrictedContent, false);
});

test('a TikTok live takes the stream TikTok serves, and nothing else changes', () => {
  // The HLS stream yt-dlp rates best is refused by TikTok (403): the HTTPS one comes first.
  assert.deepEqual(streamPreference('https://www.tiktok.com/@someone/live'), ['-S', 'proto']);
  assert.deepEqual(streamPreference('https://www.tiktok.com/@someone/live?enter_from_merge=search_result&search_type=live'), ['-S', 'proto']);
  assert.deepEqual(streamPreference('https://www.tiktok.com/@someone/live/'), ['-S', 'proto']);
  for (const url of ['https://www.tiktok.com/@someone/video/7300000000000000000', 'https://www.tiktok.com/search/live?q=live',
    'https://www.twitch.tv/someone', 'https://www.youtube.com/watch?v=abc', 'https://nottiktok.com/@someone/live', 'not a url', '']) {
    assert.deepEqual(streamPreference(url), [], url);
  }
});
