const { app, BrowserWindow, ipcMain, dialog, shell, session, clipboard, Tray, Menu, nativeImage, Notification, nativeTheme, safeStorage, net, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('crypto');
const YtDlpManager = require('./yt-dlp-manager');
const { TaskStore } = require('./task-store');
const { SimpleStore } = require('./simple-store');
const { secretBox } = require('./secret-box');
const { ProxySessions, signInToProxy, carriedByChromium, chromiumFetch } = require('./proxy-session');
const { setCookieVault, useCookieFile } = require('./cookie-vault');
const { normalizeSettings, networkArguments } = require('./settings');
const { Aria2Engine } = require('./aria2-engine');
const { probeUrl, isDownloadLink } = require('./url-router');
const { verifyFile } = require('./checksum');
const { grabSite } = require('./site-grabber');
const { BridgeServer, sanitizeLinks } = require('./bridge-server');
const { NativeBridge, toNetscape, cleanCookies } = require('./native-bridge');
const { SafariPairing, SharedSessions } = require('./safari-link');
const { lendSession } = require('./lent-sessions');
const macUpdate = require('./mac-update');
const { installNativeHost, isAllowedCaller, shippedExtension } = require('./native-setup');
const { setupDesktopIntegration } = require('./desktop-integration');
const { ReviewPrompt } = require('./review-prompt');
const { License } = require('./license');
const { AppUpdater } = require('./app-updater');
const { setupDvr } = require('./dvr');
const { queuedLiveCheck } = require('./live-check');
const { LiveRecorder } = require('./live-recorder');
const { AutomaticChannels } = require('./automatic-channels');
const { COOKIE_FIXABLE } = require('./ytdlp-errors');
const { fetchTwitchFollows } = require('./twitch-follows');
const binaries = require('./binaries');
const { setupBackground, HIDDEN_FLAG } = require('./background');
const { SiteLogin, SITES, browserUserAgent, allowedInSignIn } = require('./site-login');
const { applyMacMenu, windowChrome, offerMoveToApplications } = require('./mac-app');
const { scheduleLeftoverCleanup } = require('./temp-cleanup');
const { oldestRunStart, runCount } = require('./yt-dlp-runs');
const { markFromInternet, isRisky } = require('./web-mark');
const { ApprovedPaths } = require('./approved-paths');
const { guardIpc, fromMainFrame } = require('./ipc-guard');
const browserInstall = require('./browser-install');

// The installed app does not start with debugging switches: they would let anyone drive it from
// outside (the licence included). Development runs keep them.
if (app.isPackaged && process.argv.some(arg => /^--(inspect|remote-debugging|js-flags)/i.test(arg))) {
  process.exit(1); // at once: nothing below may run (the single-instance lock would wake the open app)
}

// Force the same consistent userData path across all environments
const appDataPath = path.join(app.getPath('appData'), 'LiveAndVODDownloader');
app.setPath('userData', appDataPath);

// One instance per profile: two would write the same download list and fight over the same files.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();

// What is kept on disk and must not be readable in a copy of it: encrypted with the account's key.
const secrets = secretBox(safeStorage);
// macOS: the record of the yt-dlp Aval installed is sealed the same way (see ytdlp-mac.js).
if (process.platform === 'darwin') require('./ytdlp-mac').protect(secrets);
const store = new SimpleStore('config', () => app.getPath('userData'), { secrets: ['bridge_token', 'license_key'], box: secrets });

// Download records survive restarts; interrupted downloads come back paused.
const taskStore = new TaskStore(path.join(appDataPath, 'tasks.json'));
taskStore.load();

// The folders and files the user chose: the only paths the window may name (approved-paths.js).
const approvedPaths = new ApprovedPaths({
  store,
  ownFolders: () => [app.getPath('downloads')],
  readFolders: () => [path.join(appDataPath, 'accounts'), path.join(appDataPath, 'browser-sessions')],
});
approvedPaths.seedOnce({
  folders: [
    store.get('output_folder', ''),
    ...((store.get('settings', {}) || {}).siteRules || []).map((rule) => rule && rule.folder),
    ...(Array.isArray(store.get('watchlist', [])) ? store.get('watchlist', []) : []).map((item) => item && item.outputFolder),
    ...taskStore.all().flatMap((record) => [record.options && record.options.baseFolder, record.options && record.options.outputFolder]),
  ],
  files: taskStore.all().flatMap((record) => [record.options && record.options.cookieFilePath, record.options && record.options.torrentFile]),
});

function getSettings() {
  return normalizeSettings(store.get('settings', {}));
}

let mainWindow;
// Requests are only taken from the app's own page (see ipc-guard.js). Set before any handler.
guardIpc(ipcMain, (event) => fromMainFrame(event, mainWindow));
let dlManager = null;
let desktop = null;
let bridge = null;
// Native channel with the extension: pairing without a code, and the browser's sessions.
let nativeBridge = null;
// One site's browser cookies, kept only while the app runs (deleted at start and at quit).
const browserSessionDir = path.join(appDataPath, 'browser-sessions');
// Safari: sign-ins the user shared from the extension's popup, in the same folder.
const sharedSessions = new SharedSessions({ dir: browserSessionDir, toNetscape, cleanCookies });
const forgetBrowserSessions = () => {
  sharedSessions.clear();
  try { fs.rmSync(browserSessionDir, { recursive: true, force: true }); } catch (_) { /* in use */ }
};
let safariPairing = null;
let dvr = null;
let background = null;

// Development-only license overrides come from the environment, and only when running from the
// sources: the installed app ignores them, whatever its environment holds.
const license = new License({
  store,
  userDataDir: appDataPath,
  masterKeys: app.isPackaged ? [] : (process.env.LIVEVOD_MASTER_KEYS || '').split(',').map(key => key.trim()).filter(Boolean),
});
// The app's own lookups (is there an update, of Aval or of yt-dlp?) follow the proxy setting
// too, through Chromium's network. Two cases stay direct: a SOCKS proxy with a password, which
// Chromium cannot use (an app that can no longer update itself would be worse), and the licence
// check, which names its buyer to the shop whatever the route.
const viaProxy = () => carriedByChromium(getSettings().proxy);
const throughChromium = chromiumFetch(net);
const appFetch = (url, init) => (viaProxy() ? app.whenReady().then(() => throughChromium(url, init)) : fetch(url, init));

const updater = new AppUpdater({
  getWindow: () => mainWindow,
  fetchFn: appFetch,
  request: (url, onResponse) => {
    if (!viaProxy()) return require('https').get(url, onResponse);
    const request = net.request(url);
    request.on('response', onResponse);
    request.end();
    return request;
  },
  // The banner shows in the window; a notification tells it when the app sits in the tray.
  onNewVersion: (version) => {
    if (!getSettings().notifications || !Notification.isSupported()) return;
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()) return;
    const fr = getSettings().language === 'fr';
    const notification = new Notification({
      title: fr ? `Aval ${version} est disponible` : `Aval ${version} is available`,
      body: fr ? 'Ouvrez l\'app pour installer la mise à jour.' : 'Open the app to install the update.',
    });
    notification.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    });
    notification.show();
  },
});

