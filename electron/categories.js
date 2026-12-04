'use strict';

const CATEGORY_EXTENSIONS = {
  video: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'm4v', 'ts', '3gp', 'mpg', 'mpeg'],
  music: ['mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac', 'wma'],
  documents: ['pdf', 'epub', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'csv', 'txt', 'rtf'],
  compressed: ['zip', 'rar', '7z', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'tar', 'cab'],
  programs: ['exe', 'msi', 'msix', 'appx', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'appimage', 'iso', 'img'],
  images: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'psd', 'svg'],
};
const CATEGORIES = [...Object.keys(CATEGORY_EXTENSIONS), 'other'];

const FOLDER_NAMES = {
  en: { video: 'Video', music: 'Music', documents: 'Documents', compressed: 'Compressed', programs: 'Programs', images: 'Images', other: 'Other' },
  fr: { video: 'Vidéos', music: 'Musique', documents: 'Documents', compressed: 'Archives', programs: 'Programmes', images: 'Images', other: 'Autres' },
};

const BY_EXTENSION = new Map(
  Object.entries(CATEGORY_EXTENSIONS).flatMap(([category, exts]) => exts.map(ext => [ext, category]))
);

function extensionOf(name) {
  const match = String(name || '').split(/[?#]/)[0].match(/\.([a-z0-9]{1,9})$/i);
  return match ? match[1].toLowerCase() : '';
}

/**
 * IDM-style category. yt-dlp downloads are media by definition (audio formats
 * are music); files are sorted by extension, from the file name or the URL.
 */
function categoryFor({ engine, format, fileName, url } = {}) {
  if (engine !== 'aria2') return format === 'audio' ? 'music' : 'video';
  let ext = extensionOf(fileName);
  if (!ext && url) {
    try { ext = extensionOf(decodeURIComponent(new URL(url).pathname)); } catch { ext = ''; }
  }
  return BY_EXTENSION.get(ext) || 'other';
}

function folderNameFor(category, language = 'en') {
  const names = FOLDER_NAMES[language] || FOLDER_NAMES.en;
  return names[category] || names.other;
}

module.exports = { CATEGORIES, categoryFor, folderNameFor, extensionOf };
