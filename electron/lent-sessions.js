'use strict';

const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');

const PREFIX = 'lent-';
/** A link may wait this long in the window before its download is started. */
const KEEP_MS = 60 * 60 * 1000;

/**
 * Writes the browser session lent for one link, in a file of its own: a shared one was replaced
 * by the next link's while a download was still using it (yt-dlp writes in it too).
 * Those of earlier links are deleted once no download needs them; all go when the app closes.
 *
 * @param {string} dir
 * @param {string} url
 * @param {string} text the cookies.txt
 * @param {Iterable<string>} inUse cookie files of the downloads that are not finished
 */
function lendSession(dir, url, text, inUse = [], now = Date.now()) {
  fs.mkdirSync(dir, { recursive: true });
  const used = new Set([...inUse].filter(Boolean).map((file) => path.resolve(file)));
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (!name.startsWith(PREFIX) || used.has(path.resolve(file))) continue;
    try { if (now - fs.statSync(file).mtimeMs > KEEP_MS) fs.rmSync(file); } catch (_) { /* in use, or gone */ }
  }
  const host = new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '_');
  const file = path.join(dir, `${PREFIX}${host}-${randomUUID()}.cookies.txt`);
  fs.writeFileSync(file, text, { mode: 0o600 });
  return file;
}

module.exports = { lendSession, KEEP_MS };