// Accounts signed in from the app (Twitch, YouTube): each has its own session, apart from the app's.
const configuredSessions = new Set();
function accountSession(site) {
  const ses = session.fromPartition(`persist:account-${site}`);
  if (!configuredSessions.has(site)) {
    configuredSessions.add(site);
    ses.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    // A sign-in window never downloads anything.
    ses.on('will-download', (event) => event.preventDefault());
    ses.setUserAgent(browserUserAgent(app.userAgentFallback));
  }
  return ses;
}

function createSignInWindow(site, ses) {
  const win = new BrowserWindow({
    width: 500,
    height: 760,
    parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    title: SITES[site].label,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  });
  // Sign-in pages stay in this window, on the site and the accounts it signs in with. Any
  // other https page opens in the browser, where its address shows (see allowedInSignIn).
  const elsewhere = (url) => { if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {}); };
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (allowedInSignIn(site, url)) win.loadURL(url);
    else elsewhere(url);
    return { action: 'deny' };
  });
  const guard = (event, url) => {
    if (allowedInSignIn(site, url)) return;
    event.preventDefault();
    elsewhere(url);
  };
  win.webContents.on('will-navigate', guard);
  win.webContents.on('will-redirect', guard);
  // The page cannot pose as another site: the title is the site's name and the host shown.
  const showHost = () => {
    if (win.isDestroyed()) return;
    let host = '';
    try { host = new URL(win.webContents.getURL()).hostname; } catch { /* not loaded yet */ }
    win.setTitle(host ? `${SITES[site].label} — ${host}` : SITES[site].label);
  };
  win.webContents.on('page-title-updated', (event) => { event.preventDefault(); showHost(); });
  win.webContents.on('did-navigate', showHost);
  win.webContents.on('did-navigate-in-page', showHost);
  return win;
}

// The proxy of the settings also carries what the windows load (thumbnails, avatars, sign-ins).
const proxies = new ProxySessions({
  getProxy: () => getSettings().proxy,
  // The address the app asks for its own updates: nothing new is contacted.
  signIn: signInToProxy(net, 'https://github.com/'),
  log: (message) => console.warn(`[Proxy] ${message}`) });
app.on('login', (event, _webContents, _details, authInfo, callback) => proxies.onLogin(event, authInfo, callback));

const siteLogin = new SiteLogin({
  userDataDir: appDataPath, getSession: accountSession, createWindow: createSignInWindow,
  box: secrets, isBusy: () => runCount() > 0, prepareSession: (ses) => proxies.add(ses),
});
setCookieVault(siteLogin.vault);

/**
 * Browsers whose cookies yt-dlp can read here. Chrome, Edge and Brave lock and encrypt
 * theirs (app-bound encryption) on Windows, so only Firefox, when installed, is offered.
 */
