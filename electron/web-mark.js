'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const crypto = require('crypto');
const os = require('os');

/**
 * Downloaded files carry the system's "came from the internet" mark, as browsers do:
 * Windows then runs SmartScreen and Office Protected View on them, and macOS runs Gatekeeper
 * on apps and scripts. Without it a downloaded "invoice.pdf.lnk" or ".command" opened from
 * Aval runs with no warning at all. Linux has no such mark.
 */

// Files that run something when opened (Windows, macOS, Linux desktops).
const RISKY = new Set([
  'exe', 'msi', 'msix', 'msp', 'com', 'scr', 'pif', 'cpl', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe',
  'js', 'jse', 'wsf', 'wsh', 'hta', 'lnk', 'url', 'scf', 'reg', 'inf', 'jar', 'appref-ms', 'application',
  'msc', 'library-ms', 'search-ms', 'settingcontent-ms', 'iso', 'img', 'vhd', 'vhdx',
  'app', 'command', 'terminal', 'tool', 'pkg', 'mpkg', 'dmg', 'workflow', 'scpt', 'applescript',
  'sh', 'bash', 'zsh', 'run', 'bin', 'desktop', 'appimage', 'deb', 'rpm', 'py', 'pl', 'rb',
]);

const MAX_FILES = 2000;

/** True for a file that starts a program when it is opened. */
function isRisky(file) {
  const ext = path.extname(String(file || '')).slice(1).toLowerCase();
  return RISKY.has(ext);
}

/** The address without what may hold a token (query, fragment, credentials). */
function plainAddress(url) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:', 'ftp:'].includes(parsed.protocol)) return '';
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return '';
  }
}

/** Windows' Zone.Identifier text: zone 3 is "Internet". */
function zoneIdentifier({ url, referrer } = {}) {
  const lines = ['[ZoneTransfer]', 'ZoneId=3'];
  const ref = plainAddress(referrer);
  const host = plainAddress(url);
  if (ref) lines.push(`ReferrerUrl=${ref}`);
  if (host) lines.push(`HostUrl=${host}`);
  return `${lines.join('\r\n')}\r\n`;
}

/** The value of macOS' com.apple.quarantine attribute (as browsers write it). */
function quarantineValue(now = Date.now(), id = crypto.randomUUID().toUpperCase()) {
  return `0081;${Math.floor(now / 1000).toString(16)};Aval;${id}`;
}

/** Every file under `target` (itself when it is a file), symlinks left out. */
function filesUnder(target, limit = MAX_FILES) {
  const found = [];
  const walk = (current) => {
    if (found.length >= limit) return;
    let stat;
    try { stat = fs.lstatSync(current); } catch { return; }
    if (stat.isSymbolicLink()) return;
    if (stat.isFile()) { found.push(current); return; }
    if (!stat.isDirectory()) return;
    let names = [];
    try { names = fs.readdirSync(current); } catch { return; }
    for (const name of names) walk(path.join(current, name));
  };
  walk(target);
  return found;
}

function run(command, args) {
  return new Promise((resolve) => execFile(command, args, { windowsHide: true }, (error) => resolve(!error)));
}

/** True when `target` is one of `roots` or a folder holding one (the downloads folder itself). */
function coversRoot(target, roots) {
  const norm = (dir) => path.resolve(dir).replace(/[\\/]+$/, '').toLowerCase();
  const own = norm(target);
  return roots.filter(Boolean).some((root) => {
    const other = norm(root);
    return other === own || other.startsWith(own + path.sep) || other.startsWith(`${own}/`);
  }) || path.parse(path.resolve(target)).root.replace(/[\\/]+$/, '').toLowerCase() === own;
}

function alreadyMarked(target, platform) {
  if (platform === 'darwin') return run('/usr/bin/xattr', ['-p', 'com.apple.quarantine', target]);
  if (platform === 'win32') return Promise.resolve(fs.existsSync(`${target}:Zone.Identifier`));
  return Promise.resolve(false);
}

/**
 * Marks a finished download (a file, or a folder of files) as coming from the internet.
 * - roots: folders never marked as a whole (the downloads folder, home): a torrent named "."
 *   must not mark everything already there.
 * - keepExisting: leave a file that has a mark as it is (macOS keeps the user's "Open" choice in it).
 */
async function markFromInternet(target, source = {}, { platform = process.platform, roots = [], keepExisting = false } = {}) {
  if (!target) return 0;
  let stat;
  try { stat = fs.lstatSync(target); } catch { return 0; }
  if (stat.isSymbolicLink()) return 0;
  if (stat.isDirectory() && coversRoot(target, [...roots, os.homedir()])) return 0;
  if (keepExisting && await alreadyMarked(target, platform)) return 0;
  if (platform === 'darwin') {
    // -r also covers an .app bundle or a torrent's folder.
    return (await run('/usr/bin/xattr', ['-w', '-r', 'com.apple.quarantine', quarantineValue(), target])) ? 1 : 0;
  }
  if (platform !== 'win32') return 0;
  const text = zoneIdentifier(source);
  let marked = 0;
  for (const file of filesUnder(target)) {
    try {
      fs.writeFileSync(`${file}:Zone.Identifier`, text);
      marked++;
    } catch { /* FAT32/exFAT drives keep no alternate streams */ }
  }
  return marked;
}

module.exports = { coversRoot, markFromInternet, isRisky, zoneIdentifier, quarantineValue, plainAddress, filesUnder };
