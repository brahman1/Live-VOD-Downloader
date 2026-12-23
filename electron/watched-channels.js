'use strict';

// Which addresses are the same channel, and which channels record by themselves. One source for
// the main process and for the window (vite.config.ts turns the last line into an export).

/** Added to a link when it is shared or advertised: it changes nothing to what the link leads to. */
const SHARING = /^(utm_.*|mc_[ce]id|fbclid|gclid|igshid|igsh|si|feature|pp|ab_channel|app|ref|ref_src|ref_url|referrer|tt_content|tt_medium|is_from_webapp|is_copy_url|sender_device|sender_web_id|web_id|share_id|share_app_id|_r|_t)$/i;

const YOUTUBE = /^(www\.|m\.)?youtube\.com$/;
const YOUTUBE_CHANNEL = /^\/(@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/(?:featured|videos|streams|shorts|live|playlists|community|about))?\/?$/i;
const YOUTUBE_VIDEO = /^\/(?:live|shorts|embed)\/([\w-]{6,})\/?$/;
// Sites whose channel is the first part of the address, in capitals or not.
const NAMED = [
  { host: /^(www\.|m\.)?twitch\.tv$/, page: /^\/([^/]+)(?:\/(?:home|about|schedule|videos|clips))?\/?$/i },
  { host: /^(www\.|m\.)?kick\.com$/, page: /^\/([^/]+)(?:\/(?:home|about|videos|clips))?\/?$/i },
  { host: /^(www\.|m\.)?tiktok\.com$/, page: /^\/(@[^/]+)(?:\/live)?\/?$/i },
];

const parse = (url) => { try { return new URL(String(url).trim()); } catch (_) { return null; } };
const youtubeChannel = (address) => (YOUTUBE.test(address.hostname) ? YOUTUBE_CHANNEL.exec(address.pathname) : null);

/**
 * The address where a channel's live is found. A YouTube channel's own page lists its videos:
 * yt-dlp went through all of them, never found the live, and would have downloaded them all.
 */
function liveAddress(url) {
  const address = parse(url);
  const channel = address && youtubeChannel(address);
  return channel ? `https://www.youtube.com/${channel[1]}/live` : url;
}

/**
 * The same text for every way of writing one channel's address. Capitals are kept wherever they
 * may tell two addresses apart: a YouTube channel or video number, and any site not known here.
 */
function channelKey(url) {
  const address = parse(url);
  if (!address || !/^https?:$/.test(address.protocol)) return String(url || '').trim();
  const host = address.host.replace(/^(www|m)\./, '');

  const channel = youtubeChannel(address);
  // "@name", "c/name" and "user/name" are found in any case; "channel/UC…" is an exact number.
  if (channel) return `youtube.com/${/^channel\//i.test(channel[1]) ? `channel/${channel[1].slice(8)}` : channel[1].toLowerCase()}`;
  const video = YOUTUBE.test(address.hostname) ? (address.pathname === '/watch' ? address.searchParams.get('v') : (YOUTUBE_VIDEO.exec(address.pathname) || [])[1])
    : address.hostname === 'youtu.be' ? address.pathname.split('/')[1] : '';
  if (video) return `youtube.com/watch?v=${video}`;

  const site = NAMED.find((one) => one.host.test(address.hostname));
  const name = site && site.page.exec(address.pathname);
  if (name) return `${host}/${name[1].toLowerCase()}`;

  // Any other address: everything counts, except what sharing it added.
  const query = [...address.searchParams].filter(([key]) => !SHARING.test(key)).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).sort().join('&');
  const route = /^#[!/]/.test(address.hash) ? address.hash : '';
  return `${host}${address.pathname.replace(/\/+$/, '')}${query && `?${query}`}${route}`;
}

/**
 * The channels that record by themselves, both lists together, as channelKey texts.
 *
 * The free version records one: the first ticked in the main list, else the first of the previous
 * list. The others stay in their lists for Pro. With Pro, every ticked channel records, those
 * above the limit included: the limit only refuses to tick more.
 *
 * @param {{ main?: string[], previous?: string[], max: number, free: boolean }} lists `main`: the
 *   addresses ticked in the main list, in its order
 * @returns {Set<string>}
 */
function autoRecorded({ main = [], previous = [], max, free }) {
  const ticked = [...new Set(main.map(channelKey))];
  const older = [...new Set(previous.map(channelKey))];
  return new Set(free ? [...new Set([...ticked, ...older])].slice(0, max) : [...ticked, ...older.slice(0, max)]);
}

module.exports = { liveAddress, channelKey, autoRecorded };
