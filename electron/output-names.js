'use strict';

// Names of the files yt-dlp writes. Two different downloads must never share a name:
// yt-dlp would take the second for already downloaded and hand over the first file.

/** Version of the naming below, stored with each download. */
const NAMES_VERSION = 2;

/**
 * "Channel_20261219_videoId_1080p.mp4". Lives add the time of each attempt: recording the same
 * live again (after a cut, a pause, a stop) must never write over what was already recorded.
 */
function outputTemplate(options = {}) {
  const attempt = options.relentlessMode || options.isLive ? '-%(epoch)s' : '';
  const base = '%(uploader,channel,title).40s_%(upload_date,epoch)s';
  // Started by an earlier version and paused since: its partial file has the old name.
  if (options.namesVersion !== NAMES_VERSION) return `${base}${attempt}.%(ext)s`;
  const picture = options.format === 'audio' ? '' : `%(height&_{}p|)s${options.format === 'video_only' ? '_video' : ''}`;
  return `${base}_%(id).60s${picture}${attempt}.%(ext)s`;
}

/**
 * macOS hides a file whose name starts with a dot: a title like ".m3u8" (a bare stream link)
 * would give a recording the Finder does not show. The dots are taken off the names' sources.
 */
function hiddenNameGuard(platform = process.platform) {
  return platform === 'darwin' ? ['--replace-in-metadata', 'uploader,channel,title', '^\\.+', ''] : [];
}

module.exports = { NAMES_VERSION, outputTemplate, hiddenNameGuard };
