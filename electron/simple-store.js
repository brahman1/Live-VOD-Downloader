'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Writes a private file in one step: it holds the bridge token and the licence key, so
 * only this account may read it (0600, folder 0700), and a crash mid-write never leaves
 * it half written. Also tightens a file left readable by an older version.
 */
function writePrivate(file, text) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* not ours to change */ }
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left over */ }
  fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows keeps its own rights */ }
}

/** Small JSON key/value store (config.json in the app data folder). */
class SimpleStore {
  /** @param {() => string} getDir folder of the file, read on each access */
  constructor(name, getDir) {
    this.name = name;
    this.getDir = getDir;
  }

  get path() {
    return path.join(this.getDir(), `${this.name}.json`);
  }

  _read() {
    try {
      return fs.existsSync(this.path) ? JSON.parse(fs.readFileSync(this.path, 'utf8')) : {};
    } catch (_) {
      return {}; // empty or corrupted file
    }
  }

  get(key, defaultValue) {
    const data = this._read();
    return data[key] !== undefined ? data[key] : defaultValue;
  }

  set(key, value) {
    try {
      const data = this._read();
      data[key] = value;
      writePrivate(this.path, JSON.stringify(data, null, 2));
    } catch (error) {
      console.error('Failed to save store', error);
    }
  }

  delete(key) {
    try {
      if (!fs.existsSync(this.path)) return;
      const data = this._read();
      delete data[key];
      writePrivate(this.path, JSON.stringify(data, null, 2));
    } catch (_) { /* nothing to delete */ }
  }
}

module.exports = { SimpleStore, writePrivate };
