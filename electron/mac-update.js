'use strict';

// macOS update, after the disk image passed its SHA-256 check:
// 1. the image is opened (hidden, read-only) and its Aval.app checked: signed by Aval's own Apple
//    developer team, under Aval's identifier, notarized, and of the version that was announced
//    (an older Aval, signed too, would bring its old flaws back);
// 2. it is copied next to the running app (same disk, so the swap is a rename) and checked again;
// 3. once the app has quit, a small shell script checks the copy a last time, swaps the two and
//    starts the new one.
// The checksum comes from the same release as the image: the signature is what tells a genuine
// update from a tampered release. An image that fails a check is REFUSED and must not be shown to
// the user. When the image is good but cannot be installed from here (folder not writable, unsigned
// test build), the error has `imageChecked`: the caller opens it in the Finder, for the usual drag.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

/** Runs a system tool; resolves with what it printed (codesign writes its details on stderr). */
const run = (command, args) => new Promise((resolve, reject) => {
  execFile(command, args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) { error.output = `${stdout || ''}${stderr || ''}`; reject(error); } else resolve(`${stdout || ''}${stderr || ''}`);
  });
});

const TEAM_ID = '85S9R3PNJT';
const APP_ID = 'com.brahim.liveandvoddownloader';
const APP_NAME = 'Aval.app';
// Evaluated by codesign itself. Its printed details are never parsed: they include the app's path,
// so a bundle with a line break in its name could pretend to be from any team.
const REQUIREMENT = `anchor apple generic and certificate leaf[subject.OU] = "${TEAM_ID}" and identifier "${APP_ID}"`;

const verifyArgs = (bundle) => ['--verify', '--deep', '--strict', `-R=${REQUIREMENT}`, bundle];

/** True when this bundle is Aval, signed by its own team and intact. */
const isOwnApp = (bundle, runFn = run) => runFn('/usr/bin/codesign', verifyArgs(bundle)).then(() => true, () => false);

/** The running .app bundle, from the executable's path (…/Aval.app/Contents/MacOS/Aval). */
function currentBundle(execPath = process.execPath) {
  const marker = '.app/Contents/MacOS/';
  const index = execPath.indexOf(marker);
  return index < 0 ? null : execPath.slice(0, index + 4);
}

/** An error raised once the image is known to be genuine: it may be opened in the Finder. */
const checkedError = (message) => Object.assign(new Error(message), { imageChecked: true });

/** Throws unless the bundle is Aval's, notarized, and of this version. */
async function checkApp(bundle, version, runFn) {
  if (!fs.lstatSync(bundle).isDirectory()) throw new Error('NOT_A_BUNDLE_IN_IMAGE');
  if (!await isOwnApp(bundle, runFn)) throw new Error('OTHER_DEVELOPER');
  // Notarized and accepted, as if the user had opened it.
  await runFn('/usr/sbin/spctl', ['--assess', '--type', 'execute', bundle]);
  // Read after the signature check, which covers Info.plist.
  const found = (await runFn('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')])).trim();
  if (!version || found !== version) throw new Error(`OTHER_VERSION (${found.slice(0, 40)})`);
}

// The images this process has open right now: those are never closed as leftovers.
const openMounts = new Set();

/**
 * An update that was cut short (the app quit before the end) leaves its image open, hidden, until
 * the Mac restarts. It is closed before the next try. Only folders this module names are touched.
 */
async function closeLeftovers(tmpDir, runFn) {
  let names = [];
  try { names = fs.readdirSync(tmpDir); } catch (_) { return; }
  for (const name of names) {
    const leftover = path.join(tmpDir, name);
    if (!name.startsWith('aval-dmg-') || openMounts.has(leftover)) continue;
    await runFn('/usr/bin/hdiutil', ['detach', leftover, '-force', '-quiet']).catch(() => {});
    try { fs.rmdirSync(leftover); } catch (_) { /* not empty: not ours to delete */ }
  }
}

/** Checks the new app inside the disk image and copies it next to the running one. */
async function stageUpdate({ dmg, version, appPath = currentBundle(), runFn = run, tmpDir = os.tmpdir() }) {
  await closeLeftovers(tmpDir, runFn);
  const mount = fs.mkdtempSync(path.join(tmpDir, 'aval-dmg-'));
  openMounts.add(mount);
  try {
    await runFn('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount]);
    const source = path.join(mount, APP_NAME);
    if (!fs.existsSync(source)) throw new Error('NO_APP_IN_IMAGE');
    await checkApp(source, version, runFn);

    // The image is genuine. From here on, a failure leaves the usual drag as a way out.
    if (!appPath) throw checkedError('NOT_A_BUNDLE');
    // A standard account cannot replace an app in /Applications.
    try { fs.accessSync(path.dirname(appPath), fs.constants.W_OK); } catch (_) { throw checkedError('FOLDER_NOT_WRITABLE'); }
    if (!await isOwnApp(appPath, runFn)) throw checkedError('UNSIGNED_APP');
    const staged = path.join(path.dirname(appPath), `.${path.basename(appPath, '.app')}-update.app`);
    try {
      fs.rmSync(staged, { recursive: true, force: true });
      await runFn('/usr/bin/ditto', [source, staged]);
      // The folder is open to every administrator of this Mac: the copy is checked too.
      if (!await isOwnApp(staged, runFn)) throw new Error('COPY_NOT_INTACT');
    } catch (error) {
      try { fs.rmSync(staged, { recursive: true, force: true }); } catch (_) { /* never used: the swap checks it */ }
      throw checkedError(error.message);
    }
    return { appPath, staged };
  } finally {
    await runFn('/usr/bin/hdiutil', ['detach', mount, '-quiet'])
      .catch(() => runFn('/usr/bin/hdiutil', ['detach', mount, '-force', '-quiet']).catch(() => {}));
    try { fs.rmdirSync(mount); } catch (_) { /* still busy: the system cleans it */ }
    openMounts.delete(mount);
  }
}

// Waits for the app to quit, checks the copy a last time (it may have waited there), swaps the
// bundles, starts the new one. If the check or the swap fails, the old app stays or is put back,
// so there is always an Aval to open. The text is constant: paths only come in as arguments.
const SWAP_SCRIPT = [
  'while kill -0 "$1" 2>/dev/null; do /bin/sleep 0.2; done',
  'old="$2.old.$$"',
  'if ! "$5" --verify --deep --strict "-R=$6" "$3"; then /bin/rm -rf "$3"',
  'elif /bin/mv "$2" "$old" && /bin/mv "$3" "$2"; then /bin/rm -rf "$old"; else [ -d "$old" ] && [ ! -d "$2" ] && /bin/mv "$old" "$2"; /bin/rm -rf "$3"; fi',
  '"$4" "$2"',
].join('\n');

/** Starts the swap, which waits in the background for this app to quit. */
function scheduleSwap({ appPath, staged, pid = process.pid, spawnFn = spawn, opener = '/usr/bin/open', codesign = '/usr/bin/codesign' }) {
  const child = spawnFn('/bin/sh', ['-c', SWAP_SCRIPT, 'aval-update', String(pid), appPath, staged, opener, codesign, REQUIREMENT], { detached: true, stdio: 'ignore' });
  child.unref();
}

module.exports = { stageUpdate, scheduleSwap, currentBundle, isOwnApp, run, SWAP_SCRIPT, REQUIREMENT, TEAM_ID };
