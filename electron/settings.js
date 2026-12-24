'use strict';

const { clampConcurrency } = require('./download-queue');
const { TIME } = require('./scheduler');
const { normalizeRules } = require('./site-rules');
const { DEFAULT_REENCODE_KBPS, clampBitrate } = require('./twitch-ready');

const COOKIE_BROWSERS = ['chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi', 'safari'];
const LANGUAGES = ['en', 'fr'];
const PROXY_SCHEMES = /^(https?|socks4a?|socks5h?):\/\/[^\s]+$/i;
const MAX_SPEED_LIMIT_KBPS = 1_000_000;
const OUTPUT_PROFILES = ['best', 'twitch'];
const THEMES = ['system', 'light', 'dark'];
const AFTER_DONE_ACTIONS = ['none', 'sleep', 'shutdown'];
const BOOLEAN_KEYS = ['organizeByCategory', 'clipboardMonitor', 'notifications', 'scheduleEnabled', 'liveOutsideSchedule', 'closeToTray', 'launchAtStartup'];

const DEFAULT_SETTINGS = Object.freeze({
  maxConcurrent: 3,
  speedLimitKBps: 0,
  proxy: '',
  language: 'en',
  /** 'system' follows Windows. */
  theme: 'system',
  defaultCookieBrowser: 'chrome',
  /** Save each download in a sub-folder per category (Video, Music, Programs...). */
  organizeByCategory: false,
  /** Offer to download links copied to the clipboard. */
  clipboardMonitor: false,
  /** Desktop notification when a download finishes or fails. */
  notifications: true,
  /** Closing the window keeps the app in the notification area. */
  closeToTray: true,
  /** Start with the computer, in the notification area. */
  launchAtStartup: false,
  /** Only run the queue between scheduleStart and scheduleStop (daily, local time). */
  scheduleEnabled: false,
  scheduleStart: '02:00',
  scheduleStop: '08:00',
  /** Watched channels are recorded at any hour. Off: as before this setting existed. */
  liveOutsideSchedule: false,
  /** What to do once every download has finished. */
  afterDone: 'none',
  /** Per-site rules: { domain, folder, connections, cookieBrowser }. */
  siteRules: [],
  /** 'best' keeps the usual choice; 'twitch' prepares videos for a broadcast without re-encoding. */
  outputProfile: 'best',
  /** Picture bitrate when the user asks for a re-encode. */
  twitchBitrateKbps: DEFAULT_REENCODE_KBPS,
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
  if (THEMES.includes(src.theme)) out.theme = src.theme;
  if (COOKIE_BROWSERS.includes(src.defaultCookieBrowser)) out.defaultCookieBrowser = src.defaultCookieBrowser;
  for (const key of BOOLEAN_KEYS) {
    if (typeof src[key] === 'boolean') out[key] = src[key];
  }
  if (TIME.test(src.scheduleStart || '')) out.scheduleStart = src.scheduleStart;
  if (TIME.test(src.scheduleStop || '')) out.scheduleStop = src.scheduleStop;
  if (AFTER_DONE_ACTIONS.includes(src.afterDone)) out.afterDone = src.afterDone;
  if (OUTPUT_PROFILES.includes(src.outputProfile)) out.outputProfile = src.outputProfile;
  if (Number.isFinite(Number.parseInt(src.twitchBitrateKbps, 10))) out.twitchBitrateKbps = clampBitrate(src.twitchBitrateKbps);
  if ('siteRules' in src) out.siteRules = normalizeRules(src.siteRules);

  return out;
}

/**
 * yt-dlp arguments derived from the global network settings. The proxy never goes on a command
 * line as it is: every place that starts yt-dlp moves it to a private file (private-config.js).
 */
function networkArguments(settings) {
  const args = [];
  if (settings.speedLimitKBps > 0) args.push('--limit-rate', `${settings.speedLimitKBps}K`);
  if (settings.proxy) args.push('--proxy', settings.proxy);
  return args;
}

module.exports = { DEFAULT_SETTINGS, COOKIE_BROWSERS, normalizeSettings, networkArguments };
