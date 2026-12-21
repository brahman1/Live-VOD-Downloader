'use strict';

// Linux: what Windows and macOS do through their own APIs and Electron cannot do here.
// - Start with the computer: an XDG autostart entry (~/.config/autostart), the place every
//   desktop (GNOME, KDE, Xfce, Cinnamon...) reads; Electron's login items do nothing on Linux.
// - Updates: an AppImage is one file the user owns, so the new one replaces it and starts;
//   a .deb is installed by the system's software installer (it asks for the password).

const fs = require('fs');
const os = require('os');
const path = require('path');

const AUTOSTART_FILE = 'aval.desktop';

/** How this copy was installed: 'appimage' (one file), 'deb' (system package) or null (not Linux). */
function linuxPackageKind(platform = process.platform, env = process.env) {
  if (platform !== 'linux') return null;
  return env.APPIMAGE ? 'appimage' : 'deb';
}

/** The program a desktop entry starts: the AppImage itself, not its temporary mount. */
function launchPath(env = process.env, execPath = process.execPath) {
  return env.APPIMAGE || execPath;
}

/** One argument of a desktop entry's Exec line, quoted as the specification asks. */
function execArg(value) {
  const text = String(value);
  if (!/[\s"'\\$`<>~|&;*?#()]/.test(text)) return text;
  return `"${text.replace(/["`$\\]/g, '\\$&')}"`;
}

function autostartPath(env = process.env, home = os.homedir()) {
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(config, 'autostart', AUTOSTART_FILE);
}

function autostartEntry({ program, args = [] }) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Aval',
    'Comment=Download manager for lives, videos, files and torrents',
    `Exec=${[program, ...args].map(execArg).join(' ')}`,
    'Icon=aval',
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

/** Writes or removes the autostart entry; untouched when it already says the same. */
function setAutostart(enabled, { args = [], env = process.env, home = os.homedir(), execPath = process.execPath } = {}) {
  const file = autostartPath(env, home);
  if (!enabled) {
    fs.rmSync(file, { force: true });
    return false;
  }
  const content = autostartEntry({ program: launchPath(env, execPath), args });
  try { if (fs.readFileSync(file, 'utf8') === content) return true; } catch (_) { /* new */ }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return true;
}

/**
 * Puts the downloaded AppImage in place of the running one: copied next to it first, then
 * renamed over it (one step, never a half-written file). The running app keeps its own copy
 * open until it quits. Throws when the folder is not the user's to write.
 */
function replaceAppImage(downloaded, target) {
  if (!target) throw new Error('Not running from an AppImage');
  const staged = path.join(path.dirname(target), `.${path.basename(target)}.update-${process.pid}`);
  try {
    fs.copyFileSync(downloaded, staged);
    fs.chmodSync(staged, 0o755);
    fs.renameSync(staged, target);
  } catch (error) {
    fs.rmSync(staged, { force: true });
    throw error;
  }
  return target;
}

module.exports = {
  AUTOSTART_FILE, linuxPackageKind, launchPath, execArg, autostartPath, autostartEntry, setAutostart, replaceAppImage,
};