function cookieSources() {
  const home = os.homedir();
  const folders = process.platform === 'win32'
    ? [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Mozilla', 'Firefox', 'Profiles')]
    : process.platform === 'darwin'
    ? [path.join(home, 'Library', 'Application Support', 'Firefox', 'Profiles')]
    // Linux: the usual package, Ubuntu's Snap and the Flatpak (yt-dlp reads all three).
    : [path.join(home, '.mozilla', 'firefox'), path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'),
      path.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox')];
  const firefox = folders.some((profiles) => {
    try { return fs.readdirSync(profiles).length > 0; } catch (_) { return false; /* not installed */ }
  });
  return { firefox };
}

/**
 * yt-dlp uses the account signed in from the app for that site, unless the user
 * picked a browser or a cookies.txt for this download. Files (aria2) never do.
 */
function withAccountCookies(url, options) {
  if (!options || typeof options !== 'object' || options.engine === 'aria2') return options;
  if (options.useCookies && options.cookieBrowser && options.cookieBrowser !== 'none') return options;
  const account = siteLogin.cookieFileFor(url);
  if (!account) return options;
  return { ...options, useCookies: true, cookieBrowser: 'file', cookieFilePath: account.file, account: account.site };
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production' && !process.env.ELECTRON_IS_PACKAGED;

/** Window background per theme, so the window never flashes white before the page paints. */
const WINDOW_BACKGROUND = { light: '#ffffff', dark: '#0c1214' };

function applyTheme() {
  nativeTheme.themeSource = getSettings().theme;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(nativeTheme.shouldUseDarkColors ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light);
  }
}

function createWindow({ hidden = false } = {}) {
  nativeTheme.themeSource = getSettings().theme;
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: nativeTheme.shouldUseDarkColors ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light,
    title: 'Aval',
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      // The preload only uses contextBridge/ipcRenderer, so the renderer can be fully sandboxed.
      sandbox: true,
      webviewTag: false,
      // No developer tools in the installed app: they would let the window go around its own screens.
      devTools: isDev,
      // The window keeps the download list up to date while hidden.
      backgroundThrottling: false,
    },
    autoHideMenuBar: true,
    show: !hidden,
    // macOS: traffic lights over the sidebar, no separate title bar.
    ...windowChrome(),
  });
  if (background) background.watchWindow(mainWindow);

  // The window shows the app and nothing else: a link opens in the browser, and only a web link.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    // A reload of the app's own page (dev server) is the only navigation allowed.
    if (url !== mainWindow.webContents.getURL()) event.preventDefault();
  });

  // Only from the sources: the installed app always loads its own files.
  if (isDev) {
    const devServerUrl = 'http://localhost:5173';
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

ipcMain.handle('get-app-version', () => app.getVersion());

// Free space on the drive of a folder, for the status bar.
ipcMain.handle('get-free-space', async (_event, folder) => {
  if (typeof folder !== 'string' || !folder) return null;
  let dir = path.resolve(folder);
  for (let i = 0; i < 40; i++) {
    try {
      const stats = await fs.promises.statfs(dir);
      return { free: stats.bavail * stats.bsize, total: stats.blocks * stats.bsize };
    } catch {
      // The folder may not exist yet: its parent is on the same drive.
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  }
  return null;
});

ipcMain.handle('get-downloads-path', () => app.getPath('downloads'));

ipcMain.handle('get-tasks', () => taskStore.all());

// Torrents with several files wait for the user's choice before downloading.
ipcMain.handle('get-file-choices', () => (dlManager ? dlManager.pendingFileChoices() : []));
ipcMain.handle('select-torrent-files', async (_event, id, indexes) => {
  if (!dlManager || typeof id !== 'string' || !Array.isArray(indexes) || indexes.length > 100000) return { success: false, error: 'NO_CHOICE_PENDING' };
  try {
    return await dlManager.selectTorrentFiles(id, indexes);
  } catch (error) {
    return { success: false, error: 'ARIA2' };
  }
});

// Decides whether a link is a plain file (aria2, multi-connection) or a page
// that yt-dlp must extract. No network probe when a proxy is set, so the
// probe never goes around it.
ipcMain.handle('probe-url', (_event, url) => {
  if (typeof url !== 'string' || url.length > 4096) return { kind: 'media' };
  return probeUrl(url.trim(), { allowNetwork: !getSettings().proxy });
});

ipcMain.handle('clear-history', () => {
  taskStore.clearHistory();
  return taskStore.all();
});

ipcMain.handle('get-settings', () => getSettings());

// The browser extension ships with the app (Chrome, Edge, Brave). A browser only installs it
// on the user's own action, so the app shows where it is and how to load it.
const bundledExtensionDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'extension') : path.join(__dirname, '../dist-extension/app'));
/**
 * macOS: the browser's folder picker cannot open a folder inside Aval.app. Linux: an AppImage
 * is mounted at a new place each time it starts, and a browser loads the extension from where
 * it was picked. So on both the extension is kept up to date in the app's data folder and
 * loaded from there (same place after updates). Windows installs to a place that stays.
 */
