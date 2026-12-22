'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { guardIpc, fromMainFrame } = require('../electron/ipc-guard');

test('requests are only taken from the top frame of the main window', async () => {
  const handlers = {};
  const listeners = {};
  const ipcMain = { handle: (channel, fn) => { handlers[channel] = fn; }, on: (channel, fn) => { listeners[channel] = fn; } };
  const mainFrame = {};
  const contents = { mainFrame };
  const win = { isDestroyed: () => false, webContents: contents };
  guardIpc(ipcMain, (event) => fromMainFrame(event, win));
  const calls = [];
  ipcMain.handle('read', (_event, value) => { calls.push(['read', value]); return 'ok'; });
  ipcMain.on('go', (_event, value) => { calls.push(['go', value]); });

  const own = { sender: contents, senderFrame: mainFrame };
  assert.equal(await handlers.read(own, 1), 'ok');
  listeners.go(own, 2);

  const subFrame = { sender: contents, senderFrame: {} };
  const otherWindow = { sender: { mainFrame: {} }, senderFrame: {} };
  const goneFrame = { sender: contents, senderFrame: null };
  for (const event of [subFrame, otherWindow, goneFrame]) {
    assert.throws(() => handlers.read(event, 'x'), /FORBIDDEN/);
    listeners.go(event, 'x');
  }
  assert.deepEqual(calls, [['read', 1], ['go', 2]]);
  assert.equal(fromMainFrame(own, { isDestroyed: () => true, webContents: contents }), false);
  assert.equal(fromMainFrame(own, null), false);
});
