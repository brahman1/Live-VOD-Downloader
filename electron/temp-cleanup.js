'use strict';

// yt-dlp (the standalone build on Windows, macOS and Linux) unpacks itself at every start into a
// folder named _MEI… in the system's temporary folder, and removes it when it ends normally. When it
// is stopped by force (taskkill /F on Windows), or while it is still unpacking, the folder stays:
// tens of megabytes each time. Aval removes those leftovers when it starts, before any yt-dlp of its
// own runs (one Aval per profile).

const fs = require('fs');
const os = require('os');
const path = require('path');

const LEFTOVER_NAME = /^_MEI[0-9A-Za-z_]+$/;
// Only yt-dlp's own folders: other programs built the same way use _MEI… names too.
const YT_DLP_MARKER = 'yt_dlp_ejs';
// A folder this recent may belong to a yt-dlp started outside Aval: it is left alone.
const MIN_AGE_MS = 60 * 60 * 1000;

/**
 * Removes the folders yt-dlp left in `dir`, one after the other so the disk stays usable meanwhile.
 * Never throws; returns how many folders were removed and how many could not be.
 */
async function removeYtDlpLeftovers({ dir = os.tmpdir(), now = Date.now(), minAgeMs = MIN_AGE_MS, fsp = fs.promises } = {}) {
  const result = { removed: 0, failed: 0 };
  let names;
  try {
    names = await fsp.readdir(dir);
  } catch (_) {
    return result;
  }
  for (const name of names) {
    if (!LEFTOVER_NAME.test(name)) continue;
    const folder = path.join(dir, name);
    try {
      const info = await fsp.lstat(folder);
      if (!info.isDirectory() || info.isSymbolicLink()) continue;
      if (now - info.mtimeMs < minAgeMs) continue;
      const marker = await fsp.lstat(path.join(folder, YT_DLP_MARKER)).catch(() => null);
      if (!marker || !marker.isDirectory()) continue;
      await fsp.rm(folder, { recursive: true, force: true });
      result.removed += 1;
    } catch (_) {
      // In use or not ours to remove: left for a later start.
      result.failed += 1;
    }
  }
  return result;
}

module.exports = { removeYtDlpLeftovers, LEFTOVER_NAME, YT_DLP_MARKER, MIN_AGE_MS };
