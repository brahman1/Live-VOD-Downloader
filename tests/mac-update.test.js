'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { stageUpdate, scheduleSwap, currentBundle, teamOf } = require('../electron/mac-update');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aval-mac-update-'));
const SIGNED = (team) => `Executable=/x\nIdentifier=com.brahim.liveandvoddownloader\nTeamIdentifier=${team}\n`;

/** Stand-in for codesign, hdiutil, spctl and ditto: `newTeam` signs the app in the image. */
function tools({ currentTeam = 'ABCDE12345', newTeam = 'ABCDE12345', gatekeeper = true } = {}) {
  const calls = [];
  const runFn = async (command, args) => {
    calls.push([path.basename(command), args[0]]);
    if (command.endsWith('codesign') && args[0] === '-dv') {
      const team = args[1].includes('aval-dmg-') ? newTeam : currentTeam;
      if (!team) throw Object.assign(new Error('not signed'), { output: 'code object is not signed at all' });
      return SIGNED(team);
    }
    if (command.endsWith('hdiutil') && args[0] === 'attach') fs.mkdirSync(path.join(args[args.length - 1], 'Aval.app', 'Contents'), { recursive: true });
    if (command.endsWith('spctl') && !gatekeeper) throw new Error('rejected');
    if (command.endsWith('ditto')) fs.cpSync(args[0], args[1], { recursive: true });
    return '';
  };
  return { runFn, calls };
}

test('the running bundle and the signing team are read from what macOS says', () => {
  assert.equal(currentBundle('/Applications/Aval.app/Contents/MacOS/Aval'), '/Applications/Aval.app');
  assert.equal(currentBundle('/usr/local/bin/node'), null);
  assert.equal(teamOf(SIGNED('85S9R3PNJT')), '85S9R3PNJT');
  assert.equal(teamOf('TeamIdentifier=not set'), null);
});

test('an image signed by the same team is checked and staged next to the app', async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    fs.mkdirSync(appPath);
    const { runFn, calls } = tools();
    const result = await stageUpdate({ dmg: '/tmp/Aval_macOS_arm64.dmg', appPath, runFn, tmpDir: dir });
    assert.equal(result.staged, path.join(dir, '.Aval-update.app'));
    assert.ok(fs.existsSync(path.join(result.staged, 'Contents')));
    assert.deepEqual(calls.map(([tool, first]) => `${tool} ${first}`), [
      'codesign -dv', 'hdiutil attach', 'codesign --verify', 'codesign -dv', 'spctl --assess', 'ditto ' + calls[5][1], 'hdiutil detach',
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('another signer, a refusal by Gatekeeper or an unsigned app: nothing is staged', async () => {
  const dir = tmp();
  try {
    const appPath = path.join(dir, 'Aval.app');
    fs.mkdirSync(appPath);
    const cases = [
      [{ newTeam: 'ZZZZZ99999' }, /OTHER_DEVELOPER/],
      [{ gatekeeper: false }, /rejected/],
      [{ currentTeam: null }, /UNSIGNED_APP/],
    ];
    await assert.rejects(stageUpdate({ dmg: '/tmp/x.dmg', appPath: path.join(dir, 'missing', 'Aval.app'), runFn: tools().runFn, tmpDir: dir }), /FOLDER_NOT_WRITABLE/);
    for (const [options, error] of cases) {
      const { runFn, calls } = tools(options);
      await assert.rejects(stageUpdate({ dmg: '/tmp/x.dmg', appPath, runFn, tmpDir: dir }), error);
      assert.equal(fs.existsSync(path.join(dir, '.Aval-update.app')), false);
      if (options.currentTeam !== null) assert.ok(calls.some(([tool, first]) => tool === 'hdiutil' && first === 'detach'), 'the image is always closed');
    }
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
    scheduleSwap({ appPath, staged, pid: app.pid, opener });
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
