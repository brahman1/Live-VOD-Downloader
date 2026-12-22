'use strict';

/**
 * Turns yt-dlp's stderr into a short error code the interface can explain.
 * Order matters: a failed cookie read often also prints "log in", so it is checked first.
 */
const BOT_CHECK = /confirm you.{0,3}re not a bot/i;

const RULES = [
  ['COOKIES_UNREADABLE', /could not (copy|find).{0,40}cookie|failed to decrypt|cookie database|dpapi|app-bound|unsupported browser|cookies from browser/i],
  // Any apostrophe: Windows hands over yt-dlp's curly one as an unreadable character.
  ['BOT_CHECK', BOT_CHECK],
  ['NEEDS_LOGIN', /subscriber-only|must be logged in|members[- ]only|join this channel|sign in to confirm your age|age[- ]restricted|inappropriate for some users|login required|requires? (authentication|login)|this video is private|private video|use --cookies|account credentials/i],
  // The site refused the cookies given: the session ended or was revoked.
  ['SESSION_EXPIRED', /http error 401|unauthorized/i],
  ['GEO_BLOCKED', /available in your country|geo[- ]?restrict|available from your location/i],
  ['DRM', /\bdrm\b/i],
  ['RATE_LIMITED', /http error 429|too many requests/i],
  ['OFFLINE', /not currently live|is offline|channel is not live|stream is offline|is not live/i],
  ['NOT_FOUND', /http error 404|does not exist|video unavailable|has been removed|no longer available|this video has been deleted/i],
  ['UNSUPPORTED_URL', /unsupported url/i],
  ['NETWORK', /getaddrinfo|timed out|connection (refused|reset)|network is unreachable|unable to download webpage|ssl:|certificate verify failed/i],
];

/** The last "ERROR:" line, without yt-dlp's prefix, for an optional "details" view. */
function errorDetail(stderr) {
  const lines = String(stderr || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const last = [...lines].reverse().find(line => /^ERROR:/i.test(line)) || lines[lines.length - 1] || '';
  return last.replace(/^ERROR:\s*/i, '').slice(0, 400);
}

function classifyYtDlpError(stderr) {
  const text = String(stderr || '');
  const rule = RULES.find(([, pattern]) => pattern.test(text));
  return { code: rule ? rule[0] : 'UNKNOWN', detail: errorDetail(text) };
}

/** Codes that a browser session can solve, so the interface offers to use cookies. */
const COOKIE_FIXABLE = new Set(['NEEDS_LOGIN', 'SESSION_EXPIRED', 'BOT_CHECK', 'COOKIES_UNREADABLE']);

module.exports = { classifyYtDlpError, errorDetail, COOKIE_FIXABLE, BOT_CHECK };