function extensionDir() {
  const bundled = bundledExtensionDir();
  if (process.platform === 'win32' || !app.isPackaged) return bundled;
  const copy = path.join(appDataPath, 'browser-extension');
  // Refreshed once per app version (the copy then matches the app that answers it).
  const stampFile = path.join(appDataPath, 'browser-extension.version');
  try {
    let stamp = '';
    try { stamp = fs.readFileSync(stampFile, 'utf8'); } catch { /* first time */ }
    if (stamp !== app.getVersion() || !fs.existsSync(path.join(copy, 'manifest.json'))) {
      fs.rmSync(copy, { recursive: true, force: true });
      fs.cpSync(bundled, copy, { recursive: true });
      fs.writeFileSync(stampFile, app.getVersion());
    }
    return copy;
  } catch (error) {
    console.error('[Extension] copy failed:', error.message);
    return bundled;
  }
}
ipcMain.handle('extension-folder', (_event, action) => {
  const dir = extensionDir();
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) return { success: false, error: 'EXTENSION_MISSING' };
  if (action === 'open') shell.openPath(dir);
  if (action === 'copy') clipboard.writeText(dir);
  if (action === 'copy-address') clipboard.writeText('chrome://extensions');
  return { success: true, path: dir };
});

// Installing the extension shipped with the app, with the user's hand on the last gestures: the
// app lists the browsers that can take it, then for the one chosen copies the address of the
// extensions page and starts the browser (browser-install.js says what it cannot and never does).
ipcMain.handle('extension-install', (_event, action, id) => {
  const dir = extensionDir();
  const ready = fs.existsSync(path.join(dir, 'manifest.json'));
  const browsers = ready ? browserInstall.findBrowsers() : [];
  const linked = extensionIsKnown();
  if (action === 'open') {
    if (!ready || typeof id !== 'string') return { success: false };
    // A browser whose store lists the extension is opened on that page; the others get the
    // address of their extensions page to paste.
    const store = (browsers.find(browser => browser.id === id) || {}).store;
    clipboard.writeText(store || browserInstall.EXTENSIONS_PAGE);
    return { success: browserInstall.openBrowser(id, { browsers }), path: dir };
  }
  return { success: ready, path: dir, linked, browsers: browsers.map(browser => ({ id: browser.id, name: browser.name, store: browser.store, direct: browser.direct })) };
});

/**
 * Linked now, or before: it is remembered, so a closed browser does not bring the proposal back.
 * The settings show the same answer: on a Mac a token exists before any extension (Safari's).
 */
function extensionIsKnown() {
  return browserInstall.extensionKnown({
    connected: nativeBridge ? nativeBridge.connected().length : 0,
    seen: store.get('extension_seen', false) === true,
    paired: Boolean(bridge && bridge.isPaired()),
  });
}

// Browser extension pairing: a short one-time code typed in the extension popup.
ipcMain.handle('bridge-status', () => ({
  port: bridge ? bridge.port : null,
  paired: bridge ? bridge.isPaired() : false,
  known: extensionIsKnown(),
}));
ipcMain.handle('bridge-pairing-code', () => (bridge ? bridge.createPairingCode() : null));
/** A browser has shown it has the extension: kept, so the app stops proposing it. */
function extensionSeen() {
  if (store.get('extension_seen', false) === true) return;
  store.set('extension_seen', true);
  // An extension that came by the bridge alone (Safari, a pairing code) opens no native
  // channel: the window is told here, so the reminder leaves without waiting for a restart.
  sendToRenderer('native-status', nativeStatus());
}
const nativeStatus = () => ({ browsers: nativeBridge ? nativeBridge.connected().length : 0, shared: sharedSessions.size, seen: store.get('extension_seen', false) === true });
ipcMain.handle('native-status', () => nativeStatus());

// When a link needs an account: the session of a browser where the user is signed in,
// for that site only and with the user's consent in the browser. Written for yt-dlp.
ipcMain.handle('browser-session', async (_event, url) => {
  // Shared by the user from Safari for this site: no need to ask a browser.
  const shared = sharedSessions.fileFor(url);
  if (shared) return { file: shared };
  if (!nativeBridge) return { error: 'NO_EXTENSION' };
  const answer = await nativeBridge.cookiesFor(String(url || ''));
  if (!answer.cookies) return { error: answer.error || 'NO_SESSION' };
  if (!answer.cookies.length) return { error: 'NO_SESSION' };
  const inUse = dlManager ? [...dlManager.tasks.values()].map(task => task.options && task.options.cookieFilePath) : [];
  const file = lendSession(browserSessionDir, String(url), toNetscape(answer.cookies), inUse);
  console.log(`[Native] browser session for ${new URL(String(url)).hostname} (${answer.cookies.length} cookies)`);
  return { file };
});

ipcMain.handle('bridge-revoke', () => {
  if (bridge) bridge.revoke();
  // No browser is linked any more: the app proposes the extension again.
  store.set('extension_seen', false);
  // Extensions on the native channel are Aval's own: they get the new token at once.
  if (nativeBridge) nativeBridge.refresh();
  if (safariPairing) safariPairing.refresh();
  // A browser on the native channel is still there, and has the new token already.
  return { port: bridge ? bridge.port : null, paired: bridge ? bridge.isPaired() : false, known: extensionIsKnown() };
});

