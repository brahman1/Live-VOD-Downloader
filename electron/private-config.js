'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Options that must not show on a command line (cookies): on Mac and Linux any account on
 * the computer can read another process's arguments. They go in a yt-dlp config file in a
 * new folder only this user can open, given with --config-locations (still read under
 * --ignore-config), and the folder is removed when the run ends.
 */

/** One argument quoted for yt-dlp's config parser (POSIX shell rules). */
function quote(arg) {
  return `'${String(arg).replace(/'/g, `'"'"'`)}'`;
}

/** The config file text for these arguments, one option per line. */
function configText(args) {
  const lines = [];
  for (let i = 0; i < args.length; i++) {
    const option = args[i];
    if (!/^--[a-z][a-z0-9-]*$/.test(option)) throw new Error(`not an option: ${option}`);
    const value = args[i + 1];
    if (value !== undefined && !String(value).startsWith('--')) {
      if (/[\r\n]/.test(value)) throw new Error('a value cannot span lines');
      lines.push(`${option} ${quote(value)}`);
      i += 1;
    } else {
      lines.push(option);
    }
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Writes the arguments to a private file. Returns the arguments to put on the command line
 * instead, and `dispose` to call when the process has ended (safe to call twice).
 */
function privateArgs(args, baseDir = os.tmpdir()) {
  if (!args.length) return { args: [], dispose: () => {} };
  fs.mkdirSync(baseDir, { recursive: true });
  const dir = fs.mkdtempSync(path.join(baseDir, 'aval-run-'));
  const file = path.join(dir, 'private.conf');
  fs.writeFileSync(file, configText(args), { mode: 0o600, flag: 'wx' });
  let gone = false;
  const dispose = () => {
    if (gone) return;
    gone = true;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* already removed */ }
  };
  return { args: ['--config-locations', file], dispose };
}

module.exports = { privateArgs, configText, quote };
