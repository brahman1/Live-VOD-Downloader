'use strict';

// Declares the native messaging host to the browsers, for this user only (no admin rights):
// the host script and its launcher go to the app's data folder, a manifest names the
// extensions allowed to start it, and the browsers find that manifest through the registry
// (Windows) or a known folder (macOS, Linux). Run at every start: it repairs itself after an
// update or a move of the app.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { winTool } = require('./system-tools');

const HOST_NAME = 'com.aval.bridge';
const FIREFOX_ID = 'aval@avaldownloader.com';

// Public key of the copy of the extension shipped with the app: it gives that copy a fixed id,
// wherever it is loaded from. (The private key is not needed: nothing is signed with it.)
const BUNDLED_PUBLIC_KEY = fs.readFileSync(path.join(__dirname, 'extension-key.pub'), 'utf8').trim();

// Ids given by the stores once the extension is published there.
const STORE_IDS = {
  chrome: 'kkkdbigafnabpocggnodbleaomhhejli',
  edge: 'egcpnddcdmghbgpbpjnfngfiecclhjgl',
};

/** Chrome's extension id from its public key: SHA-256, first 16 bytes, hex digits mapped to a-p. */
function extensionIdFromKey(base64Key) {
  const hash = crypto.createHash('sha256').update(Buffer.from(base64Key, 'base64')).digest('hex').slice(0, 32);
  return hash.replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
}

function allowedChromeIds() {
  return [extensionIdFromKey(BUNDLED_PUBLIC_KEY), STORE_IDS.chrome, STORE_IDS.edge].filter(Boolean);
}

/** Only Aval's own extensions may use the channel. */
function isAllowedCaller(caller) {
  if (caller === `firefox:${FIREFOX_ID}`) return true;
  const match = /^chrome-extension:\/\/([a-p]{32})\/$/.exec(String(caller || ''));
  return Boolean(match) && allowedChromeIds().includes(match[1]);
}

const REGISTRY_KEYS = {
  chrome: `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
  chromium: `HKCU\\Software\\Chromium\\NativeMessagingHosts\\${HOST_NAME}`,
  edge: `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
  brave: `HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${HOST_NAME}`,
  firefox: `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${HOST_NAME}`,
};

// macOS: each browser's own folder in ~/Library/Application Support, and where it reads the
// manifests (Chromium-based browsers: <their folder>/NativeMessagingHosts).
const MAC_CHROME_FAMILY = [
  ['Google', 'Chrome'], ['Google', 'Chrome Beta'], ['Google', 'Chrome Canary'], ['Chromium'],
  ['Microsoft Edge'], ['BraveSoftware', 'Brave-Browser'], ['Vivaldi'], ['Arc', 'User Data'],
];

// Linux: each Chromium-based browser's folder in ~/.config. Firefox reads ~/.mozilla, also when
// it is the Snap package Ubuntu installs (it asks the desktop portal, which reads that folder).
const LINUX_CHROME_FAMILY = [
  ['google-chrome'], ['google-chrome-beta'], ['google-chrome-unstable'], ['chromium'],
  ['microsoft-edge'], ['microsoft-edge-beta'], ['microsoft-edge-dev'], ['BraveSoftware', 'Brave-Browser'], ['vivaldi'],
];

function manifestFolders(home = os.homedir(), platform = process.platform) {
  if (platform === 'darwin') {
    const base = path.join(home, 'Library', 'Application Support');
    return {
      chrome: MAC_CHROME_FAMILY.map(parts => path.join(base, ...parts, 'NativeMessagingHosts')),
      firefox: [path.join(base, 'Mozilla', 'NativeMessagingHosts')],
    };
  }
  return {
    chrome: LINUX_CHROME_FAMILY.map(parts => path.join(home, '.config', ...parts, 'NativeMessagingHosts')),
    firefox: [path.join(home, '.mozilla', 'native-messaging-hosts')],
  };
}

function writeIfChanged(file, content, mode) {
  let same = false;
  try { same = fs.readFileSync(file, 'utf8') === content; } catch (_) { /* new */ }
  if (!same) fs.writeFileSync(file, content, mode ? { mode } : undefined);
  // Rights are set again even when the content is the same: a file left with wider
  // rights (by hand, or by an older version) is tightened.
  if (mode) { try { fs.chmodSync(file, mode); } catch (_) { /* Windows */ } }
}

