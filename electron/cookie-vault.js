'use strict';

// The cookies of the accounts signed in from the app (accounts/<site>.cookies.txt).
//
// yt-dlp needs them as a plain cookies.txt, and writes the file again when it ends. So the
// plain file exists only while a yt-dlp may be using it; the rest of the time the cookies are
// kept encrypted with the account's key (secret-box.js), in <site>.cookies.enc.

const fs = require('fs');
const path = require('path');
const { writePrivate } = require('./simple-store');

const PLAIN = '.cookies.txt';
const SEALED = '.cookies.enc';
// A plain file opened for a yt-dlp that has not started yet is left alone this long.
const GRACE_MS = 60_000;

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const remove = (file) => { try { fs.rmSync(file, { force: true }); return true; } catch { return false; } };

class CookieVault {
  /**
   * @param {object} options
   * @param {string} options.dir the accounts folder
   * @param {{usable(): boolean, seal(text: string): string, open(value: string): string}} [options.box]
   * @param {() => boolean} [options.isBusy] true while a yt-dlp is running
   * @param {(site: string, text: string) => boolean} [options.keeps] whether these cookies still hold the sign-in
   */
  constructor({ dir, box = null, isBusy = () => false, keeps = () => true, graceMs = GRACE_MS, now = Date.now }) {
    this.dir = dir;
    this.box = box || { usable: () => false, seal: (text) => text, open: (value) => value };
    this.isBusy = isBusy;
    this.keeps = keeps;
    this.graceMs = graceMs;
    this.now = now;
    this.opened = new Map(); // site -> when its plain file was last asked for
  }

  plainFile(site) { return path.join(this.dir, `${site}${PLAIN}`); }

  sealedFile(site) { return path.join(this.dir, `${site}${SEALED}`); }

  _sealedText(site) {
    const stored = readText(this.sealedFile(site));
    return stored ? this.box.open(stored) : '';
  }

  /** The site's cookies.txt text: the plain file when yt-dlp has it out, else the encrypted copy. */
  read(site) {
    return readText(this.plainFile(site)) || this._sealedText(site);
  }

  /** New cookies for a site (a sign-in): encrypted at once unless a yt-dlp is using the file. */
  write(site, text) {
    writePrivate(this.plainFile(site), text);
    remove(this.sealedFile(site));
    this.sealIdle();
  }

  forget(site) {
    this.opened.delete(site);
    remove(this.plainFile(site));
    remove(this.sealedFile(site));
  }

  /**
   * To call with a cookies file about to be given to a program: when it is an account's file,
   * its plain copy is put back. Returns the file unchanged.
   */
  open(file) {
    if (typeof file !== 'string' || !file.endsWith(PLAIN) || path.resolve(path.dirname(file)) !== path.resolve(this.dir)) return file;
    const site = path.basename(file).slice(0, -PLAIN.length);
    this.opened.set(site, this.now());
    if (!fs.existsSync(file)) {
      const text = this._sealedText(site);
      if (text) { try { writePrivate(file, text); } catch { /* the download goes on without the account */ } }
    }
    return file;
  }

  /**
   * Encrypts the plain files nothing uses any more, and removes them. `force`: now, whatever is
   * running (at start, before anything runs; at quit, once the downloads are stopped).
   */
  sealIdle({ force = false } = {}) {
    if (!this.box.usable() || (!force && this.isBusy())) return;
    let names;
    try { names = fs.readdirSync(this.dir); } catch { return; }
    for (const name of names) {
      if (!name.endsWith(PLAIN)) continue;
      const site = name.slice(0, -PLAIN.length);
      if (!force && this.now() - (this.opened.get(site) || 0) < this.graceMs) continue;
      this._seal(site);
    }
  }

  _seal(site) {
    const plain = this.plainFile(site);
    const text = readText(plain);
    const kept = this._sealedText(site);
    // A yt-dlp stopped while it was writing leaves a cut file, and one started without the file
    // writes an empty one: neither replaces a sign-in that is still good.
    const worse = kept && this.keeps(site, kept) && !this.keeps(site, text);
    if (text && !worse) {
      const sealed = this.box.seal(text);
      if (sealed === text) return; // no key after all: the plain file stays
      try { writePrivate(this.sealedFile(site), sealed); } catch { return; }
    }
    remove(plain);
  }
}

// The app's vault, for the code that builds yt-dlp's arguments.
let current = null;

/** A cookies file about to be given to yt-dlp, made readable first when it is an account's. */
function useCookieFile(file) {
  return current ? current.open(file) : file;
}

function setCookieVault(vault) {
  current = vault;
}

module.exports = { CookieVault, useCookieFile, setCookieVault };
