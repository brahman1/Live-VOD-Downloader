'use strict';

const path = require('path');

/**
 * YouTube asks yt-dlp to solve JavaScript challenges; without a JavaScript runtime some
 * formats are missing and YouTube support is going away. The app's own executable is
 * Electron, which runs as Node when ELECTRON_RUN_AS_NODE is set: yt-dlp gets it as its
 * "node" runtime, so users need nothing else installed. Only yt-dlp processes get it;
 * a runtime already on the PC (Deno) stays enabled and is preferred by yt-dlp.
 */
const isYtDlp = (bin) => path.basename(String(bin || '')).toLowerCase().startsWith('yt-dlp');

function ytDlpProcess(bin, args, options = {}, execPath = process.execPath) {
  if (!isYtDlp(bin) || !execPath) return [args, options];
  return [
    [...args, '--js-runtimes', `node:${execPath}`],
    { ...options, env: { ...(options.env || process.env), ELECTRON_RUN_AS_NODE: '1' } },
  ];
}

module.exports = { ytDlpProcess, isYtDlp };
