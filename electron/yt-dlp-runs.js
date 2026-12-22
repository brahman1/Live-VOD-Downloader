'use strict';

// The yt-dlp processes Aval has running, with when each started. yt-dlp unpacks itself into a
// temporary folder when it starts and needs it until it ends: the periodic cleanup of leftovers
// (temp-cleanup.js) never touches a folder made after the oldest run that is still going.

const runs = new Map(); // process -> start time (ms)

/** Records a yt-dlp process until it ends; returns it unchanged. */
function trackRun(proc, now = Date.now()) {
  if (!proc || typeof proc.once !== 'function') return proc;
  runs.set(proc, now);
  const forget = () => runs.delete(proc);
  proc.once('exit', forget);
  proc.once('close', forget);
  proc.once('error', forget);
  return proc;
}

/** Start time of the oldest yt-dlp still running, or null when none is. */
function oldestRunStart() {
  let oldest = null;
  for (const start of runs.values()) if (oldest === null || start < oldest) oldest = start;
  return oldest;
}

/** How many yt-dlp are running now. */
function runCount() {
  return runs.size;
}

module.exports = { trackRun, oldestRunStart, runCount };
