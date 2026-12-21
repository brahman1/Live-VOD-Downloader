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

module.exports = { ownGroup, signalTree };
