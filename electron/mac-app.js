'use strict';

// What makes Aval a Mac app: the standard menu bar (Aval, File, Edit, View, Window, Help) in
// the app's language, a window whose traffic lights sit over the sidebar, and the offer to
// move the app to the Applications folder. Nothing here runs on Windows or Linux.
// `electron` objects are passed in, so this can be tested without Electron.

const WEBSITE_URL = 'https://brahman1.github.io/DownloaderWebSite/';

const TEXTS = {
  fr: {
    about: 'À propos d\'Aval', settings: 'Réglages…', services: 'Services', hide: 'Masquer Aval', hideOthers: 'Masquer les autres',
    showAll: 'Tout afficher', quit: 'Quitter Aval', file: 'Fichier', batch: 'Ajouter plusieurs liens…', closeWindow: 'Fermer la fenêtre',
    edit: 'Édition', undo: 'Annuler', redo: 'Rétablir', cut: 'Couper', copy: 'Copier', paste: 'Coller', selectAll: 'Tout sélectionner',
    view: 'Présentation', downloads: 'Téléchargements', tools: 'Outils', fullScreen: 'Plein écran', reload: 'Recharger', devTools: 'Outils de développement',
    window: 'Fenêtre', minimize: 'Réduire', zoom: 'Zoom', front: 'Tout ramener au premier plan', help: 'Aide', website: 'Site web d\'Aval',
    moveTitle: 'Déplacer Aval dans le dossier Applications ?',
    moveDetail: "Aval fonctionne mieux depuis Applications : l'extension du navigateur le retrouve, et les mises à jour peuvent s'installer.",
    moveNow: 'Déplacer dans Applications', notNow: 'Pas maintenant', dontAsk: 'Ne plus demander',
  },
  en: {
    about: 'About Aval', settings: 'Settings…', services: 'Services', hide: 'Hide Aval', hideOthers: 'Hide Others',
    showAll: 'Show All', quit: 'Quit Aval', file: 'File', batch: 'Add Several Links…', closeWindow: 'Close Window',
    edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
    view: 'View', downloads: 'Downloads', tools: 'Tools', fullScreen: 'Toggle Full Screen', reload: 'Reload', devTools: 'Developer Tools',
    window: 'Window', minimize: 'Minimize', zoom: 'Zoom', front: 'Bring All to Front', help: 'Help', website: 'Aval Website',
    moveTitle: 'Move Aval to the Applications folder?',
    moveDetail: 'Aval works best from Applications: the browser extension finds it there, and updates can install themselves.',
    moveNow: 'Move to Applications', notNow: 'Not Now', dontAsk: 'Do not ask again',
  },
};

const textsFor = (language) => TEXTS[language === 'fr' ? 'fr' : 'en'];

/**
 * The menu bar. `send(command)` opens a screen of the app ('settings', 'downloads', 'tools', 'batch').
 * Edit keeps the system roles: without them ⌘C, ⌘V and ⌘A do nothing in the window's fields.
 */
function menuTemplate({ language, send, openWebsite, isDev = false }) {
  const t = textsFor(language);
  return [
    {
      label: 'Aval',
      submenu: [
        { role: 'about', label: t.about },
        { type: 'separator' },
        { label: t.settings, accelerator: 'Cmd+,', click: () => send('settings') },
        { type: 'separator' },
        { role: 'services', label: t.services },
        { type: 'separator' },
        { role: 'hide', label: t.hide },
        { role: 'hideOthers', label: t.hideOthers },
        { role: 'unhide', label: t.showAll },
        { type: 'separator' },
        { role: 'quit', label: t.quit },
      ],
    },
    {
      label: t.file,
      submenu: [
        { label: t.batch, accelerator: 'Cmd+N', click: () => send('batch') },
        { type: 'separator' },
        { role: 'close', label: t.closeWindow },
      ],
    },
    {
      label: t.edit,
      submenu: [
        { role: 'undo', label: t.undo },
        { role: 'redo', label: t.redo },
        { type: 'separator' },
        { role: 'cut', label: t.cut },
        { role: 'copy', label: t.copy },
        { role: 'paste', label: t.paste },
        { role: 'selectAll', label: t.selectAll },
      ],
    },
    {
      label: t.view,
      submenu: [
        { label: t.downloads, accelerator: 'Cmd+1', click: () => send('downloads') },
        { label: t.tools, accelerator: 'Cmd+2', click: () => send('tools') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t.fullScreen },
        // The page's own tools stay out of the released app.
        ...(isDev ? [{ type: 'separator' }, { role: 'reload', label: t.reload }, { role: 'toggleDevTools', label: t.devTools }] : []),
      ],
    },
    {
      label: t.window,
      role: 'window',
      submenu: [
        { role: 'minimize', label: t.minimize },
        { role: 'zoom', label: t.zoom },
        { type: 'separator' },
        { role: 'front', label: t.front },
      ],
    },
    {
      label: t.help,
      role: 'help',
      submenu: [{ label: t.website, click: openWebsite }],
    },
  ];
}

/** Sets (or refreshes, after a language change) the macOS menu bar and About panel. */
function applyMacMenu({ app, Menu, shell, language, send, isDev }) {
  app.setAboutPanelOptions({ applicationName: 'Aval', applicationVersion: app.getVersion(), version: '', website: WEBSITE_URL });
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ language, send, isDev, openWebsite: () => shell.openExternal(WEBSITE_URL) })));
}

/** Window options: macOS draws the traffic lights over the app's own top area. */
function windowChrome(platform = process.platform) {
  return platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 } } : {};
}

/**
 * Started from the disk image or Downloads, macOS runs Aval from a random read-only place
 * (App Translocation): the browser extension's link breaks once it quits and an update cannot
 * replace it. Offers the move once per launch, unless the user said not to ask again.
 * Returns true when the app is being moved (it quits and starts again from Applications).
 */
async function offerMoveToApplications({ app, dialog, store, language }) {
  if (process.platform !== 'darwin' || !app.isPackaged || app.isInApplicationsFolder()) return false;
  if (store.get('mac_move_declined', false)) return false;
  const t = textsFor(language);
  const { response, checkboxChecked } = await dialog.showMessageBox({
    type: 'question',
    message: t.moveTitle,
    detail: t.moveDetail,
    buttons: [t.moveNow, t.notNow],
    defaultId: 0,
    cancelId: 1,
    checkboxLabel: t.dontAsk,
  });
  if (response !== 0) {
    if (checkboxChecked) store.set('mac_move_declined', true);
    return false;
  }
  try {
    // Asks the user before replacing an older copy in Applications; relaunches from there.
    return app.moveToApplicationsFolder({ conflictHandler: () => true });
  } catch (error) {
    console.error('[mac] could not move to Applications:', error.message);
    return false;
  }
}

module.exports = { menuTemplate, applyMacMenu, windowChrome, offerMoveToApplications, WEBSITE_URL };
