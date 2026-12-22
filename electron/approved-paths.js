'use strict';

const path = require('path');

/**
 * The folders and files the user really chose. The window only shows the interface: if a
 * page ever ran code in it, asking for a download into the system's startup folder, or with
 * any file of the disk as "cookies file" (yt-dlp writes cookies back into it), must fail.
 * So a path coming from the window is used only when it was picked in a system dialog (now
 * or in an earlier run), or lies in a folder the app owns.
 */

const MAX_FOLDERS = 200;
const MAX_FILES = 300;

const norm = (value, platform = process.platform) => {
  const resolved = path.resolve(String(value)).replace(/[\\/]+$/, '');
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
};

/** True when `child` is `parent` or inside it. */
function inside(child, parent) {
  const a = norm(child);
  const b = norm(parent);
  if (a === b) return true;
  const relative = path.relative(b, a);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

const usable = (value) => typeof value === 'string' && value.length > 0 && value.length < 2048 && path.isAbsolute(value) && !value.includes('\0');

class ApprovedPaths {
  /**
   * @param {object} options
   * @param {{get: Function, set: Function}} options.store settings store (approved_folders, approved_files)
   * @param {() => string[]} [options.ownFolders] folders always allowed for downloads (Downloads)
   * @param {() => string[]} [options.readFolders] the app's own folders, whose files may be read
   *   (cookies of the accounts signed in from the app) but where nothing is downloaded
   */
  constructor({ store, ownFolders = () => [], readFolders = () => [] }) {
    this.store = store;
    this.ownFolders = ownFolders;
    this.readFolders = readFolders;
  }

  _list(key) {
    const saved = this.store.get(key, []);
    return Array.isArray(saved) ? saved.filter(usable) : [];
  }

  _add(key, value, max) {
    if (!usable(value)) return false;
    const list = this._list(key);
    if (list.some((entry) => norm(entry) === norm(value))) return true;
    // The oldest entries leave first.
    this.store.set(key, [...list, path.resolve(value)].slice(-max));
    return true;
  }

  /** A folder picked in the system dialog (or kept from an earlier version's settings). */
  approveFolder(folder) { return this._add('approved_folders', folder, MAX_FOLDERS); }

  /** A file picked in the system dialog. */
  approveFile(file) { return this._add('approved_files', file, MAX_FILES); }

  /** May downloads be written in this folder? */
  folderAllowed(folder) {
    if (!usable(folder)) return false;
    return [...this.ownFolders().filter(usable), ...this._list('approved_folders')].some((root) => inside(folder, root));
  }

  /** May this file be read (cookies, .torrent, a video to cut)? */
  fileAllowed(file) {
    if (!usable(file)) return false;
    if (this._list('approved_files').some((entry) => norm(entry) === norm(file))) return true;
    if (this.readFolders().filter(usable).some((root) => inside(path.dirname(file), root))) return true;
    // A file in a folder the user chose for downloads (a finished download to cut or re-encode).
    return this.folderAllowed(path.dirname(file));
  }

  /**
   * First start with this protection: what the settings and the unfinished downloads already
   * use was chosen by the user in an earlier version, and stays allowed.
   */
  seedOnce({ folders = [], files = [] } = {}) {
    if (this.store.get('approved_paths_seeded', false)) return;
    for (const folder of folders) this.approveFolder(folder);
    for (const file of files) this.approveFile(file);
    this.store.set('approved_paths_seeded', true);
  }
}

module.exports = { ApprovedPaths, inside };
