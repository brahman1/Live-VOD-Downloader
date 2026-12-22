'use strict';

const { getPlatform } = require('./platform-adapters');

// Links ending in these extensions are plain files: aria2 downloads them with
// many connections. Media containers are included because a direct .mp4 link
// is a file, not a page yt-dlp needs to extract.
const FILE_EXTENSIONS = new Set([
  'zip', 'rar', '7z', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'tar', 'cab',
  'exe', 'msi', 'msix', 'appx', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'appimage', 'iso', 'img', 'bin',
  'pdf', 'epub', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'csv', 'txt',
  'mp4', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'm4v',
  'mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'psd',
  'torrent', 'metalink', 'meta4',
]);
// aria2 follows these: it fetches the description, then downloads what it lists.
const TORRENT_EXTENSIONS = new Set(['torrent', 'metalink', 'meta4']);
const TORRENT_CONTENT_TYPES = /application\/(x-bittorrent|metalink4?\+xml)/i;
const STREAM_EXTENSIONS = new Set(['m3u8', 'mpd', 'f4m', 'ism']);
const STREAM_CONTENT_TYPES = /mpegurl|dash\+xml|vnd\.ms-sstr/i;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'ftp:', 'sftp:']);

function parse(url) {
  try {
    const parsed = new URL(url);
    return ALLOWED_PROTOCOLS.has(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

const LINK_PROTOCOLS = new Set([...ALLOWED_PROTOCOLS, 'magnet:']);

/**
 * True for a link the engines may be given. They receive it as a command-line
 * argument: anything else (a text starting with "-" above all) would be read
 * as one of their options. A local file is only accepted for a .torrent or
 * .metalink the user opened (fromFile).
 */
function isDownloadLink(value, { fromFile = false } = {}) {
  if (typeof value !== 'string' || !value || value.length > 16_384 || /^\s|[\u0000-\u001f]/.test(value)) return false;
  try {
    const { protocol } = new URL(value);
    return LINK_PROTOCOLS.has(protocol) || (fromFile && protocol === 'file:');
  } catch {
    return false;
  }
}

function extensionOf(pathname) {
  let last = pathname.split('/').pop() || '';
  try { last = decodeURIComponent(last); } catch { /* a stray % in the address: keep it as it is */ }
  const match = last.match(/\.([a-z0-9]{1,9})$/i);
  return match ? match[1].toLowerCase() : '';
}

/** Classifies a link from the URL alone: 'media', 'file' or 'unknown'. */
function classifyByUrl(url) {
  const parsed = parse(url);
  if (!parsed) return 'unknown';
  if (parsed.protocol === 'ftp:' || parsed.protocol === 'sftp:') return 'file';
  if (getPlatform(url) !== 'generic') return 'media';
  const ext = extensionOf(parsed.pathname);
  if (STREAM_EXTENSIONS.has(ext)) return 'media';
  if (FILE_EXTENSIONS.has(ext)) return 'file';
  return 'unknown';
}

/** Classifies a response from its headers: web pages and streams go to yt-dlp. */
function classifyByHeaders({ contentType = '', contentDisposition = '' }) {
  if (/attachment/i.test(contentDisposition)) return 'file';
  if (STREAM_CONTENT_TYPES.test(contentType)) return 'media';
  if (/text\/html|application\/xhtml/i.test(contentType)) return 'media';
  return contentType ? 'file' : 'unknown';
}

function fileNameFrom(contentDisposition, finalUrl) {
  if (contentDisposition) {
    const star = contentDisposition.match(/filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;]+)/);
    if (star) {
      try { return sanitizeFileName(decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''))); } catch { /* fall through */ }
    }
    const plain = contentDisposition.match(/filename\s*=\s*"?([^";]+)"?/i);
    if (plain) return sanitizeFileName(plain[1].trim());
  }
  const parsed = parse(finalUrl);
  if (!parsed) return '';
  try {
    return sanitizeFileName(decodeURIComponent(parsed.pathname.split('/').pop() || ''));
  } catch {
    return sanitizeFileName(parsed.pathname.split('/').pop() || '');
  }
}

/** Keeps a file name inside the target folder and valid on Windows. */
function sanitizeFileName(name) {
  const cleaned = String(name)
    // Direction and invisible characters let "exe.pdf" hide "fdp.exe": never in a name.
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u061c]/g, '')
    .replace(/[\\/]/g, '_')
    .replace(/[<>:"|?*\u0000-\u001f\u007f]/g, '_')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 200)
    // Windows drops trailing dots and spaces, so "a.exe." would be saved as "a.exe".
    .replace(/[. ]+$/, '');
  return /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)\s*(\..*)?$/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** Magnet links and .torrent/.metalink URLs: { kind: 'torrent', fileName } or null. */
function torrentInfo(url) {
  if (typeof url !== 'string') return null;
  if (/^magnet:\?/i.test(url)) {
    let name = '';
    try { name = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('dn') || ''; } catch { /* no name */ }
    if (!/[?&]xt=urn:(btih|btmh):/i.test(url)) return null;
    return { kind: 'torrent', fileName: sanitizeFileName(name), size: null, resumable: true, contentType: '' };
  }
  const parsed = parse(url);
  if (!parsed || !TORRENT_EXTENSIONS.has(extensionOf(parsed.pathname))) return null;
  return { kind: 'torrent', fileName: fileNameFrom('', url), size: null, resumable: true, contentType: '' };
}

/**
 * Decides which engine downloads a link. When a proxy is configured no network
 * probe is made (it would bypass the proxy); ambiguous links then go to yt-dlp.
 */
async function probeUrl(url, { fetchFn = globalThis.fetch, timeoutMs = 8000, allowNetwork = true } = {}) {
  const torrent = torrentInfo(url);
  if (torrent) return torrent;
  const parsed = parse(url);
  if (!parsed) return { kind: 'media' };
  const byUrl = classifyByUrl(url);
  if (byUrl === 'media') return { kind: 'media' };

  const fallback = {
    kind: byUrl === 'file' ? 'file' : 'media',
    fileName: fileNameFrom('', url),
    size: null,
    resumable: null,
    contentType: '',
  };
  if (!allowNetwork || parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;

  const request = async (method, headers = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchFn(url, { method, headers, redirect: 'follow', signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let response = await request('HEAD');
    if (!response.ok) {
      // Some servers reject HEAD; a one-byte ranged GET answers the same questions.
      response = await request('GET', { Range: 'bytes=0-0' });
      try { await response.body?.cancel(); } catch { /* ignore */ }
    }
    if (!response.ok) return fallback;

    const header = (name) => response.headers.get(name) || '';
    const contentType = header('content-type');
    const contentDisposition = header('content-disposition');
    const byHeaders = classifyByHeaders({ contentType, contentDisposition });
    const kind = TORRENT_CONTENT_TYPES.test(contentType) ? 'torrent' : byUrl === 'file' && byHeaders !== 'media' ? 'file' : byHeaders === 'file' ? 'file' : 'media';

    const range = header('content-range').match(/\/(\d+)$/);
    const length = Number.parseInt(range ? range[1] : header('content-length'), 10);
    return {
      kind,
      fileName: fileNameFrom(contentDisposition, response.url || url),
      size: Number.isFinite(length) && length > 0 ? length : null,
      resumable: response.status === 206 || /bytes/i.test(header('accept-ranges')),
      contentType,
    };
  } catch {
    return fallback;
  }
}

module.exports = { isDownloadLink, torrentInfo, classifyByUrl, classifyByHeaders, probeUrl, sanitizeFileName, fileNameFrom };
