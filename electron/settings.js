'use strict';

const { clampConcurrency } = require('./download-queue');

const COOKIE_BROWSERS = ['chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi', 'safari'];
const LANGUAGES = ['en', 'fr'];
const PROXY_SCHEMES = /^(https?|socks4a?|socks5h?):\/\/[^\s]+$/i;
const MAX_SPEED_LIMIT_KBPS = 1_000_000;

const DEFAULT_SETTINGS = Object.freeze({
  maxConcurrent: 3,
  speedLimitKBps: 0,
  proxy: '',
  language: 'en',
  defaultCookieBrowser: 'chrome',
});

/** Returns a complete, valid settings object. Invalid values fall back to the previous or default value. */
function normalizeSettings(input, base = DEFAULT_SETTINGS) {
  const src = input && typeof input === 'object' ? input : {};
  const out = { ...DEFAULT_SETTINGS, ...base };

  if ('maxConcurrent' in src) out.maxConcurrent = clampConcurrency(src.maxConcurrent, out.maxConcurrent);

  if ('speedLimitKBps' in src) {
    const n = Number.parseInt(src.speedLimitKBps, 10);
    if (Number.isFinite(n)) out.speedLimitKBps = Math.min(MAX_SPEED_LIMIT_KBPS, Math.max(0, n));
  }

  if ('proxy' in src && typeof src.proxy === 'string') {
    const proxy = src.proxy.trim();
    if (proxy === '' || PROXY_SCHEMES.test(proxy)) out.proxy = proxy;
  }

  if (LANGUAGES.includes(src.language)) out.language = src.language;
  if (COOKIE_BROWSERS.includes(src.defaultCookieBrowser)) out.defaultCookieBrowser = src.defaultCookieBrowser;

  return out;
}

/** yt-dlp arguments derived from the global network settings. */
function networkArguments(settings) {
  const args = [];
  if (settings.speedLimitKBps > 0) args.push('--limit-rate', `${settings.speedLimitKBps}K`);
  if (settings.proxy) args.push('--proxy', settings.proxy);
  return args;
}

module.exports = { DEFAULT_SETTINGS, COOKIE_BROWSERS, normalizeSettings, networkArguments };
