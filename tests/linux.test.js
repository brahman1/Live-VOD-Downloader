'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const linux = require('../electron/linux-desktop');
const { pickAsset, installerName } = require('../electron/app-updater');
const { ytDlpBinName } = require('../electron/binaries');
const { caCertificateArgs } = require('../electron/aria2-engine');
const { installNativeHost, manifestFolders, HOST_NAME } = require('../electron/native-setup');
const { TrialClock } = require('../electron/license');
const { SimpleStore } = require('../electron/simple-store');
const { powerCommand } = require('../electron/desktop-integration');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aval-linux-'));

test('an AppImage or a .deb is told apart, Linux only', () => {
  assert.equal(linux.linuxPackageKind('linux', { APPIMAGE: '/home/a/Aval.AppImage' }), 'appimage');
  assert.equal(linux.linuxPackageKind('linux', {}), 'deb');
  assert.equal(linux.linuxPackageKind('win32', { APPIMAGE: '/x' }), null);
  assert.equal(linux.launchPath({ APPIMAGE: '/home/a/Aval.AppImage' }, '/tmp/.mount_x/aval'), '/home/a/Aval.AppImage', 'never the temporary mount');
  assert.equal(linux.launchPath({}, '/opt/Aval/aval'), '/opt/Aval/aval');
});

test('Linux updates offer the same kind of file, for this architecture only', () => {
  const assets = ['Aval_Setup.exe', 'Aval_macOS_x64.dmg', 'Aval_Linux_x86_64.AppImage', 'Aval_Linux_amd64.deb', 'Aval_Linux_arm64.deb']
    .flatMap(name => [{ name }, { name: `${name}.sha256` }]);
  const byName = (name) => assets.find(a => a.name === name);
  assert.deepEqual(pickAsset(assets, 'linux', 'x64', 'appimage'), { asset: byName('Aval_Linux_x86_64.AppImage'), checksum: byName('Aval_Linux_x86_64.AppImage.sha256') });
  assert.deepEqual(pickAsset(assets, 'linux', 'x64', 'deb'), { asset: byName('Aval_Linux_amd64.deb'), checksum: byName('Aval_Linux_amd64.deb.sha256') });
  assert.deepEqual(pickAsset(assets, 'linux', 'arm64', 'deb'), { asset: byName('Aval_Linux_arm64.deb'), checksum: byName('Aval_Linux_arm64.deb.sha256') });
  assert.deepEqual(pickAsset(assets, 'linux', 'arm64', 'appimage'), { asset: null, checksum: null }, 'never the x86_64 AppImage on ARM');
  assert.deepEqual(pickAsset([{ name: 'Aval_Linux.zip' }], 'linux', 'x64', 'appimage'), { asset: null, checksum: null });
  assert.equal(installerName('linux', 'x64', 'appimage'), 'Aval_Linux_x86_64.AppImage');
  assert.equal(installerName('linux', 'x64', 'deb'), 'Aval_Linux_amd64.deb');
});

