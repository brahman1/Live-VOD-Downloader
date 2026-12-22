'use strict';

const path = require('path');

/**
 * Windows' own tools by their full path, never by name: a tool found by name is looked for in
 * the current folder first (through cmd.exe), so a "taskkill.exe" planted in the folder the
 * app was started from would run in its place.
 */
function winTool(name, env = process.env) {
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  return path.win32.join(root, 'System32', name);
}

module.exports = { winTool };