ipcMain.handle('set-settings', (_event, patch) => {
  const previous = getSettings();
  const next = normalizeSettings(patch, previous);
  store.set('settings', next);
  if (next.proxy !== previous.proxy) proxies.refresh();
  if (dlManager) dlManager.applySettings(next);
  if (desktop) desktop.onSettingsChanged();
  if (background) background.onSettingsChanged();
  if (nativeBridge) nativeBridge.refresh();
  if (safariPairing) safariPairing.refresh();
  applyTheme();
  refreshMacMenu();
  return next;
});

// File actions take a task id, never a raw path, so the renderer can only
// open files this app downloaded itself.
function taskDestination(id) {
  const destination = typeof id === 'string' ? taskStore.get(id)?.destination : null;
  return destination && fs.existsSync(destination) ? destination : null;
}

ipcMain.handle('open-task-file', async (_event, id) => {
  const destination = taskDestination(id);
  if (!destination) return { success: false, error: 'FILE_NOT_FOUND' };
  // A downloaded program or shortcut (a "Facture.pdf.lnk" shows as "Facture.pdf"): say what
  // it is before it runs, and make sure the system's own warning applies too.
  const record = taskStore.get(id) || {};
  await markFromInternet(destination, { url: record.url }, { roots: [app.getPath('downloads')], keepExisting: true }).catch(() => 0);
  if (isRisky(destination)) {
    const fr = getSettings().language === 'fr';
    const name = path.basename(destination);
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: fr ? ['Annuler', 'Ouvrir quand même'] : ['Cancel', 'Open anyway'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Aval',
      message: fr ? `« ${name} » est un programme ou un raccourci.` : `"${name}" is a program or a shortcut.`,
      detail: fr
        ? 'L\'ouvrir lance ce qu\'il contient sur votre ordinateur. Ne continuez que si vous faites confiance au site d\'où il vient.'
        : 'Opening it runs what it contains on your computer. Only continue if you trust the site it came from.',
    });
    if (answer.response !== 1) return { success: false, error: 'CANCELLED' };
  }
  const error = await shell.openPath(destination);
  return error ? { success: false, error } : { success: true };
});

ipcMain.handle('show-task-in-folder', (_event, id) => {
  const destination = taskDestination(id);
  if (!destination) return { success: false, error: 'FILE_NOT_FOUND' };
  shell.showItemInFolder(destination);
  return { success: true };
});

// Checksum of a downloaded file (by task id), compared with a pasted value if any.
ipcMain.handle('verify-checksum', async (_event, id, expected) => {
  const destination = taskDestination(id);
  if (!destination) return { success: false, error: 'FILE_NOT_FOUND' };
  if (!fs.statSync(destination).isFile()) return { success: false, error: 'NOT_A_FILE' };
  try {
    return await verifyFile(destination, typeof expected === 'string' ? expected.slice(0, 300) : '');
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Site grabber: lists the files linked from a page (and its sub-pages at depth 2).
// The user then picks what to download. No crawl through a configured proxy:
// Node's fetch would go around it.
ipcMain.handle('grab-site', async (_event, url, options = {}) => {
  if (!license.limits.proFeatures) return { success: false, error: 'PLAN_PRO_ONLY' };
  if (getSettings().proxy) return { success: false, error: 'GRAB_PROXY' };
  if (typeof url !== 'string' || url.length > 4096) return { success: false, error: 'INVALID_URL' };
  try {
    const depth = options && options.depth === 2 ? 2 : 1;
    const result = await grabSite(url.trim(), { depth });
    if (result.links.length === 0) return { success: false, error: 'GRAB_NO_LINKS', pages: result.pages };
    const data = sanitizeLinks({ source: 'page', pageUrl: result.pageUrl, referer: result.pageUrl, links: result.links });
    return { success: true, pages: result.pages, data };
  } catch (error) {
    return { success: false, error: error.message === 'INVALID_URL' || error.message === 'PAGE_UNREACHABLE' ? error.message : 'GRAB_FAILED' };
  }
});

ipcMain.handle('select-torrent-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Torrent / Metalink', extensions: ['torrent', 'metalink', 'meta4'] }],
  });
  if (result.canceled) return null;
  approvedPaths.approveFile(result.filePaths[0]);
  return result.filePaths[0];
});

// A file dropped on the window (sent by the preload script, see pathForFile): only a
// torrent or metalink description is taken this way.
ipcMain.on('file-dropped', (_event, filePath) => {
  if (typeof filePath === 'string' && /\.(torrent|metalink|meta4)$/i.test(filePath)) approvedPaths.approveFile(filePath);
});

// Files produced by the cutter, the only raw paths the renderer may reveal.
const producedFiles = new Set();
ipcMain.handle('reveal-produced-file', (_event, filePath) => {
  if (!producedFiles.has(filePath) || !fs.existsSync(filePath)) return { success: false, error: 'FILE_NOT_FOUND' };
  shell.showItemInFolder(filePath);
  return { success: true };
});

ipcMain.handle('select-cookie-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Text Files', extensions: ['txt'] }],
    title: getSettings().language === 'fr' ? 'Sélectionner le fichier cookies.txt' : 'Select your cookies.txt file'
  });
  if (result.canceled) return null;
  approvedPaths.approveFile(result.filePaths[0]);
  return result.filePaths[0];
});

