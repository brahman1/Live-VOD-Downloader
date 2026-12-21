'use strict';

// macOS update, after the disk image passed its SHA-256 check:
// 1. the image is opened (hidden, read-only) and its Aval.app checked: signature intact, same
//    Apple developer team as the running app, accepted by Gatekeeper (notarized);
// 2. it is copied next to the running app (same disk, so the swap is a rename);
// 3. once the app has quit, a small shell script swaps the two and starts the new one.
// A build without a team (unsigned test build) is never replaced this way. Any failure is
// thrown: the caller then opens the disk image in the Finder, for the usual drag.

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

const teamOf = (codesignDetails) => (/^TeamIdentifier=([A-Z0-9]{10})$/m.exec(String(codesignDetails || '')) || [])[1] || null;

/** The running .app bundle, from the executable's path (…/Aval.app/Contents/MacOS/Aval). */
function currentBundle(execPath = process.execPath) {
  const marker = '.app/Contents/MacOS/';
  const index = execPath.indexOf(marker);
  return index < 0 ? null : execPath.slice(0, index + 4);
}

/** Checks the new app inside the disk image and copies it next to the running one. */
async function stageUpdate({ dmg, appPath = currentBundle(), runFn = run, tmpDir = os.tmpdir() }) {
  if (!appPath) throw new Error('NOT_A_BUNDLE');
  // A standard account cannot replace an app in /Applications: the disk image is opened instead.
  try { fs.accessSync(path.dirname(appPath), fs.constants.W_OK); } catch (_) { throw new Error('FOLDER_NOT_WRITABLE'); }
  const currentTeam = teamOf(await runFn('/usr/bin/codesign', ['-dv', appPath]).catch(error => error.output));
  if (!currentTeam) throw new Error('UNSIGNED_APP');

  const mount = fs.mkdtempSync(path.join(tmpDir, 'aval-dmg-'));
  await runFn('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount]);
  try {
    const name = fs.readdirSync(mount).find(entry => entry.endsWith('.app'));
    if (!name) throw new Error('NO_APP_IN_IMAGE');
    const source = path.join(mount, name);
    await runFn('/usr/bin/codesign', ['--verify', '--deep', '--strict', source]);
    const newTeam = teamOf(await runFn('/usr/bin/codesign', ['-dv', source]));
    if (newTeam !== currentTeam) throw new Error('OTHER_DEVELOPER');
    // Notarized and accepted, as if the user had opened it.
    await runFn('/usr/sbin/spctl', ['--assess', '--type', 'execute', source]);
    const staged = path.join(path.dirname(appPath), `.${path.basename(appPath, '.app')}-update.app`);
    fs.rmSync(staged, { recursive: true, force: true });
    await runFn('/usr/bin/ditto', [source, staged]);
    return { appPath, staged };
  } finally {
    await runFn('/usr/bin/hdiutil', ['detach', mount, '-quiet'])
      .catch(() => runFn('/usr/bin/hdiutil', ['detach', mount, '-force', '-quiet']).catch(() => {}));
    try { fs.rmdirSync(mount); } catch (_) { /* still busy: the system cleans it */ }
  }
}

// Waits for the app to quit, swaps the bundles, starts the new one. If the swap fails half-way
// the old app is put back, so there is always an Aval to open.
const SWAP_SCRIPT = [
  'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done',
  'old="$2.old.$$"',
  'if mv "$2" "$old" && mv "$3" "$2"; then rm -rf "$old"; else [ -d "$old" ] && [ ! -d "$2" ] && mv "$old" "$2"; rm -rf "$3"; fi',
  '"$4" "$2"',
].join('\n');

/** Starts the swap, which waits in the background for this app to quit. */
function scheduleSwap({ appPath, staged, pid = process.pid, spawnFn = spawn, opener = '/usr/bin/open' }) {
  const child = spawnFn('/bin/sh', ['-c', SWAP_SCRIPT, 'aval-update', String(pid), appPath, staged, opener], { detached: true, stdio: 'ignore' });
  child.unref();
}

module.exports = { stageUpdate, scheduleSwap, currentBundle, teamOf, run, SWAP_SCRIPT };
