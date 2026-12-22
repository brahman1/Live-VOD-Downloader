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
  /**
   * @param {() => string} getDir folder of the file, read on each access
   * @param {object} [options]
   * @param {string[]} [options.secrets] keys whose text is kept encrypted (see secret-box.js)
   * @param {ReturnType<import('./secret-box').secretBox>} [options.box]
   */
  constructor(name, getDir, { secrets = [], box = null } = {}) {
    this.name = name;
    this.getDir = getDir;
    this.secrets = box ? secrets : [];
    this.box = box;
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
    if (data[key] !== undefined && this.secrets.includes(key)) return this._secret(data, key);
    return data[key] !== undefined ? data[key] : defaultValue;
  }

  /** A secret's text. One left in clear by an older version is encrypted as soon as it is read. */
  _secret(data, key) {
    const stored = data[key];
    if (this.box.sealed(stored)) return this.box.open(stored);
    const sealed = this.box.seal(stored);
    if (sealed !== stored) {
      try { writePrivate(this.path, JSON.stringify({ ...data, [key]: sealed }, null, 2)); } catch { /* next read */ }
    }
    return stored;
  }

  set(key, value) {
    try {
      const data = this._read();
      data[key] = this.secrets.includes(key) ? this.box.seal(value) : value;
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
