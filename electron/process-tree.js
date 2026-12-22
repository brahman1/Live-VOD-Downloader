'use strict';

// yt-dlp runs ffmpeg as a child of its own. On macOS and Linux a signal sent to yt-dlp alone
// leaves that ffmpeg running (a live keeps recording after "Stop"). Started in a process group
// of its own, yt-dlp and its children are signalled together, like Ctrl+C in a terminal.
// Windows is unchanged: taskkill /T already stops the whole tree there.

/** Spawn options that give the process its own group (macOS, Linux). */
function ownGroup(options = {}, platform = process.platform) {
  return platform === 'win32' ? options : { ...options, detached: true };
}

/**
 * Signals the process and everything it started (macOS, Linux). Falls back to the process
 * alone when it has no group of its own. Returns false on Windows: use taskkill /T there.
 */
function signalTree(proc, signal = 'SIGINT', { platform = process.platform, kill = process.kill.bind(process) } = {}) {
  if (!proc || !proc.pid || platform === 'win32') return false;
  try {
    kill(-proc.pid, signal);
    return true;
  } catch (_) {
    try { proc.kill(signal); return true; } catch (__) { return false; }
  }
}

/**
 * Follows up a stop that was asked with SIGINT (macOS, Linux) until the programs have ended.
 *
 * FFmpeg waiting on a dead connection can miss the first SIGINT: the live then stayed on
 * "Finalizing" for ever, with nothing to do but quit the app. So the request is repeated, then
 * the tree is ended for good (SIGTERM, SIGKILL) and the caller finalises what was recorded.
 *
 * While `activity()` changes from one look to the next, the programs are still writing (yt-dlp
 * closing a long recording): they are left alone, however long that takes.
 *
 * @param {object} options
 * @param {() => boolean} options.isClosed true once the programs have ended
 * @param {() => string} options.activity a signature of the recording's files
 * @returns {() => void} calls the follow-up off
 */
function insistOnStop(proc, { isClosed, activity, patienceMs = 8000, signal = signalTree, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const signals = ['SIGINT', 'SIGINT', 'SIGTERM', 'SIGKILL'];
  let step = 0;
  let last = activity();
  let timer = null;
  const look = () => {
    timer = null;
    if (isClosed()) return;
    const now = activity();
    if (now !== last) last = now;
    else signal(proc, signals[Math.min(step++, signals.length - 1)]);
    timer = setTimer(look, patienceMs);
  };
  timer = setTimer(look, patienceMs);
  return () => { if (timer) clearTimer(timer); timer = null; };
}

module.exports = { ownGroup, signalTree, insistOnStop };
