'use strict';

const fs = require('fs');
const path = require('path');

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
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      const data = this._read();
      data[key] = value;
      fs.writeFileSync(this.path, JSON.stringify(data, null, 2));
    } catch (error) {
      console.error('Failed to save store', error);
    }
  }

  delete(key) {
    try {
      if (!fs.existsSync(this.path)) return;
      const data = this._read();
      delete data[key];
      fs.writeFileSync(this.path, JSON.stringify(data, null, 2));
    } catch (_) { /* nothing to delete */ }
  }
}

module.exports = { SimpleStore };
