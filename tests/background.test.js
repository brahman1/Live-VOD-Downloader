'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { setupBackground, summarize, tooltip, HIDDEN_FLAG } = require('../electron/background');

// Windows behaviour unless a test asks for macOS (platform: 'darwin').
function setup({ settings = {}, records = [], packaged = true, noticeShown = false, platform = 'win32', openAtLogin = false } = {}) {
  // The entry of the old app name is cleared on every start: not what these tests look at.
  const state = { settings: { language: 'en', closeToTray: true, launchAtStartup: false, ...settings }, records, notices: [], loginItems: [], oldLoginItems: [], quits: 0, trays: [] };
  const app = Object.assign(new EventEmitter(), {
    isPackaged: packaged,
    quit() { state.quits++; this.emit('before-quit'); },
    setLoginItemSettings: (value) => { if (value.name) state.oldLoginItems.push(value); else state.loginItems.push(value); },
    getLoginItemSettings: () => ({ openAtLogin }),
  });
  const image = { resize: () => image, toPNG: () => Buffer.alloc(0), addRepresentation() {}, setTemplateImage(value) { state.template = value; } };
  class Tray extends EventEmitter {
    constructor() { super(); state.trays.push(this); this.destroyed = false; }
    setContextMenu(menu) { this.menu = menu; }
    setToolTip(text) { this.tooltip = text; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const win = Object.assign(new EventEmitter(), { hidden: false, progress: [], hide() { this.hidden = true; }, isDestroyed: () => false, setProgressBar(...args) { this.progress.push(args); } });
  const background = setupBackground({
    electron: { app, Tray, Menu: { buildFromTemplate: items => items }, nativeImage: { createFromPath: (file) => { state.iconFile = file; return image; } } },
    getWindow: () => win, showWindow: () => { win.hidden = false; }, getSettings: () => state.settings, getRecords: () => state.records,
    iconPath: 'icon.png', noticeShown: () => noticeShown || state.notices.length > 0, showNotice: (_title, body) => state.notices.push(body),
    platform, trayTemplatePath: platform === 'darwin' ? 'trayTemplate.png' : null,
  });
  background.watchWindow(win);
  const close = () => { const event = { prevented: false, preventDefault() { this.prevented = true; } }; win.emit('close', event); return event.prevented; };
  return { state, app, win, tray: state.trays[0], background, close };
}

test('closing the window hides it, and says so only the first time', () => {
  const { win, state, close, background } = setup();
  assert.equal(close(), true);
  assert.equal(win.hidden, true);
  assert.equal(state.notices.length, 1);
  close();
  assert.equal(state.notices.length, 1);
  background.stop();
});

test('with the setting off, closing the window closes it', () => {
  const { win, close, background } = setup({ settings: { closeToTray: false } });
  assert.equal(close(), false);
  assert.equal(win.hidden, false);
  background.stop();
});

test('Quit in the icon menu, or any real quit, is never held back', () => {
  const { tray, state, close, win, background } = setup();
  assert.equal(tray.menu[0].label, 'Open Aval');
  tray.menu[tray.menu.length - 1].click();
  assert.equal(state.quits, 1);
  assert.equal(close(), false, 'the window may close once the app is quitting');

  const updater = setup(); // e.g. installing an update calls app.quit()
  updater.app.quit();
  assert.equal(updater.close(), false);
  updater.background.stop();
  assert.equal(win.hidden, false);
  background.stop();
});

test('a click on the icon brings the window back', () => {
  const { tray, win, close, background } = setup();
  close();
  tray.emit('click');
  assert.equal(win.hidden, false);
  background.stop();
});

test('start with the computer: hidden, packaged builds only, follows the setting', () => {
  const on = setup({ settings: { launchAtStartup: true } });
  assert.deepEqual(on.state.loginItems, [{ openAtLogin: true, args: [HIDDEN_FLAG] }]);
  on.state.settings.launchAtStartup = false;
  on.background.onSettingsChanged();
  assert.deepEqual(on.state.loginItems[1], { openAtLogin: false, args: [HIDDEN_FLAG] });
  on.background.stop();
  const dev = setup({ settings: { launchAtStartup: true }, packaged: false });
  assert.deepEqual(dev.state.loginItems, []);
  dev.background.stop();
});

test('taskbar and tooltip follow the downloads in progress', () => {
  const file = (progress, extra = {}) => ({ status: 'downloading', progress, options: {}, ...extra });
  assert.deepEqual(summarize([file(20), file(60), { status: 'paused', progress: 90 }, { status: 'completed', progress: 100 }]), { active: 2, lives: 0, fraction: 0.4 });
  assert.equal(summarize([file(100, { options: { isLive: true } })]).fraction, null);
  assert.equal(tooltip(summarize([]), true), 'Aval');
  assert.equal(tooltip(summarize([file(20), file(60)]), true), 'Aval · 2 en cours · 40 %');

  const idle = setup();
  assert.deepEqual(idle.win.progress, [[-1, undefined]]);
  idle.background.stop();
  const busy = setup({ records: [file(50)] });
  assert.deepEqual(busy.win.progress, [[0.5, undefined]]);
  assert.equal(busy.tray.tooltip, 'Aval · 1 active · 50 %');
  busy.background.stop();
  const live = setup({ records: [file(100, { options: { isLive: true } })] });
  assert.deepEqual(live.win.progress, [[2, { mode: 'indeterminate' }]]);
  live.background.stop();
});

test('the menu follows the language', () => {
  const { tray, state, background } = setup();
  state.settings.language = 'fr';
  background.onSettingsChanged();
  assert.deepEqual(tray.menu.filter(item => item.label).map(item => item.label), ['Ouvrir Aval', 'Quitter']);
  background.stop();
});

test('macOS: a template icon in the menu bar, and texts that name it', () => {
  const { state, close, background } = setup({ platform: 'darwin' });
  assert.equal(state.iconFile, 'trayTemplate.png');
  assert.equal(state.template, true, 'the system tints it for a light or dark menu bar');
  close();
  assert.match(state.notices[0], /menu bar/);
  assert.doesNotMatch(state.notices[0], /clock|Right-click/);
  background.stop();
});

test('macOS: the login item is only changed when it differs, with no arguments', () => {
  const already = setup({ platform: 'darwin', settings: { launchAtStartup: true }, openAtLogin: true });
  assert.deepEqual(already.state.loginItems, [], 'registered already: nothing to do (no new system notice)');
  assert.deepEqual(already.state.oldLoginItems, []);
  already.background.stop();

  const off = setup({ platform: 'darwin', settings: { launchAtStartup: true }, openAtLogin: false });
  assert.deepEqual(off.state.loginItems, [{ openAtLogin: true }]);
  off.background.stop();
});
