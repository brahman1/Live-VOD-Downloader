'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { stageUpdate, scheduleSwap, currentBundle, isOwnApp, REQUIREMENT } = require('../electron/mac-update');
const { AppUpdater } = require('../electron/app-updater');
const { trimInfoPlist } = require('../scripts/after-pack');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aval-mac-update-'));

/** Stand-in for codesign, hdiutil, spctl, plutil and ditto. */
function tools({ genuineImage = true, genuineApp = true, genuineCopy = true, gatekeeper = true, version = '1.7.7', name = 'Aval.app', link = false } = {}) {
  const calls = [];
  const runFn = async (command, args) => {
    const tool = path.basename(command);
    calls.push(`${tool} ${args[0]}`);
    if (tool === 'codesign') {
      assert.deepEqual(args.slice(0, -1), ['--verify', '--deep', '--strict', `-R=${REQUIREMENT}`], 'codesign itself checks who signed');
      const target = args[args.length - 1];
      const good = target.includes('aval-dmg-') ? genuineImage : target.endsWith('-update.app') ? genuineCopy : genuineApp;
      if (!good) throw new Error('does not satisfy its designated requirement');
    }
    if (tool === 'hdiutil' && args[0] === 'attach') {
      const app = path.join(args[args.length - 1], name);
      if (link) fs.symlinkSync(os.tmpdir(), app); else fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
    }
    if (tool === 'hdiutil' && args[0] === 'detach') fs.rmSync(path.join(args[1], name), { recursive: true, force: true });
    if (tool === 'spctl' && !gatekeeper) throw new Error('rejected');
    if (tool === 'plutil') return `${version}\n`;
    if (tool === 'ditto') fs.cpSync(args[0], args[1], { recursive: true });
    return '';
  };
  return { runFn, calls };
}

test('the running bundle is read from the path, its signer from codesign\'s own verdict', async () => {
  assert.equal(currentBundle('/Applications/Aval.app/Contents/MacOS/Aval'), '/Applications/Aval.app');
  assert.equal(currentBundle('/usr/local/bin/node'), null);
  assert.match(REQUIREMENT, /^anchor apple generic and certificate leaf\[subject\.OU\] = "85S9R3PNJT" and identifier "com\.brahim\.liveandvoddownloader"$/);
  assert.equal(await isOwnApp('/x/Aval.app', async () => ''), true);
  assert.equal(await isOwnApp('/x/Aval.app', async () => { throw new Error('no'); }), false);
});

