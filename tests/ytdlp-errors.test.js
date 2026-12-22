'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyYtDlpError, errorDetail, COOKIE_FIXABLE } = require('../electron/ytdlp-errors');

const code = (stderr) => classifyYtDlpError(stderr).code;

test('sub-only, members-only and age-gated content needs an account', () => {
  const twitchSubOnly = 'ERROR: [twitch:vod] 2960737245: You must be logged into an account that has access to this subscriber-only content. Use --cookies, --cookies-from-browser, --username and --password, --netrc-cmd, or --netrc (twitch) to provide account credentials.';
  assert.equal(code(twitchSubOnly), 'NEEDS_LOGIN');
  assert.equal(code('ERROR: [youtube] abc: Join this channel to get access to members-only content like this video'), 'NEEDS_LOGIN');
  assert.equal(code('ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users.'), 'NEEDS_LOGIN');
  assert.equal(code('ERROR: [youtube] abc: Private video. Sign in if you\'ve been granted access to this video'), 'NEEDS_LOGIN');
  assert.ok(COOKIE_FIXABLE.has('NEEDS_LOGIN'));
});

test('cookie read failures win over the login message they come with', () => {
  assert.equal(code('ERROR: Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271 for more info'), 'COOKIES_UNREADABLE');
  assert.equal(code('ERROR: Failed to decrypt with DPAPI.\nERROR: [twitch:vod] 1: You must be logged into an account'), 'COOKIES_UNREADABLE');
});

test('other common failures', () => {
  assert.equal(code("ERROR: [youtube] x: Sign in to confirm you're not a bot. Use --cookies-from-browser"), 'BOT_CHECK');
  // As Windows hands it over: the curly apostrophe arrives as an unreadable character.
  assert.equal(code('ERROR: [youtube] x: Sign in to confirm you\uFFFDre not a bot. Use --cookies-from-browser or --cookies for the authentication'), 'BOT_CHECK');
  assert.equal(code('ERROR: [youtube] x: Sign in to confirm you\u2019re not a bot. Use --cookies'), 'BOT_CHECK');
  assert.equal(code('ERROR: [twitch:stream] someone: The channel is not currently live'), 'OFFLINE');
  assert.equal(code('ERROR: [generic] Unsupported URL: https://example.com/'), 'UNSUPPORTED_URL');
  assert.equal(code('ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader'), 'NOT_FOUND');
  assert.equal(code('ERROR: [youtube] x: The uploader has not made this video available in your country'), 'GEO_BLOCKED');
  assert.equal(code('ERROR: [twitch:vod] 1: Unable to download JSON metadata: HTTP Error 401: Unauthorized'), 'SESSION_EXPIRED');
  assert.equal(code('ERROR: [x] y: This video is DRM protected'), 'DRM');
  assert.equal(code('ERROR: Unable to download webpage: HTTP Error 429: Too Many Requests'), 'RATE_LIMITED');
  assert.equal(code('ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>'), 'NETWORK');
  assert.equal(code('ERROR: something nobody has seen before'), 'UNKNOWN');
  assert.equal(code(''), 'UNKNOWN');
});

test('details keep the last ERROR line without its prefix', () => {
  assert.equal(errorDetail('WARNING: a\nERROR: first\nERROR: [twitch:vod] 1: last one\n'), '[twitch:vod] 1: last one');
  assert.equal(errorDetail('just text'), 'just text');
  assert.equal(errorDetail('ERROR: ' + 'x'.repeat(1000)).length, 400);
});
