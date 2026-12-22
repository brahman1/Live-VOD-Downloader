'use strict';

const fs = require('fs');
const path = require('path');

/**
 * The finished file's path among yt-dlp's standard output ("--print after_move:filepath").
 *
 * It is a line of its own, but not always a read of its own: a small file is over before the
 * first read, and its path then comes together with the lines printed before it. Taking the
 * whole read for the path lost it, and the download ended as "invalid output" with its file
 * complete on disk.
 *
 * @returns {{ moved: string | null, rest: string }} the path, and the output without its line
 */
function movedPath(output, { exists = fs.existsSync } = {}) {
  const lines = String(output || '').split(/\r?\n/);
  let moved = null;
  const rest = lines.filter((line) => {
    const text = line.trim();
    // yt-dlp's own messages start with a bracket; a path it moved a file to is absolute.
    if (!text || text.startsWith('[') || !path.isAbsolute(text) || !exists(text)) return true;
    moved = text;
    return false;
  });
  return { moved, rest: rest.join('\n') };
}

module.exports = { movedPath };
