'use strict';

/**
 * The browsers on this computer that can take the extension shipped with the app, and the
 * one thing the app may do with them: start them.
 *
 * On Windows and Linux it cannot take them to their extensions page: a browser of the Chrome
 * family ignores that address when it comes from outside (it opens a new tab instead), so the
 * user pastes it. On macOS the browser does open it when the system hands it over (`open -a`):
 * there the app opens the page itself, and the user has one step less.
 *
 * A browser only adds an extension from outside its store when the user does it there, with
 * three gestures (developer mode, "Load unpacked", the folder). The app prepares everything
 * around those gestures and never makes them itself: it does not click in the browser, write
 * in its settings or change how it starts.
 *
 * Edge is the exception: its store lists the extension, so the app opens that page in Edge
 * and the user adds the extension there with one click.
 *
 * Only browsers of the Chrome family are listed, and only those the app also declares itself
 * to (native-setup.js): the extension then links to the app with no code to type.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { STORE_IDS } = require('./native-setup');

const EXTENSIONS_PAGE = 'chrome://extensions';
/** Where a browser's own store lists the extension. Fixed here: no caller chooses an address. */
const STORE_PAGES = {
  edge: `https://microsoftedge.microsoft.com/addons/detail/${STORE_IDS.edge}`,
};

/** Windows: where each browser installs itself, under the three program folders. */
const WINDOWS = [
  { id: 'chrome', name: 'Google Chrome', file: ['Google', 'Chrome', 'Application', 'chrome.exe'] },
  { id: 'edge', name: 'Microsoft Edge', file: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] },
  { id: 'brave', name: 'Brave', file: ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'] },
  { id: 'chromium', name: 'Chromium', file: ['Chromium', 'Application', 'chrome.exe'] },
];

const MAC = [
  { id: 'chrome', name: 'Google Chrome', app: 'Google Chrome.app' },
  { id: 'edge', name: 'Microsoft Edge', app: 'Microsoft Edge.app' },
  { id: 'brave', name: 'Brave', app: 'Brave Browser.app' },
  { id: 'chromium', name: 'Chromium', app: 'Chromium.app' },
];

const LINUX = [
  { id: 'chrome', name: 'Google Chrome', commands: ['google-chrome-stable', 'google-chrome'] },
  { id: 'edge', name: 'Microsoft Edge', commands: ['microsoft-edge-stable', 'microsoft-edge'] },
  { id: 'brave', name: 'Brave', commands: ['brave-browser', 'brave'] },
  { id: 'chromium', name: 'Chromium', commands: ['chromium', 'chromium-browser'] },
];

/** Whether the app can open the browser on its extensions page itself (macOS only). */
const opensExtensionsPage = (browser, platform) => platform === 'darwin' && !STORE_PAGES[browser.id];

const isFile = (file) => {
  try { return fs.statSync(file).isFile(); } catch (_) { return false; }
};
const isDir = (file) => {
  try { return fs.statSync(file).isDirectory(); } catch (_) { return false; }
};

/**
 * The browsers found, each as { id, name, program, store? }: `program` is what is started to
 * open the browser (its executable; on macOS its application), `store` the page of its store
 * that lists the extension, when there is one; `direct` says the app opens the browser on its
 * extensions page itself. One entry per browser.
 */
function findBrowsers({ platform = process.platform, env = process.env, home = os.homedir(), exists } = {}) {
  const there = exists || (platform === 'darwin' ? isDir : isFile);
  const found = [];
  const add = (browser, candidates) => {
    const program = candidates.find(candidate => candidate && there(candidate));
    if (program) found.push({ id: browser.id, name: browser.name, program, ...(STORE_PAGES[browser.id] ? { store: STORE_PAGES[browser.id] } : {}), ...(opensExtensionsPage(browser, platform) ? { direct: true } : {}) });
  };
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
    for (const browser of WINDOWS) add(browser, roots.map(root => path.win32.join(root, ...browser.file)));
  } else if (platform === 'darwin') {
    for (const browser of MAC) add(browser, ['/Applications', path.posix.join(home, 'Applications')].map(root => path.posix.join(root, browser.app)));
  } else {
    const folders = String(env.PATH || '').split(':').filter(Boolean);
    for (const browser of LINUX) add(browser, browser.commands.flatMap(command => folders.map(folder => path.posix.join(folder, command))));
  }
  return found;
}

/**
 * What is run to bring a browser up: [program, arguments]. Never an option, and no address
 * but the browser's own store page for the extension or, on macOS, its extensions page (both
 * taken from this file, not from the entry).
 */
function openCommand(browser, platform = process.platform) {
  const page = STORE_PAGES[browser.id] ? [STORE_PAGES[browser.id]] : opensExtensionsPage(browser, platform) ? [EXTENSIONS_PAGE] : [];
  if (platform === 'darwin') return ['/usr/bin/open', ['-a', browser.program, ...page]];
  return [browser.program, page];
}

/**
 * Starts one of the browsers found (a new window when it is already running), on its store's
 * page for the extension when it has one. Answers false
 * when the browser is not one of them or could not be started. The browser lives on after
 * the app: it is detached.
 */
function openBrowser(id, { browsers = findBrowsers(), platform = process.platform, run = spawn } = {}) {
  const browser = browsers.find(one => one.id === id);
  if (!browser) return false;
  const [program, args] = openCommand(browser, platform);
  try {
    const proc = run(program, args, { detached: true, stdio: 'ignore', windowsHide: false });
    if (proc && proc.on) proc.on('error', () => {});
    if (proc && proc.unref) proc.unref();
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Whether a browser has the extension, now or before: one is connected, or one has shown
 * itself since the app remembers it. The pairing token alone says so only off macOS: there the
 * app creates it when it starts, for the Safari extension, whether a browser uses it or not.
 * (Off macOS it is made when an extension links: it covers those linked before this was kept.)
 */
function extensionKnown({ connected = 0, seen = false, paired = false, platform = process.platform } = {}) {
  return connected > 0 || seen === true || (platform !== 'darwin' && paired === true);
}

module.exports = { findBrowsers, openCommand, openBrowser, extensionKnown, EXTENSIONS_PAGE, STORE_PAGES };