test('the autostart entry starts the app hidden, quoted as desktops expect', () => {
  const home = tmp();
  try {
    const env = { APPIMAGE: '/home/me/My Apps/Aval_Linux_x86_64.AppImage' };
    assert.equal(linux.setAutostart(true, { args: ['--hidden'], env, home }), true);
    const file = path.join(home, '.config', 'autostart', 'aval.desktop');
    const entry = fs.readFileSync(file, 'utf8');
    assert.match(entry, /^\[Desktop Entry\]\n/);
    assert.match(entry, /\nExec="\/home\/me\/My Apps\/Aval_Linux_x86_64\.AppImage" --hidden\n/);
    const before = fs.statSync(file).mtimeMs;
    linux.setAutostart(true, { args: ['--hidden'], env, home });
    assert.equal(fs.statSync(file).mtimeMs, before, 'unchanged entry is not rewritten');
    linux.setAutostart(false, { env, home });
    assert.equal(fs.existsSync(file), false);
    linux.setAutostart(false, { env, home });
    assert.equal(linux.execArg('a"b$c'), '"a\\"b\\$c"');
    assert.equal(linux.execArg('/opt/Aval/aval'), '/opt/Aval/aval');
    assert.equal(linux.autostartPath({ XDG_CONFIG_HOME: '/x' }, home), path.join('/x', 'autostart', 'aval.desktop'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a new AppImage replaces the running one in one step', () => {
  const dir = tmp();
  try {
    const target = path.join(dir, 'Aval.AppImage');
    const downloaded = path.join(dir, 'new.AppImage');
    fs.writeFileSync(target, 'old');
    fs.writeFileSync(downloaded, 'new');
    linux.replaceAppImage(downloaded, target);
    assert.equal(fs.readFileSync(target, 'utf8'), 'new');
    if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o111, 0o111, 'runnable');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['Aval.AppImage', 'new.AppImage'], 'no staged copy left');
    assert.throws(() => linux.replaceAppImage(downloaded, ''), /Not running from an AppImage/);
    assert.throws(() => linux.replaceAppImage(path.join(dir, 'missing'), target));
    assert.equal(fs.readFileSync(target, 'utf8'), 'new', 'a failed copy leaves the app as it was');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Linux ships the standalone yt-dlp, not the one that needs Python', () => {
  assert.equal(ytDlpBinName('linux', 'x64'), 'yt-dlp_linux');
  assert.equal(ytDlpBinName('linux', 'arm64'), 'yt-dlp_linux_aarch64');
  assert.equal(ytDlpBinName('win32', 'x64'), 'yt-dlp.exe');
  assert.equal(ytDlpBinName('darwin', 'arm64'), 'yt-dlp_macos');
});

test("aria2 is given this distribution's certificates", () => {
  assert.deepEqual(caCertificateArgs('linux', file => file === '/etc/pki/tls/certs/ca-bundle.crt'), ['--ca-certificate=/etc/pki/tls/certs/ca-bundle.crt']);
  assert.deepEqual(caCertificateArgs('linux', file => file.startsWith('/etc/ssl/')), ['--ca-certificate=/etc/ssl/certs/ca-certificates.crt'], 'Debian first');
  assert.deepEqual(caCertificateArgs('linux', () => false), []);
  assert.deepEqual(caCertificateArgs('win32', () => true), []);
  assert.deepEqual(caCertificateArgs('darwin', () => true), []);
});

test('the extension link is declared to the Linux browsers that are installed', async () => {
  const home = tmp();
  try {
    const folders = manifestFolders(home, 'linux');
    assert.ok(folders.chrome.includes(path.join(home, '.config', 'google-chrome', 'NativeMessagingHosts')));
    assert.ok(folders.chrome.includes(path.join(home, '.config', 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts')));
    assert.deepEqual(folders.firefox, [path.join(home, '.mozilla', 'native-messaging-hosts')]);
    fs.mkdirSync(path.join(home, '.config', 'chromium'), { recursive: true });
    fs.mkdirSync(path.join(home, 'snap', 'firefox'), { recursive: true });
    const dir = path.join(home, '.config', 'LiveAndVODDownloader', 'native-host');
    const { launcher } = await installNativeHost({ dir, execPath: '/opt/Aval/aval', platform: 'linux', home });
    assert.match(fs.readFileSync(launcher, 'utf8'), /^#!\/bin\/sh\nELECTRON_RUN_AS_NODE=1 exec '\/opt\/Aval\/aval' /);
    const chromium = JSON.parse(fs.readFileSync(path.join(home, '.config', 'chromium', 'NativeMessagingHosts', `${HOST_NAME}.json`), 'utf8'));
    assert.equal(chromium.path, launcher);
    assert.ok(fs.existsSync(path.join(home, '.mozilla', 'native-messaging-hosts', `${HOST_NAME}.json`)), 'Snap Firefox reads ~/.mozilla');
    assert.equal(fs.existsSync(path.join(home, '.config', 'google-chrome')), false, 'no folder for a browser that is not installed');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the Linux trial copy is kept apart from the settings folder', () => {
  const home = tmp();
  try {
    const userData = path.join(home, '.config', 'LiveAndVODDownloader');
    fs.mkdirSync(userData, { recursive: true });
    const store = new SimpleStore('config', () => userData);
    const clock = new TrialClock({ store, userDataDir: userData, platform: 'linux', env: { HOME: home }, now: () => 1_000_000 });
    assert.equal(clock.globalFile, path.join(home, '.local', 'share', 'LiveAndVODDownloader', '.sys_trial.json'));
    clock.start();
    fs.rmSync(userData, { recursive: true, force: true });
    fs.mkdirSync(userData, { recursive: true });
    const later = new TrialClock({ store: new SimpleStore('config', () => userData), userDataDir: userData, platform: 'linux', env: { HOME: home }, now: () => 9_000_000 });
    assert.equal(later.start(), 1_000_000, 'removing the settings does not restart the trial');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Linux power actions go through systemd', () => {
  assert.deepEqual(powerCommand('shutdown', 'linux'), ['systemctl', ['poweroff']]);
  assert.deepEqual(powerCommand('sleep', 'linux'), ['systemctl', ['suspend']]);
});
