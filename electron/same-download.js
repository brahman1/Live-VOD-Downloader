'use strict';

const path = require('path');
const { torrentInfo } = require('./url-router');

// The same link asked twice with the same choices writes the same file twice at once: yt-dlp
// then fails on its own locked file, and aria2 refuses a torrent it already has. Such a second
// request is refused with a clear reason instead. Another quality, another folder, or the
// sound alone are different downloads and stay allowed.

/** What tells two requests for one link apart. */
const CHOICES = ['format', 'resolution', 'outputProfile', 'isLive'];

/** True when the link is downloaded as a plain file: aria2 renames a second copy by itself. */
function isPlainFile(url, options = {}) {
  return options.engine === 'aria2' && !options.torrentFile && !torrentInfo(url);
}

const folderOf = (options = {}, fallback = '') => {
  const folder = options.baseFolder || options.outputFolder || fallback;
  if (!folder) return '';
  const resolved = path.resolve(folder);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

/**
 * @param {{url: string, options: object}} asked the new request
 * @param {{url: string, options: object}} other a download still in the list (not finished)
 * @param {string} [fallbackFolder] where downloads go when no folder is named
 */
function sameDownload(asked, other, fallbackFolder = '') {
  if (!asked || !other || typeof asked.url !== 'string' || typeof other.url !== 'string') return false;
  if (asked.url.trim() !== other.url.trim()) return false;
  const a = asked.options || {};
  const b = other.options || {};
  if (isPlainFile(asked.url, a) || isPlainFile(other.url, b)) return false;
  if ((a.engine === 'aria2') !== (b.engine === 'aria2')) return false;
  if (CHOICES.some((key) => (a[key] || '') !== (b[key] || ''))) return false;
  return folderOf(a, fallbackFolder) === folderOf(b, fallbackFolder);
}

module.exports = { sameDownload, isPlainFile };
