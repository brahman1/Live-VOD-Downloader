'use strict';

const { ipcMain, Notification, clipboard } = require('electron');
const { execFile } = require('child_process');
const { winTool } = require('./system-tools');
const { Scheduler } = require('./scheduler');
const { classifyByUrl } = require('./url-router');

const AFTER_DONE_DELAY_SECONDS = 60;
const CLIPBOARD_POLL_MS = 1000;

/** OS commands for the "when everything is done" actions. */
function powerCommand(action, platform = process.platform) {
  if (platform === 'win32') {
    return action === 'shutdown'
      ? [winTool('shutdown.exe'), ['/s', '/t', '0']]
      : [winTool('rundll32.exe'), ['powrprof.dll,SetSuspendState', '0,1,0']];
  }
  if (platform === 'darwin') {
    return action === 'shutdown'
      ? ['/usr/bin/osascript', ['-e', 'tell application "System Events" to shut down']]
      : ['/usr/bin/pmset', ['sleepnow']];
  }
  return ['systemctl', [action === 'shutdown' ? 'poweroff' : 'suspend']];
}

/**
 * Wires the download manager to the desktop: scheduled hours, after-done
 * action (with a cancellable countdown), notifications and clipboard
 * monitoring. Returns hooks for settings changes and shutdown.
 */
function setupDesktopIntegration({ manager, getSettings, getWindow, taskStore }) {
  const tr = (fr, en) => (getSettings().language === 'fr' ? fr : en);
  const send = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  const focusWindow = () => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  const notify = (title, body) => {
    if (!getSettings().notifications || !Notification.isSupported()) return;
    const notification = new Notification({ title, body });
    notification.on('click', focusWindow);
    notification.show();
  };

  // --- Notifications -------------------------------------------------------
  manager.onFinished = (id, status) => {
    if (status === 'cancelled') return;
    const win = getWindow();
    if (win && !win.isDestroyed() && win.isFocused()) return;
    const record = taskStore.get(id);
    const name = record?.title || (record?.destination || '').split(/[\\/]/).pop() || record?.url || '';
    notify(
      status === 'completed' ? tr('Téléchargement terminé', 'Download complete') : tr('Échec du téléchargement', 'Download failed'),
      name
    );
  };

  // --- Scheduled hours -----------------------------------------------------
  const scheduler = new Scheduler({
    // Scheduled hours are a Pro feature: the free plan never holds the queue.
    getSettings: () => (manager.planLimits().proFeatures ? getSettings() : { ...getSettings(), scheduleEnabled: false }),
    onChange: (open) => manager.setHeld(!open),
  });
  scheduler.start();
  ipcMain.handle('get-queue-state', () => ({ waiting: manager.queue.waitingIds, held: manager.held }));
  ipcMain.handle('move-in-queue', (_event, id, direction) => (
    typeof id === 'string' && ['up', 'down', 'top', 'bottom'].includes(direction)
      ? manager.moveInQueue(id, direction)
      : false
  ));

  // --- After-done action ---------------------------------------------------
  let afterDoneTimer = null;
  const cancelAfterDone = () => {
    if (!afterDoneTimer) return false;
    clearTimeout(afterDoneTimer);
    afterDoneTimer = null;
    send('after-done', { pending: false });
    return true;
  };
  manager.onIdle = () => {
    const { afterDone } = getSettings();
    if (afterDone !== 'sleep' && afterDone !== 'shutdown') return;
    cancelAfterDone();
    send('after-done', { pending: true, action: afterDone, seconds: AFTER_DONE_DELAY_SECONDS });
    notify(
      tr('Téléchargements terminés', 'Downloads finished'),
      afterDone === 'shutdown'
        ? tr(`Arrêt de l'ordinateur dans ${AFTER_DONE_DELAY_SECONDS} s. Ouvrez l'app pour annuler.`, `Shutting down in ${AFTER_DONE_DELAY_SECONDS}s. Open the app to cancel.`)
        : tr(`Mise en veille dans ${AFTER_DONE_DELAY_SECONDS} s. Ouvrez l'app pour annuler.`, `Sleeping in ${AFTER_DONE_DELAY_SECONDS}s. Open the app to cancel.`)
    );
    afterDoneTimer = setTimeout(() => {
      afterDoneTimer = null;
      send('after-done', { pending: false });
      // Re-check: the user may have changed the setting during the countdown.
      const action = getSettings().afterDone;
      if (action !== 'sleep' && action !== 'shutdown') return;
      const [command, args] = powerCommand(action);
      execFile(command, args, { windowsHide: true }, (error) => {
        if (error) console.error(`[after-done] ${action} failed:`, error.message);
      });
    }, AFTER_DONE_DELAY_SECONDS * 1000);
  };
  ipcMain.handle('cancel-after-done', () => cancelAfterDone());

  // --- Clipboard monitoring ------------------------------------------------
  // Only links copied after monitoring is on are offered; whatever was in the
  // clipboard before is taken as the baseline.
  let lastClip = null;
  let reading = false;
  const clipboardTimer = setInterval(async () => {
    if (!getSettings().clipboardMonitor) {
      lastClip = null;
      return;
    }
    if (reading) return;
    reading = true;
    let text = '';
    // Electron 45 reads the clipboard asynchronously (older versions answered at once).
    try { text = String(await clipboard.readText()).trim(); } catch (_) { return; } finally { reading = false; }
    if (lastClip === null) {
      lastClip = text;
      return;
    }
    if (text === lastClip) return;
    lastClip = text;
    if (!text || text.length > 2048 || /\s/.test(text)) return;
    const kind = classifyByUrl(text);
    if (kind === 'unknown') return;
    send('clipboard-url', { url: text, kind });
  }, CLIPBOARD_POLL_MS);
  if (clipboardTimer.unref) clipboardTimer.unref();

  return {
    onSettingsChanged() {
      scheduler.check();
    },
    stop() {
      scheduler.stop();
      clearInterval(clipboardTimer);
      cancelAfterDone();
    },
  };
}

module.exports = { setupDesktopIntegration, powerCommand };