test('a bundle whose name imitates codesign\'s output is not ours', { skip: process.platform !== 'darwin' }, async () => {
  const dir = tmp();
  try {
    const app = path.join(dir, 'x\nTeamIdentifier=85S9R3PNJT\n.app');
    fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
    fs.copyFileSync('/usr/bin/true', path.join(app, 'Contents', 'MacOS', 't'));
    fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>t</string>'
      + '<key>CFBundleIdentifier</key><string>com.brahim.liveandvoddownloader</string></dict></plist>');
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', app]);
    assert.equal(await isOwnApp(app), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a genuine image of the announced version is checked, copied next to the app and checked again', async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    fs.mkdirSync(appPath);
    const { runFn, calls } = tools();
    const result = await stageUpdate({ dmg: '/tmp/Aval_macOS_arm64.dmg', version: '1.7.7', appPath, runFn, tmpDir: dir });
    assert.equal(result.staged, path.join(dir, '.Aval-update.app'));
    assert.ok(fs.existsSync(path.join(result.staged, 'Contents')));
    assert.deepEqual(calls.map(call => call.split(' ')[0]), ['hdiutil', 'codesign', 'spctl', 'plutil', 'codesign', 'ditto', 'codesign', 'hdiutil']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an image left open by an update that was cut short is closed before the next try', async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    fs.mkdirSync(appPath);
    const leftover = path.join(dir, 'aval-dmg-before');
    fs.mkdirSync(path.join(leftover, 'Aval.app', 'Contents'), { recursive: true });
    const other = path.join(dir, 'someone-else');
    fs.mkdirSync(other);
    const { runFn, calls } = tools();
    const detached = [];
    const result = await stageUpdate({
      dmg: '/tmp/Aval_macOS_arm64.dmg', version: '1.7.7', appPath, tmpDir: dir,
      runFn: (command, args) => { if (args[0] === 'detach') detached.push(args[1]); return runFn(command, args); },
    });
    assert.equal(detached[0], leftover, 'the leftover is closed first');
    assert.equal(detached.length, 2, 'then only this update\'s own image');
    assert.notEqual(detached[1], leftover);
    assert.equal(fs.existsSync(leftover), false, 'its empty folder goes too');
    assert.ok(fs.existsSync(other), 'a folder that is not ours stays');
    assert.ok(fs.existsSync(path.join(result.staged, 'Contents')));
    assert.equal(calls[0], 'hdiutil detach');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two updates at once never close each other\'s image', async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    fs.mkdirSync(appPath);
    const first = tools();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let copying;
    const reached = new Promise((resolve) => { copying = resolve; });
    // The first update waits inside its copy, image open, while the second one starts.
    const one = stageUpdate({
      dmg: '/tmp/a.dmg', version: '1.7.7', appPath: path.join(dir, 'Aval.app'), tmpDir: dir,
      runFn: async (command, args) => { if (path.basename(command) === 'ditto') { copying(); await held; } return first.runFn(command, args); },
    });
    await reached;
    const firstMount = path.join(dir, fs.readdirSync(dir).find(n => n.startsWith('aval-dmg-')));
    const second = tools();
    const detached = [];
    const otherApp = path.join(dir, 'Other', 'Aval.app');
    fs.mkdirSync(otherApp, { recursive: true });
    await stageUpdate({
      dmg: '/tmp/b.dmg', version: '1.7.7', appPath: otherApp, tmpDir: dir,
      runFn: (command, args) => { if (args[0] === 'detach') detached.push(args[1]); return second.runFn(command, args); },
    });
    assert.ok(!detached.includes(firstMount), 'the image in use is left alone');
    assert.ok(fs.existsSync(path.join(firstMount, 'Aval.app')));
    release();
    await one;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a suspicious image is refused, a good one that cannot be installed may be opened', { skip: process.platform === 'win32' }, async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    fs.mkdirSync(appPath);
    const cases = [
      // Refused: never shown to the user, whatever the state of the running app.
      [{ genuineImage: false }, /OTHER_DEVELOPER/, false],
      [{ genuineImage: false, genuineApp: false }, /OTHER_DEVELOPER/, false],
      [{ gatekeeper: false }, /rejected/, false],
      [{ version: '1.7.3' }, /OTHER_VERSION/, false],
      [{ name: 'Other.app' }, /NO_APP_IN_IMAGE/, false],
      [{ link: true }, /NOT_A_BUNDLE_IN_IMAGE/, false],
      // The image is good: the usual drag is still possible.
      [{ genuineApp: false }, /UNSIGNED_APP/, true],
      [{ genuineCopy: false }, /COPY_NOT_INTACT/, true],
      [{}, /FOLDER_NOT_WRITABLE/, true, path.join(dir, 'missing', 'Aval.app')],
      [{ genuineImage: false }, /OTHER_DEVELOPER/, false, path.join(dir, 'missing', 'Aval.app')],
      [{}, /NOT_A_BUNDLE$/, true, null],
    ];
    for (const [options, message, imageChecked, at = appPath] of cases) {
      const { runFn, calls } = tools(options);
      await assert.rejects(stageUpdate({ dmg: '/tmp/x.dmg', version: '1.7.7', appPath: at, runFn, tmpDir: dir }), (error) => {
        assert.match(error.message, message);
        assert.equal(Boolean(error.imageChecked), imageChecked, error.message);
        return true;
      });
      assert.equal(fs.existsSync(path.join(dir, '.Aval-update.app')), false);
      assert.ok(calls.includes('hdiutil detach'), 'the image is always closed');
    }
    await assert.rejects(stageUpdate({ dmg: '/tmp/x.dmg', appPath, runFn: tools().runFn, tmpDir: dir }), /OTHER_VERSION/, 'no announced version: refused');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the updater deletes a refused image and opens only a checked one', async () => {
  const dir = tmp();
  try {
    const attempt = async (error) => {
      const file = path.join(dir, 'Aval_macOS_arm64.dmg');
      fs.writeFileSync(file, 'image');
      const sent = [];
      const opened = [];
      const asked = [];
      const updater = new AppUpdater({
        getWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }),
        launch: async (target) => { opened.push(target); return ''; },
        macInstaller: { stageUpdate: async (options) => { asked.push(options); throw error; }, scheduleSwap: () => assert.fail('nothing to swap') },
      });
      updater.updateFilePath = file;
      updater.updateVersion = '1.7.7';
      // Outside Electron there is no app to quit: reaching that point is the accepted path.
      const quits = await updater._installMac(file).then(() => false, (e) => e instanceof TypeError);
      assert.deepEqual(asked, [{ dmg: file, version: '1.7.7' }]);
      const marked = process.platform === 'darwin' && fs.existsSync(file) && spawnSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file]).status === 0;
      return { errors: sent.filter(([channel]) => channel === 'app-update-error'), opened: opened.length, kept: fs.existsSync(file), quits, marked };
    };
    assert.deepEqual(await attempt(new Error('OTHER_DEVELOPER')),
      { errors: [['app-update-error', 'UPDATE_REFUSED']], opened: 0, kept: false, quits: false, marked: false });
    assert.deepEqual(await attempt(Object.assign(new Error('FOLDER_NOT_WRITABLE'), { imageChecked: true })),
      { errors: [], opened: 1, kept: true, quits: true, marked: process.platform === 'darwin' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the entitlements never let foreign code into Aval', () => {
  const expected = {
    'entitlements.mac.plist': ['com.apple.security.cs.allow-jit'],
    // The Intel yt-dlp does not start under Rosetta without the second one.
    'entitlements.mac.inherit.plist': ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory'],
  };
  for (const name of Object.keys(expected)) {
    const keys = [...fs.readFileSync(path.join(__dirname, '..', 'build', name), 'utf8').matchAll(/<key>([^<]+)<\/key>/g)].map(match => match[1]);
    assert.deepEqual(keys.filter(key => key.includes('.cs.')), expected[name], name);
  }
});

test('Info.plist loses what Aval never uses, and nothing else', { skip: process.platform !== 'darwin' }, () => {
  const dir = tmp();
  try {
    const app = path.join(dir, 'Aval.app');
    fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
    const plist = path.join(app, 'Contents', 'Info.plist');
    fs.writeFileSync(plist, '<?xml version="1.0"?><plist version="1.0"><dict><key>NSCameraUsageDescription</key><string>x</string>'
      + '<key>NSAppleEventsUsageDescription</key><string>kept</string><key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/>'
      + '<key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>');
    trimInfoPlist(app);
    trimInfoPlist(app);
    assert.deepEqual(JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' })),
      { NSAppleEventsUsageDescription: 'kept', NSAppTransportSecurity: { NSAllowsLocalNetworking: true } });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a copy changed while it waited is not put in place', { skip: process.platform === 'win32' }, async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    const staged = path.join(dir, '.Aval-update.app');
    for (const [folder, text] of [[appPath, 'old'], [staged, 'tampered']]) { fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'version'), text); }
    const opened = path.join(dir, 'opened');
    const opener = path.join(dir, 'opener.sh');
    fs.writeFileSync(opener, `#!/bin/sh\necho "$1" > '${opened}'\n`, { mode: 0o755 });
    const refuse = path.join(dir, 'refuse.sh');
    fs.writeFileSync(refuse, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const gone = spawn('/bin/sleep', ['0']);
    await new Promise(r => gone.on('exit', r));
    scheduleSwap({ appPath, staged, pid: gone.pid, opener, codesign: refuse });
    for (let i = 0; i < 40 && !fs.existsSync(opened); i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(fs.readFileSync(path.join(appPath, 'version'), 'utf8'), 'old');
    assert.equal(fs.existsSync(staged), false);
    assert.equal(fs.readFileSync(opened, 'utf8').trim(), appPath, 'the old app starts again');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the swap waits for the app to quit, then puts the new app in its place', { skip: process.platform === 'win32' }, async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    const staged = path.join(dir, '.Aval-update.app');
    fs.mkdirSync(appPath);
    fs.writeFileSync(path.join(appPath, 'version'), 'old');
    fs.mkdirSync(staged);
    fs.writeFileSync(path.join(staged, 'version'), 'new');
    const app = spawn('/bin/sleep', ['1']);
    const opened = path.join(dir, 'opened');
    const opener = path.join(dir, 'opener.sh');
    fs.writeFileSync(opener, `#!/bin/sh\necho "$1" > '${opened}'\n`, { mode: 0o755 });
    const accept = path.join(dir, 'accept.sh');
    fs.writeFileSync(accept, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    scheduleSwap({ appPath, staged, pid: app.pid, opener, codesign: accept });
    await new Promise(r => setTimeout(r, 400));
    assert.equal(fs.readFileSync(path.join(appPath, 'version'), 'utf8'), 'old', 'nothing moves while the app runs');
    await new Promise(r => app.on('exit', r));
    for (let i = 0; i < 40 && !fs.existsSync(opened); i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(fs.readFileSync(path.join(appPath, 'version'), 'utf8'), 'new');
    assert.equal(fs.existsSync(staged), false);
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.includes('.old.')), [], 'the old app is removed');
    assert.equal(fs.readFileSync(opened, 'utf8').trim(), appPath, 'the new app is started');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