const reg = (args) => new Promise((resolve) => {
  execFile(winTool('reg.exe'), args, { windowsHide: true }, (error, stdout) => resolve(error ? null : String(stdout)));
});

/**
 * Writes the host files and declares them to the browsers.
 * @returns {Promise<{ dir: string, launcher: string }>}
 */
async function installNativeHost({ dir, execPath = process.execPath, platform = process.platform, home = os.homedir(), runReg = reg }) {
  fs.mkdirSync(dir, { recursive: true });
  // The script is copied out of the app archive: the browser runs it with the app's own Node.
  writeIfChanged(path.join(dir, 'native-host.js'), fs.readFileSync(path.join(__dirname, 'native-host.js'), 'utf8'));

  const launcher = path.join(dir, platform === 'win32' ? 'aval-native-host.cmd' : 'aval-native-host.sh');
  const script = path.join(dir, 'native-host.js');
  if (platform === 'win32') {
    writeIfChanged(launcher, `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${execPath}" "${script}" %*\r\n`);
  } else {
    const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
    writeIfChanged(launcher, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quote(execPath)} ${quote(script)} "$@"\n`, 0o755);
  }

  const base = { name: HOST_NAME, description: 'Aval: links the browser extension to the app', path: launcher, type: 'stdio' };
  const chromeManifest = `${JSON.stringify({ ...base, allowed_origins: allowedChromeIds().map(id => `chrome-extension://${id}/`) }, null, 2)}\n`;
  const firefoxManifest = `${JSON.stringify({ ...base, allowed_extensions: [FIREFOX_ID] }, null, 2)}\n`;
  const chromeFile = path.join(dir, `${HOST_NAME}.chrome.json`);
  const firefoxFile = path.join(dir, `${HOST_NAME}.firefox.json`);
  writeIfChanged(chromeFile, chromeManifest);
  writeIfChanged(firefoxFile, firefoxManifest);

  if (platform === 'win32') {
    for (const [browser, key] of Object.entries(REGISTRY_KEYS)) {
      const target = browser === 'firefox' ? firefoxFile : chromeFile;
      const current = await runReg(['query', key, '/ve']);
      if (current && current.includes(target)) continue;
      await runReg(['add', key, '/ve', '/t', 'REG_SZ', '/d', target, '/f']);
    }
  } else {
    const folders = manifestFolders(home, platform);
    // Only the browsers that are there (their own folder exists): no empty folders for browsers
    // the user never installed. One installed later is declared at the next start of the app.
    const present = (folder) => fs.existsSync(path.dirname(folder));
    for (const folder of folders.chrome.filter(present)) {
      fs.mkdirSync(folder, { recursive: true });
      writeIfChanged(path.join(folder, `${HOST_NAME}.json`), chromeManifest);
    }
    // Firefox keeps its profiles in .../Firefox on macOS; the manifests go to .../Mozilla.
    // On Linux the Snap package keeps them in ~/snap/firefox.
    const firefoxThere = (folder) => present(folder)
      || (platform === 'darwin' && fs.existsSync(path.join(path.dirname(path.dirname(folder)), 'Firefox')))
      || (platform === 'linux' && fs.existsSync(path.join(home, 'snap', 'firefox')));
    for (const folder of folders.firefox.filter(firefoxThere)) {
      fs.mkdirSync(folder, { recursive: true });
      writeIfChanged(path.join(folder, `${HOST_NAME}.json`), firefoxManifest);
    }
  }
  return { dir, launcher };
}

/**
 * For the extension loaded from the app's folder, and for it alone: the version now in that
 * folder. An app update replaces those files while the browser still runs the old ones; told
 * the version, the extension reloads itself (a store's copy is updated by its store).
 */
function shippedExtension(caller, dir) {
  if (caller !== `chrome-extension://${extensionIdFromKey(BUNDLED_PUBLIC_KEY)}/`) return {};
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    return typeof version === 'string' ? { extension: version } : {};
  } catch (_) {
    return {};
  }
}

module.exports = {
  HOST_NAME, FIREFOX_ID, BUNDLED_PUBLIC_KEY, STORE_IDS, REGISTRY_KEYS,
  extensionIdFromKey, allowedChromeIds, isAllowedCaller, installNativeHost, manifestFolders, shippedExtension };
