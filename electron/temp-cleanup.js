'use strict';

// yt-dlp (the standalone build on Windows, macOS and Linux) unpacks itself at every start into a
// folder named _MEI… in the system's temporary folder, and removes it when it ends normally. When it
// is stopped by force (taskkill /F on Windows), or while it is still unpacking, the folder stays:
// tens of megabytes each time. Aval removes those leftovers when it starts, and every hour after
// that without touching a folder made after the oldest yt-dlp of its own still running (a live can
// run for hours and needs its folder until it ends).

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
 * `notAfter`: folders changed at or after this time are kept (the oldest running yt-dlp's start,
 * minus a margin). Never throws; returns how many folders were removed and how many could not be.
 */
async function removeYtDlpLeftovers({ dir = os.tmpdir(), now = Date.now(), minAgeMs = MIN_AGE_MS, notAfter = Infinity, fsp = fs.promises } = {}) {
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
      if (now - info.mtimeMs < minAgeMs || info.mtimeMs >= notAfter) continue;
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

const FIRST_DELAY_MS = 15 * 1000;
const EVERY_MS = 60 * 60 * 1000;
// A yt-dlp unpacks itself in the seconds after it starts (longer on a busy machine): its folder can be
// dated a little after the start Aval recorded.
const RUN_MARGIN_MS = 5 * 60 * 1000;

/**
 * Clears leftovers shortly after startup, then every hour while Aval runs. `oldestRunStart` gives
 * the start of the oldest yt-dlp Aval still has running (null when none): folders made after it,
 * minus a margin, are kept. One pass at a time.
 */
function scheduleLeftoverCleanup({ oldestRunStart, log = () => {}, clean = removeYtDlpLeftovers, setTimer = setTimeout, setRepeat = setInterval } = {}) {
  let busy = false;
  const run = async () => {
    if (busy) return null;
    busy = true;
    try {
      const oldest = oldestRunStart ? oldestRunStart() : null;
      const notAfter = oldest === null ? Infinity : oldest - RUN_MARGIN_MS;
      const result = await clean({ notAfter });
      if (result.removed || result.failed) log(`[Cleanup] yt-dlp temporary folders: ${result.removed} removed, ${result.failed} left.`);
      return result;
    } catch (_) {
      return null;
    } finally {
      busy = false;
    }
  };
  const first = setTimer(run, FIRST_DELAY_MS);
  const timer = setRepeat(run, EVERY_MS);
  if (first && first.unref) first.unref();
  if (timer && timer.unref) timer.unref();
  return { run, stop() { clearTimeout(first); clearInterval(timer); } };
}

module.exports = { removeYtDlpLeftovers, scheduleLeftoverCleanup, LEFTOVER_NAME, YT_DLP_MARKER, MIN_AGE_MS, RUN_MARGIN_MS, EVERY_MS };
