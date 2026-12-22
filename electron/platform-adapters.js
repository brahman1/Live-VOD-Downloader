const PLATFORM_RULES = {
  youtube: { supportsLiveFromStart: true, needsCookiesForRestrictedContent: true },
  twitch: { supportsLiveFromStart: true, needsCookiesForRestrictedContent: true },
  facebook: { supportsLiveFromStart: false, needsCookiesForRestrictedContent: true },
  tiktok: { supportsLiveFromStart: false, needsCookiesForRestrictedContent: true },
  kick: { supportsLiveFromStart: true, needsCookiesForRestrictedContent: true },
  generic: { supportsLiveFromStart: false, needsCookiesForRestrictedContent: false }
};

function getPlatform(url = '') {
  const host = (() => {
    try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
  })();
  const matchesDomain = (domain) => host === domain || host.endsWith(`.${domain}`);
  if (matchesDomain('youtube.com') || host === 'youtu.be') return 'youtube';
  if (matchesDomain('twitch.tv')) return 'twitch';
  if (matchesDomain('facebook.com') || matchesDomain('fb.watch')) return 'facebook';
  if (matchesDomain('tiktok.com')) return 'tiktok';
  if (matchesDomain('kick.com')) return 'kick';
  return 'generic';
}

function getPlatformRule(url) {
  const platform = getPlatform(url);
  return { platform, ...PLATFORM_RULES[platform] };
}

function liveArguments(url, isLive, captureFromStart = false) {
  const rule = getPlatformRule(url);
  if (!isLive) return [];
  const args = ['--fragment-retries', 'infinite', '--retry-sleep', 'linear=1::2'];
  // Twitch only exposes a rewindable DVR stream on some broadcasts. Recording
  // from "now" is the safe default; callers may opt into DVR explicitly.
  if (captureFromStart && rule.supportsLiveFromStart) args.push('--live-from-start');
  return args;
}

/**
 * Which stream of a site to take first, when the site's best-rated one cannot be downloaded.
 * A TikTok live lists an HLS stream as its best, and TikTok's servers refuse it (403); the
 * plain HTTPS stream of the same live is served. yt-dlp then prefers the protocol over the
 * rest, within what the chosen quality allows.
 */
function streamPreference(url = '') {
  if (getPlatform(url) !== 'tiktok') return [];
  let pathname = '';
  try { pathname = new URL(url).pathname; } catch { return []; }
  return /^\/@[^/]+\/live\/?$/.test(pathname) ? ['-S', 'proto'] : [];
}

module.exports = { getPlatform, getPlatformRule, liveArguments, streamPreference };
