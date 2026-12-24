'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { findBrowsers, openCommand, openBrowser } = require('../electron/browser-install');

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
  const linux = findBrowsers({ platform: 'linux', env: { PATH: '/usr/local/bin:/usr/bin' }, exists: file => file === '/usr/bin/chromium-browser' || file === '/usr/bin/google-chrome' });
  assert.deepEqual(linux.map(browser => [browser.id, browser.program]), [['chrome', '/usr/bin/google-chrome'], ['chromium', '/usr/bin/chromium-browser']]);
});

test('the only thing started is the chosen browser, with no address and no option', () => {
  const browsers = [{ id: 'edge', name: 'Microsoft Edge', program: 'C:\\edge\\msedge.exe' }];
  const runs = [];
  const run = (program, args, options) => { runs.push([program, args, options.detached]); return { unref() {}, on() {} }; };
  assert.equal(openBrowser('edge', { browsers, platform: 'win32', run }), true);
  assert.deepEqual(runs, [['C:\\edge\\msedge.exe', [], true]]);
  // Not one of the browsers found, or not a name at all: nothing is started.
  for (const id of ['chrome', '', '..\\cmd.exe', 'C:\\Windows\\System32\\cmd.exe', undefined]) {
    assert.equal(openBrowser(id, { browsers, platform: 'win32', run }), false);
  }
  assert.equal(runs.length, 1);
  // A browser that cannot be started is said so, without an error going up.
  assert.equal(openBrowser('edge', { browsers, platform: 'win32', run: () => { throw new Error('ENOENT'); } }), false);
});

test('macOS opens the application itself', () => {
  assert.deepEqual(openCommand({ id: 'chrome', program: '/Applications/Google Chrome.app' }, 'darwin'),
    ['/usr/bin/open', ['-a', '/Applications/Google Chrome.app']]);
});
