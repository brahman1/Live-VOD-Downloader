'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { findBrowsers, openCommand, openBrowser, extensionKnown, STORE_PAGES, EXTENSIONS_PAGE } = require('../electron/browser-install');

const WIN_ENV = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' };

test('Windows: only the browsers that are there are listed, wherever they installed themselves', () => {
  const there = new Set([
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Users\\me\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  ]);
  const found = findBrowsers({ platform: 'win32', env: WIN_ENV, exists: file => there.has(file) });
  assert.deepEqual(found.map(browser => browser.id), ['chrome', 'edge', 'brave']);
  assert.deepEqual(found.map(browser => browser.program), [...there]);
  assert.deepEqual(findBrowsers({ platform: 'win32', env: WIN_ENV, exists: () => false }), []);
});

test('a browser installed in two places is listed once', () => {
  const found = findBrowsers({ platform: 'win32', env: WIN_ENV, exists: file => /chrome\.exe$/.test(file) && /Google/.test(file) });
  assert.equal(found.length, 1);
  assert.equal(found[0].program, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
});

test('macOS and Linux: applications and commands on the path', () => {
  const mac = findBrowsers({ platform: 'darwin', home: '/Users/me', exists: file => file === '/Users/me/Applications/Brave Browser.app' || file === '/Applications/Google Chrome.app' });
  assert.deepEqual(mac.map(browser => [browser.id, browser.program]), [['chrome', '/Applications/Google Chrome.app'], ['brave', '/Users/me/Applications/Brave Browser.app']]);
  // macOS: the app opens these on their extensions page itself; nowhere else.
  assert.deepEqual(mac.map(browser => browser.direct), [true, true]);
  const linux = findBrowsers({ platform: 'linux', env: { PATH: '/usr/local/bin:/usr/bin' }, exists: file => file === '/usr/bin/chromium-browser' || file === '/usr/bin/google-chrome' });
  assert.deepEqual(linux.map(browser => [browser.id, browser.program]), [['chrome', '/usr/bin/google-chrome'], ['chromium', '/usr/bin/chromium-browser']]);
  assert.deepEqual(linux.map(browser => browser.direct), [undefined, undefined]);
});

test('the only thing started is the chosen browser, with no address and no option', () => {
  const browsers = [{ id: 'brave', name: 'Brave', program: 'C:\\brave\\brave.exe' }];
  const runs = [];
  const run = (program, args, options) => { runs.push([program, args, options.detached]); return { unref() {}, on() {} }; };
  assert.equal(openBrowser('brave', { browsers, platform: 'win32', run }), true);
  assert.deepEqual(runs, [['C:\\brave\\brave.exe', [], true]]);
  // Not one of the browsers found, or not a name at all: nothing is started.
  for (const id of ['chrome', '', '..\\cmd.exe', 'C:\\Windows\\System32\\cmd.exe', undefined]) {
    assert.equal(openBrowser(id, { browsers, platform: 'win32', run }), false);
  }
  assert.equal(runs.length, 1);
  // A browser that cannot be started is said so, without an error going up.
  assert.equal(openBrowser('brave', { browsers, platform: 'win32', run: () => { throw new Error('ENOENT'); } }), false);
});

test('macOS opens the application itself, on its extensions page', () => {
  assert.deepEqual(openCommand({ id: 'chrome', program: '/Applications/Google Chrome.app' }, 'darwin'),
    ['/usr/bin/open', ['-a', '/Applications/Google Chrome.app', EXTENSIONS_PAGE]]);
  assert.deepEqual(openCommand({ id: 'brave', program: '/Applications/Brave Browser.app' }, 'darwin'),
    ['/usr/bin/open', ['-a', '/Applications/Brave Browser.app', 'chrome://extensions']]);
  // Windows and Linux: the browser ignores that address from outside, it is not passed.
  assert.deepEqual(openCommand({ id: 'chrome', program: '/usr/bin/google-chrome' }, 'linux'), ['/usr/bin/google-chrome', []]);
  // An address slipped into an entry is not followed on macOS either.
  assert.deepEqual(openCommand({ id: 'chromium', program: '/Applications/Chromium.app', store: 'https://example.invalid/', direct: false }, 'darwin'),
    ['/usr/bin/open', ['-a', '/Applications/Chromium.app', EXTENSIONS_PAGE]]);
});

test('Edge is opened on its own store page for the extension, the others on nothing', () => {
  assert.match(STORE_PAGES.edge, /^https:\/\/microsoftedge\.microsoft\.com\/addons\/detail\/[a-p]{32}$/);
  assert.deepEqual(Object.keys(STORE_PAGES), ['edge']);
  assert.deepEqual(openCommand({ id: 'edge', program: 'C:\\edge\\msedge.exe' }, 'win32'), ['C:\\edge\\msedge.exe', [STORE_PAGES.edge]]);
  assert.deepEqual(openCommand({ id: 'edge', program: '/Applications/Microsoft Edge.app' }, 'darwin'), ['/usr/bin/open', ['-a', '/Applications/Microsoft Edge.app', STORE_PAGES.edge]]);
  assert.deepEqual(openCommand({ id: 'chrome', program: 'C:\\chrome.exe' }, 'win32'), ['C:\\chrome.exe', []]);
  // An address slipped into an entry is not followed: the page comes from the module alone.
  assert.deepEqual(openCommand({ id: 'brave', program: 'C:\\brave.exe', store: 'https://example.invalid/' }, 'win32'), ['C:\\brave.exe', []]);
});

test('a browser has the extension when one is connected or was seen, not because a token exists on macOS', () => {
  assert.equal(extensionKnown({ platform: 'win32' }), false);
  assert.equal(extensionKnown({ connected: 1, platform: 'darwin' }), true);
  assert.equal(extensionKnown({ seen: true, platform: 'darwin' }), true);
  // macOS makes the token at start for the Safari extension: it proves nothing there.
  assert.equal(extensionKnown({ paired: true, platform: 'darwin' }), false);
  // Elsewhere the token is made when an extension links: those linked before are not asked again.
  assert.equal(extensionKnown({ paired: true, platform: 'win32' }), true);
  assert.equal(extensionKnown({ paired: true, platform: 'linux' }), true);
  assert.equal(extensionKnown({ seen: 'yes', paired: 'yes', platform: 'win32' }), false);
});
