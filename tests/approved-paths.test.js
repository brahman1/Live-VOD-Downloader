'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { ApprovedPaths } = require('../electron/approved-paths');
const Manager = require('../electron/yt-dlp-manager');

const root = path.parse(os.tmpdir()).root;
const at = (...parts) => path.join(root, ...parts);

function fakeStore(values = {}) {
  return { get: (key, fallback) => (key in values ? values[key] : fallback), set: (key, value) => { values[key] = value; }, values };
}

test('only folders and files the user chose can be named by the window', () => {
  const paths = new ApprovedPaths({ store: fakeStore(), ownFolders: () => [at('Users', 'me', 'Downloads')], readFolders: () => [at('app', 'accounts')] });
  assert.equal(paths.folderAllowed(at('Users', 'me', 'Downloads')), true);
  assert.equal(paths.folderAllowed(at('Users', 'me', 'Downloads', 'Video')), true, 'a sub-folder of an allowed folder');
  assert.equal(paths.folderAllowed(at('Users', 'me', 'Startup')), false);
  assert.equal(paths.folderAllowed(at('Users', 'me', 'Downloads', '..', 'Startup')), false, 'no way out with ..');
  assert.equal(paths.folderAllowed('relative/folder'), false);
  assert.equal(paths.folderAllowed(at('app', 'accounts')), false, 'the app\'s own folders are not download folders');

  assert.equal(paths.fileAllowed(at('Users', 'me', '.ssh', 'id_rsa')), false);
  assert.equal(paths.fileAllowed(at('app', 'accounts', 'twitch.cookies.txt')), true);
  assert.equal(paths.fileAllowed(at('Users', 'me', 'Downloads', 'video.mp4')), true);

  paths.approveFolder(at('D', 'Media'));
  paths.approveFile(at('Users', 'me', 'cookies.txt'));
  assert.equal(paths.folderAllowed(at('D', 'Media', 'Twitch')), true);
  assert.equal(paths.fileAllowed(at('Users', 'me', 'cookies.txt')), true);
});

test('what an earlier version already used stays allowed, once', () => {
  const store = fakeStore();
  const paths = new ApprovedPaths({ store });
  paths.seedOnce({ folders: [at('E', 'Old'), '', undefined], files: [at('E', 'c.txt')] });
  assert.equal(paths.folderAllowed(at('E', 'Old')), true);
  paths.seedOnce({ folders: [at('E', 'Later')] });
  assert.equal(paths.folderAllowed(at('E', 'Later')), false, 'seeding happens a single time');
});

test('a download with a crafted id, folder, file or browser name is refused', () => {
  const paths = new ApprovedPaths({ store: fakeStore(), ownFolders: () => [at('dl')] });
  const check = (id, options) => Manager.prototype._refusedOptions.call({ paths }, id, options);
  assert.equal(check('abc123', { outputFolder: at('dl') }), null);
  assert.equal(check('dvr-1a2b3c4d', {}), null);
  assert.equal(check('a/../..', {}), 'INVALID_URL');
  assert.equal(check('a'.repeat(65), {}), 'INVALID_URL');
  assert.equal(check('ok', { outputFolder: at('Startup') }), 'FOLDER_NOT_ALLOWED');
  assert.equal(check('ok', { baseFolder: at('dl'), cookieFilePath: at('secret.txt') }), 'FILE_NOT_ALLOWED');
  assert.equal(check('ok', { torrentFile: at('dl', 'a.torrent') }), null);
  assert.equal(check('ok', { cookieBrowser: 'firefox' }), null);
  assert.equal(check('ok', { cookieBrowser: 'chrome --exec calc' }), 'OPTION_NOT_ALLOWED');
});

test('only yt-dlp\'s own line names the destination, and only inside the download folder', () => {
  const sent = [];
  const manager = {
    tasks: new Map([['t1', { options: { outputFolder: at('dl') } }]]),
    destinations: new Map(),
    sendToWindow: (channel, data) => sent.push([channel, data]),
    _markStreamStarted() {},
    _insideOutputFolder: Manager.prototype._insideOutputFolder,
  };
  const parse = (text) => { try { Manager.prototype._publishYtDlpProgress.call(manager, 't1', text); } catch (_) { /* later parts need a full manager */ } };
  parse(`ERROR: HTTP Error 404: [download] Destination: ${at('Users', 'me', 'notes.txt')}`);
  assert.equal(manager.destinations.has('t1'), false, 'text echoed from a site names nothing');
  parse(`[download] Destination: ${at('Users', 'me', 'notes.txt')}`);
  assert.equal(manager.destinations.has('t1'), false, 'nor a path outside the download folder');
  parse(`[download] Destination: ${at('dl', 'video.mp4')}`);
  assert.equal(manager.destinations.get('t1'), at('dl', 'video.mp4'));
});

test('Windows tools are called by their full path', () => {
  const { winTool } = require('../electron/system-tools');
  assert.equal(winTool('taskkill.exe', { SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\taskkill.exe');
  assert.equal(winTool('reg.exe', {}), 'C:\\Windows\\System32\\reg.exe');
});
