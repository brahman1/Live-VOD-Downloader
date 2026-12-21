'use strict';

// Keeps the app alive without its window: notification-area icon, closing the
// window hides it, start with the computer, progress on the taskbar button.

const APP_NAME = 'Aval';
/** Start-up entry written under the name the app had until 1.5.3. */
const OLD_LOGIN_NAME = 'electron.app.Live & VOD Downloader';
/** Passed by the login item: start in the notification area, without showing the window. */
const HIDDEN_FLAG = '--hidden';
const REFRESH_MS = 1000;

/** What the stored downloads say about work in progress. */
function summarize(records) {
  const running = (records || []).filter(record => record.status === 'downloading');
  // A live has no end: its bar is always full, so it says nothing about what is left.
  const measured = running.filter(record => !record.options?.isLive);
  const fraction = measured.length
    ? measured.reduce((sum, record) => sum + Math.min(100, Math.max(0, Number(record.progress) || 0)), 0) / measured.length / 100
    : null;
  return { active: running.length, lives: running.length - measured.length, fraction };
}

function tooltip(summary, french) {
  if (!summary.active) return APP_NAME;
  const count = french ? `${summary.active} en cours` : `${summary.active} active`;
  return summary.fraction === null ? `${APP_NAME} · ${count}` : `${APP_NAME} · ${count} · ${Math.round(summary.fraction * 100)} %`;
}

/**
 * `electron` is passed in ({ app, Tray, Menu, nativeImage }) so this can be tested without it.
 * Returns hooks for settings changes and shutdown.
 */
function setupBackground({ electron, getWindow, showWindow, getSettings, getRecords, iconPath, trayTemplatePath, noticeShown, showNotice, platform = process.platform, linuxAutostart = require('./linux-desktop').setAutostart }) {
  const { app, Tray, Menu, nativeImage } = electron;
  const mac = platform === 'darwin';
  const linux = platform === 'linux';
  const french = () => getSettings().language === 'fr';
  const tr = (fr, en) => (french() ? fr : en);
  let quitting = false;
  let lastTooltip = '';
  let lastProgress = null;

  const quit = () => {
    quitting = true;
    app.quit();
  };
  app.on('before-quit', () => { quitting = true; });

  // --- Notification-area icon ---------------------------------------------
  let icon;
  if (trayTemplatePath) {
    // macOS menu bar: trayTemplate.png and @2x, recoloured by the system like its own icons.
    icon = nativeImage.createFromPath(trayTemplatePath);
    icon.setTemplateImage(true);
  } else if (linux) {
    // Linux panels (GNOME, KDE...) take one picture and scale it to their own height.
    icon = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32, quality: 'best' });
  } else {
    const large = nativeImage.createFromPath(iconPath);
    icon = large.resize({ width: 16, height: 16, quality: 'best' });
    icon.addRepresentation({ scaleFactor: 2, buffer: large.resize({ width: 32, height: 32, quality: 'best' }).toPNG() });
  }
  const tray = new Tray(icon);
  const buildMenu = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: tr(`Ouvrir ${APP_NAME}`, `Open ${APP_NAME}`), click: showWindow },
    { type: 'separator' },
    { label: tr('Quitter', 'Quit'), click: quit },
  ]));
  buildMenu();
  tray.on('click', showWindow);

  // --- Closing the window hides it ----------------------------------------
  /** Call for every window created: the main window may be re-created later. */
  const watchWindow = (win) => {
    lastProgress = null;
    win.on('close', (event) => {
      if (quitting || !getSettings().closeToTray) return;
      event.preventDefault();
      win.hide();
      // Said once: otherwise the app looks closed while it keeps downloading.
      if (!noticeShown()) {
        showNotice(APP_NAME, linux
          // Some desktops (GNOME without its AppIndicator extension) show no icon: opening the
          // app again from the applications menu brings its window back.
          ? tr(
            "L'app reste ouverte en arrière-plan : les téléchargements et la surveillance continuent. Pour la retrouver : son icône dans la barre du haut, ou relancez Aval. Pour quitter : son icône, puis Quitter.",
            'The app keeps running in the background: downloads and the watchlist keep going. To get it back: its icon in the top bar, or open Aval again. To quit: its icon, then Quit.'
          )
          : mac
          ? tr(
            "L'app reste ouverte dans la barre des menus : les téléchargements et la surveillance continuent. Pour quitter : ⌘Q, ou son icône dans la barre des menus.",
            'The app stays open in the menu bar: downloads and the watchlist keep running. To quit: ⌘Q, or its icon in the menu bar.'
          )
          : tr(
            "L'app reste ouverte près de l'horloge : les téléchargements et la surveillance continuent. Clic droit sur l'icône pour quitter.",
            'The app stays open next to the clock: downloads and the watchlist keep running. Right-click the icon to quit.'
          ));
      }
    });
  };

  // --- Start with the computer --------------------------------------------
  const applyLoginItem = () => {
    // A development build would register electron.exe itself.
    if (!app.isPackaged) return;
    if (linux) {
      // Electron's login items do nothing on Linux: an autostart entry does the same.
      try {
        linuxAutostart(Boolean(getSettings().launchAtStartup), { args: [HIDDEN_FLAG] });
      } catch (error) {
        console.error('Start with the computer:', error.message);
      }
      return;
    }
    if (mac) {
      // macOS 13+ registers the app itself as a login item (no arguments: it detects the start
      // at login on its own). Registering again at every launch would notify the user each time.
      const wanted = Boolean(getSettings().launchAtStartup);
      if (app.getLoginItemSettings().openAtLogin !== wanted) app.setLoginItemSettings({ openAtLogin: wanted });
      return;
    }
    // The old entry points to a program file that no longer exists after the update.
    app.setLoginItemSettings({ openAtLogin: false, name: OLD_LOGIN_NAME });
    app.setLoginItemSettings({ openAtLogin: Boolean(getSettings().launchAtStartup), args: [HIDDEN_FLAG] });
  };
  applyLoginItem();

  // --- Taskbar progress and tooltip ---------------------------------------
  const refresh = () => {
    const summary = summarize(getRecords());
    const text = tooltip(summary, french());
    if (text !== lastTooltip) {
      lastTooltip = text;
      tray.setToolTip(text);
    }
    const progress = !summary.active ? -1 : summary.fraction === null ? 2 : Math.round(summary.fraction * 100) / 100;
    if (progress === lastProgress) return;
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    lastProgress = progress;
    // Above 1 Electron shows a moving bar: lives only, nothing to measure.
    win.setProgressBar(progress, progress > 1 ? { mode: 'indeterminate' } : undefined);
  };
  refresh();
  const timer = setInterval(refresh, REFRESH_MS);
  if (timer.unref) timer.unref();

  return {
    watchWindow,
    onSettingsChanged() {
      applyLoginItem();
      buildMenu();
      lastTooltip = '';
      refresh();
    },
    stop() {
      clearInterval(timer);
      if (!tray.isDestroyed()) tray.destroy();
    },
  };
}

module.exports = { setupBackground, summarize, tooltip, HIDDEN_FLAG };