// No file given: the Twitch account signed in to the app.
ipcMain.handle('fetch-twitch-follows', (_event, cookieFilePath) => fetchTwitchFollows(
  // A cookies file the user picked, else the Twitch account signed in from the app.
  (cookieFilePath && approvedPaths.fileAllowed(cookieFilePath) ? cookieFilePath : '')
    || useCookieFile((siteLogin.cookieFileFor('https://www.twitch.tv/') || {}).file || ''),
  // With a proxy, Twitch is asked through it (Chromium's network, which follows the setting).
  getSettings().proxy ? { fetchFn: (url, options) => net.fetch(url, options) } : {},
));

/** macOS menu bar, in the app's language: its commands open screens of the window. */
function refreshMacMenu() {
  if (process.platform !== 'darwin') return;
  applyMacMenu({
    app, Menu, shell, isDev,
    language: getSettings().language,
    send: (command) => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      sendToRenderer('menu-command', command);
    },
  });
}

app.whenReady().then(async () => {
  if (!isFirstInstance) return;
  // macOS: run from Applications, not from the disk image (the app quits and starts again there).
  if (await offerMoveToApplications({ app, dialog, store, language: getSettings().language })) return;
  // Before any window loads an image.
  await proxies.add(session.defaultSession);
  refreshMacMenu();
  // Windows and Linux: the window has no menu bar of its own, and Electron's default one opens the
  // developer tools (Ctrl+Shift+I). Copy and paste in text fields work without it.
  if (process.platform !== 'darwin' && !isDev) Menu.setApplicationMenu(null);
  // Temporary folders that stopped yt-dlp runs left behind (tens of MB each): cleared in the
  // background soon after startup, then every hour without touching those of running downloads.
  scheduleLeftoverCleanup({ oldestRunStart, log: (line) => console.log(line) });
  // The accounts' cookies left in clear by an older version, or by a run that was cut short.
  siteLogin.vault.sealIdle({ force: true });
  setInterval(() => siteLogin.vault.sealIdle(), 30_000).unref();
  await license.init();
  license.registerIpc(ipcMain, (url) => shell.openExternal(url));
  // The request for a review: a week after the first launch, which the trial's clock knows.
  new ReviewPrompt({ store, firstLaunch: () => license.trial.start(), open: (url) => shell.openExternal(url) }).registerIpc(ipcMain);

  // Every download start goes through here: the signed-in account's cookies are added.
  function startDownload(id, url, rawOptions) {
    return Boolean(dlManager && dlManager.download(id, url, withAccountCookies(url, rawOptions)));
  }

  // The plan changes when a key is activated and when the trial ends: the engines and the window follow.
  let knownStatus = license.status;
  const followPlan = () => {
    if (license.status === knownStatus) return;
    knownStatus = license.status;
    if (dlManager) dlManager.applyPlan();
    if (desktop) desktop.onSettingsChanged();
    sendToRenderer('license-updated', license.snapshot());
  };
  ipcMain.handle('activate-license', async (_event, key) => {
    const result = await license.activate(key);
    followPlan();
    return result;
  });
  ipcMain.handle('release-license', async () => {
    const result = await license.release();
    followPlan();
    return result;
  });
  setInterval(followPlan, 10 * 60 * 1000).unref();
  // The key is checked again every 12 hours while the app runs, not only at startup.
  setInterval(() => license.refresh().then(followPlan, () => {}), 12 * 60 * 60 * 1000).unref();

  // yt-dlp goes through the user's proxy for live checks too (no speed limit there).
  const liveCheckArgs = () => networkArguments({ ...getSettings(), speedLimitKBps: 0 });

  ipcMain.on('start-download', (_event, id, url, options) => {
    startDownload(id, url, options);
  });

  // Re-encodes for Twitch, only on the user's click: the finished file if there is one, else
  // the best version the site offers. A separate task, so the original record and file are untouched.
  ipcMain.handle('reencode-task', (_event, id) => {
    const record = typeof id === 'string' ? taskStore.get(id) : null;
    if (!dlManager || !record || record.options?.outputProfile !== 'twitch') return { success: false, error: 'TASK_NOT_FOUND' };
    const file = record.twitchReport ? taskDestination(id) : null;
    if (!file && !String(record.errorMsg || '').startsWith('TWITCH_NO_H264')) return { success: false, error: 'TWITCH_SOURCE_MISSING' };
    const { reencodeSource: _previous, ...base } = record.options;
    const title = record.title;
    const options = withAccountCookies(record.url, { ...base, title, reencode: true, ...(file ? { reencodeSource: file } : {}) });
    const newId = randomUUID();
    sendToRenderer('download-added', { id: newId, url: record.url, options, title });
    return { success: dlManager.download(newId, record.url, options), id: newId };
  });

  ipcMain.handle('update-ytdlp', () => (dlManager ? dlManager.updateYtDlp() : { success: false }));

  ipcMain.on('cancel-download', (event, id) => {
    if (dlManager) dlManager.cancel(id);
  });

  ipcMain.on('stop-live', (event, id) => {
    if (dlManager) dlManager.stopLive(id);
  });

  ipcMain.on('pause-download', (event, id) => {
    if (dlManager) dlManager.pause(id);
  });

  ipcMain.on('resume-download', (event, id) => {
    if (dlManager) dlManager.resume(id);
  });

  ipcMain.on('remove-download', (event, id) => {
    if (dlManager) dlManager.remove(id);
  });

  // One check and one decision to record for both lists of channels (see live-recorder.js).
  const automatic = new AutomaticChannels({ store, getLimits: () => dlManager.planLimits() });
  ipcMain.on('ticked-channels', (_event, urls) => automatic.setTicked(urls));
  const recorder = new LiveRecorder({ getManager: () => dlManager, startDownload, send: sendToRenderer, store, recordsItself: (url) => automatic.includes(url) });
  const checkChannel = async (url) => {
    if (!dlManager || typeof url !== 'string') return { state: 'unknown', code: 'UNKNOWN' };
    const recording = recorder.active(url);
    if (recording) return { state: 'recording', id: recording };
    let answer = await queuedLiveCheck(dlManager.getYtDlpPath(), url, liveCheckArgs());
    // The site wants to know who asks: the account signed in to the app, if there is one.
    const account = answer.state === 'unknown' && COOKIE_FIXABLE.has(answer.code) && siteLogin.cookieFileFor(url);
    if (account) answer = await queuedLiveCheck(dlManager.getYtDlpPath(), url, [...liveCheckArgs(), '--cookies', useCookieFile(account.file)]);
    if (answer.state === 'offline') recorder.offline(url);
    return answer;
  };
  ipcMain.handle('check-live', (_event, url) => checkChannel(url));
  ipcMain.handle('record-live', (_event, request) => {
    const { url, title, liveId, options, manual } = request && typeof request === 'object' ? request : {};
    if (typeof url !== 'string' || !isDownloadLink(url)) return { refused: 'INVALID_URL' };
    return recorder.record({
      url,
      title: typeof title === 'string' ? title.slice(0, 300) : url,
      liveId: typeof liveId === 'string' ? liveId.slice(0, 200) : '',
      options: options && typeof options === 'object' ? options : {},
      manual: manual === true,
    });
  });

  ipcMain.handle('get-video-info', async (event, url, rawOptions) => {
    const options = withAccountCookies(url, rawOptions || {});
    if (dlManager) return { ...(await dlManager.getVideoMetadata(url, options)), account: options.account || null };
    return { success: false, error: 'Manager not ready' };
  });

  ipcMain.handle('select-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory']
    });
    if (result.canceled) return null;
    approvedPaths.approveFolder(result.filePaths[0]);
    return result.filePaths[0];
  });

  ipcMain.handle('select-video-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'Videos', extensions: ['mp4', 'mkv', 'webm', 'mov'] }]
    });
    if (result.canceled) return null;
    approvedPaths.approveFile(result.filePaths[0]);
    return result.filePaths[0];
  });

  ipcMain.handle('ffmpeg-cut', async (_event, options) => {
    if (!dlManager) return { success: false, error: 'Manager not ready' };
    const result = await dlManager.ffmpegCutVideo(options || {});
    if (result.success) {
      producedFiles.add(result.dest);
      // A copy made by ffmpeg loses the source's "from the internet" mark.
      markFromInternet(result.dest, {}, { roots: [app.getPath('downloads')] }).catch(() => 0);
    }
    return result;
  });

  ipcMain.handle('get-saved-folder', () => {
    return store.get('output_folder', '');
  });

  dvr = setupDvr({
    ipcMain,
    store,
    getManager: () => dlManager,
    getSettings,
    getDefaultFolder: () => store.get('output_folder', '') || app.getPath('downloads'),
    getTicked: () => automatic.ticked() || [],
    checkChannel,
    recorder,
    send: sendToRenderer,
  });
  // Back from sleep: the channels are checked at once, after a moment for the network to return.
  powerMonitor.on('resume', () => setTimeout(() => {
    if (dvr) dvr.check();
    sendToRenderer('watch-now', {});
  }, 5000));

  ipcMain.on('save-output-folder', (event, folder) => {
    // Only a folder picked in the system dialog becomes the default one.
    if (approvedPaths.folderAllowed(folder)) store.set('output_folder', folder);
  });

  updater.registerIpc(ipcMain);
  siteLogin.registerIpc(ipcMain);
  ipcMain.handle('cookie-sources', () => cookieSources());

  // --- LOCAL BRIDGE FOR THE BROWSER EXTENSION ---
  const focusMainWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  };
  background = setupBackground({
    electron: { app, Tray, Menu, nativeImage },
    getWindow: () => mainWindow,
    showWindow: focusMainWindow,
    getSettings,
    getRecords: () => taskStore.all(),
    iconPath: path.join(__dirname, '../build/icon.png'),
    // macOS menu bar: a black-and-clear template image, tinted by the system (light or dark bar).
    trayTemplatePath: process.platform === 'darwin' ? path.join(__dirname, '../build/trayTemplate.png') : null,
    noticeShown: () => store.get('tray_notice_shown', false),
    showNotice: (title, body) => {
      if (!Notification.isSupported()) return;
      store.set('tray_notice_shown', true);
      new Notification({ title, body }).show();
    },
  });
  // Opening the app again shows the one already running.
  app.on('second-instance', focusMainWindow);
  // Started with the computer: stay in the notification area until asked for.
  // (macOS passes no arguments to a login item: it says so itself.)
  const startedHidden = process.argv.includes(HIDDEN_FLAG)
    || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin === true);
  const readyAt = Date.now();
  createWindow({ hidden: startedHidden });

  // What the user answered to a download handed over by the browser (see onLinks).
  const linkDecisions = new Map();
  ipcMain.on('browser-links-decision', (_event, requestId, decision) => {
    const resolve = linkDecisions.get(String(requestId));
    if (!resolve) return;
    linkDecisions.delete(String(requestId));
    resolve(decision === 'accepted' ? 'accepted' : 'declined');
  });

  bridge = new BridgeServer({
    getToken: () => store.get('bridge_token', ''),
    setToken: (token) => store.set('bridge_token', token),
    version: app.getVersion(),
    getLanguage: () => getSettings().language,
    log: (message) => console.log(`[Bridge] ${message}`),
    onExtension: extensionSeen,
    onIntercept: (data) => {
      console.log(`[Bridge] ${data.mode} stream request from the extension.`);
      sendToRenderer('extension-intercept', data);
      focusMainWindow();
    },
    onLinks: (data) => {
      console.log(`[Bridge] ${data.links.length} link(s) from the extension (${data.source}).`);
      // The extension waits for the user's answer before it gives up the browser's own copy.
      const requestId = randomUUID();
      sendToRenderer('browser-links', { ...data, requestId });
      focusMainWindow();
      return new Promise((resolve) => {
        linkDecisions.set(requestId, resolve);
        setTimeout(() => { if (linkDecisions.delete(requestId)) resolve('declined'); }, 10 * 60_000).unref();
      });
    },
    // Safari: a sign-in the user shared from the popup (the cookies are never logged).
    onSession: (data) => {
      // Only Safari shares a sign-in this way (it has no channel for the app to ask):
      // other browsers' extensions send cookies with each download instead.
      if (process.platform !== 'darwin') throw new Error('NOT_SUPPORTED');
      const { count } = sharedSessions.add(data);
      console.log(`[Bridge] sign-in shared for ${data.domains[0]} (${count} cookies)`);
      sendToRenderer('native-status', nativeStatus());
    },
  });
  forgetBrowserSessions();
  bridge.listen()
    .catch((error) => console.error('[Bridge] not started:', error.message))
    .then(async () => {
      const dir = path.join(appDataPath, 'native-host');
      nativeBridge = new NativeBridge({
        dir,
        isAllowedCaller,
        getPairing: (caller) => ({ token: bridge.tokenForExtension(), port: bridge.port, version: app.getVersion(), language: getSettings().language, ...shippedExtension(caller, extensionDir()) }),
        log: (message) => console.log(`[Native] ${message}`),
        onChange: () => {
          if (nativeBridge && nativeBridge.connected().length) extensionSeen();
          sendToRenderer('native-status', nativeStatus());
        },
      });
      // macOS: the extension in Safari pairs through the App Group (see safari-link.js).
      safariPairing = new SafariPairing({
        getPairing: () => ({ token: bridge.tokenForExtension(), port: bridge.port, language: getSettings().language }),
        isOwnBuild: async () => {
          const bundle = app.isPackaged ? macUpdate.currentBundle() : null;
          return bundle ? macUpdate.isOwnApp(bundle) : false;
        },
        log: (message) => console.log(`[Safari] ${message}`),
      });
      safariPairing.refresh();
      await nativeBridge.start();
      await installNativeHost({ dir }).catch((error) => console.error('[Native] host not declared:', error.message));
    });

  const aria2 = new Aria2Engine({ binPath: binaries.aria2Path(), dataDir: appDataPath, log: (message) => console.log(message) });
  dlManager = new YtDlpManager({ fetchFn: appFetch, getWindow: () => mainWindow, getLicenseStatus: () => license.status, taskStore, getSettings, aria2, paths: approvedPaths });
  dlManager.restore();
  dlManager.onLiveEnded = (task, status, error) => recorder.ended(task, status, error);
  dlManager.recoverLives();
  desktop = setupDesktopIntegration({ manager: dlManager, getSettings, getWindow: () => mainWindow, taskStore });
  dlManager.checkForUpdates();
  updater.start();

  app.once('before-quit', () => {
    updater.stop();
    if (background) background.stop();
    if (desktop) desktop.stop();
    if (dvr) dvr.stop();
    if (dlManager) dlManager.shutdown();
    if (bridge) bridge.close();
    if (nativeBridge) nativeBridge.stop();
    forgetBrowserSessions();
    siteLogin.vault.sealIdle({ force: true });
  });

  // macOS: a click on the Dock icon shows the window again, also when it was only hidden
  // (not the activation that comes with a start at login, which stays in the menu bar).
  app.on('activate', () => {
    if (startedHidden && Date.now() - readyAt < 3000) return;
    focusMainWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
