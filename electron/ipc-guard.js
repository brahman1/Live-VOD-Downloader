'use strict';

/**
 * Every request to the main process must come from the app's own page: the top frame of the
 * main window. A page opened anywhere else (a sign-in window, a frame inside the interface)
 * gets nothing, whatever it sends. One guard for all channels, so a handler added later is
 * covered too.
 *
 * @param {Electron.IpcMain} ipcMain
 * @param {(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => boolean} isTrusted
 */
function guardIpc(ipcMain, isTrusted) {
  const handle = ipcMain.handle.bind(ipcMain);
  const on = ipcMain.on.bind(ipcMain);
  ipcMain.handle = (channel, listener) => handle(channel, (event, ...args) => {
    if (!isTrusted(event)) throw new Error('FORBIDDEN');
    return listener(event, ...args);
  });
  ipcMain.on = (channel, listener) => on(channel, (event, ...args) => {
    if (!isTrusted(event)) return undefined;
    return listener(event, ...args);
  });
  return ipcMain;
}

/** True when the request comes from the top frame of this window. */
function fromMainFrame(event, win) {
  if (!win || win.isDestroyed()) return false;
  const contents = win.webContents;
  if (!contents || event.sender !== contents) return false;
  // senderFrame is null once the frame is gone (navigated away or destroyed).
  const frame = event.senderFrame;
  const top = contents.mainFrame;
  if (!frame || !top) return false;
  // The same frame: the same object, or the same place in the page's frame tree and process.
  return frame === top
    || (frame.frameTreeNodeId !== undefined && frame.frameTreeNodeId === top.frameTreeNodeId && frame.processId === top.processId);
}

module.exports = { guardIpc, fromMainFrame };
