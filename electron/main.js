const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const YtDlpManager = require('./yt-dlp-manager');
const { TaskStore } = require('./task-store');
const { normalizeSettings } = require('./settings');
const { Aria2Engine } = require('./aria2-engine');
const { probeUrl } = require('./url-router');
const { verifyFile } = require('./checksum');
const { grabSite } = require('./site-grabber');
const { sanitizeLinks } = require('./bridge-server');
const { networkArguments } = require('./settings');
const { setupDesktopIntegration } = require('./desktop-integration');
const { BridgeServer } = require('./bridge-server');

/** Bundled aria2c (Windows build), else the one on PATH (Homebrew, apt...). */
function resolveAria2Path() {
  const name = process.platform === 'win32' ? 'aria2c.exe' : 'aria2c';
  const bundled = app.isPackaged
    ? path.join(process.resourcesPath, 'bin', name)
    : path.join(__dirname, '../bin', name);
  return fs.existsSync(bundled) ? bundled : name;
}

class SimpleStore {
  constructor(name) {
    this.name = name;
  }
  
  get path() {
    return path.join(app.getPath('userData'), `${this.name}.json`);
  }

  get(key, defaultValue) {
    try {
      if (!fs.existsSync(this.path)) return defaultValue;
      const data = JSON.parse(fs.readFileSync(this.path, 'utf8'));
      return data[key] !== undefined ? data[key] : defaultValue;
    } catch (e) {
      return defaultValue;
    }
  }

  set(key, value) {
    try {
      const dir = path.dirname(this.path);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

      let data = {};
      if (fs.existsSync(this.path)) {
        try {
          data = JSON.parse(fs.readFileSync(this.path, 'utf8'));
        } catch (err) {
          // empty or corrupted file, ignore
        }
      }
      data[key] = value;
      fs.writeFileSync(this.path, JSON.stringify(data, null, 2));
    } catch (e) {
      // Create a debug fallback to see the error
      try {
        fs.writeFileSync(path.join(app.getPath('desktop'), 'store_error.txt'), e.toString());
      } catch (err2) {}
      console.error('Failed to save store', e);
    }
  }
  
  delete(key) {
    try {
      if (!fs.existsSync(this.path)) return;
      let data = {};
      try {
        data = JSON.parse(fs.readFileSync(this.path, 'utf8'));
      } catch (err) {}
      delete data[key];
      fs.writeFileSync(this.path, JSON.stringify(data, null, 2));
    } catch (e) {}
  }
}

// Force the same consistent userData path across all environments
const appDataPath = path.join(app.getPath('appData'), 'LiveAndVODDownloader');
app.setPath('userData', appDataPath);

const store = new SimpleStore('config');

// Download records survive restarts; interrupted downloads come back paused.
const taskStore = new TaskStore(path.join(appDataPath, 'tasks.json'));
taskStore.load();

function getSettings() {
  return normalizeSettings(store.get('settings', {}));
}

const LEMON_API = 'https://api.lemonsqueezy.com/v1/licenses/validate';
const BUY_URL_PRO = 'https://livestreamsownloadmanager.lemonsqueezy.com/checkout/buy/67d072dd-18ac-456c-827f-0c1f9e7c7c17';
const BUY_URL_ELITE = 'https://livestreamsownloadmanager.lemonsqueezy.com/checkout/buy/bfb97181-45cb-458f-b80a-9e050dd30a3a';

// Never ship a bypass key inside the packaged application. Development-only
// overrides are injected by the local environment and are absent in releases.
const MASTER_KEYS = (process.env.LIVEVOD_MASTER_KEYS || '')
  .split(',')
  .map(key => key.trim())
  .filter(Boolean);

let mainWindow;
let currentLicenseStatus = 'FREE'; 
let licenseDetails = null;
let dlManager = null;
let desktop = null;
let bridge = null;

async function validateLicense(key, isManualActivation = false) {
  if (!key || typeof key !== 'string') return { valid: false, status: 'FREE' };
  const cleanKey = key.trim();

  // 1. Master Key Override (only when manually entered in activation modal)
  if (isManualActivation && MASTER_KEYS.some(k => k.toLowerCase() === cleanKey.toLowerCase())) {
    store.set('last_validation', Date.now());
    store.set('license_key', cleanKey);
    return { valid: true, status: 'ELITE', master: true };
  }

  // 2. Validate with Lemon Squeezy API
  try {
    const res = await fetch(LEMON_API, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ license_key: cleanKey })
    });

    const data = await res.json();

    if (res.ok && data.valid) {
      store.set('last_validation', Date.now());
      store.set('license_key', cleanKey);

      const variant = (data.meta?.variant_name || data.meta?.product_name || '').toLowerCase();
      let status = 'PRO';
      if (variant.includes('elite')) {
        status = 'ELITE';
      } else if (variant.includes('pro')) {
        status = 'PRO';
      }
      store.set('license_tier', status);
      return { valid: true, status, data };
    } else {
      store.delete('license_key');
      return { valid: false, status: 'FREE', error: data.error || 'Clé de licence invalide ou non activée.' };
    }
  } catch (err) {
    // 3. Fallback: 7 days offline grace period
    const lastValid = store.get('last_validation');
    const savedKey = store.get('license_key');
    const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
    if (savedKey && savedKey === cleanKey && lastValid && (Date.now() - lastValid) < SEVEN_DAYS) {
      const savedTier = store.get('license_tier', 'PRO');
      return { valid: true, status: savedTier, offline: true };
    }
    store.delete('license_key');
    return { valid: false, status: 'FREE', error: 'Erreur réseau ou délai de grâce expiré.' };
  }
}

const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production' && !process.env.ELECTRON_IS_PACKAGED;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 1050,
    minWidth: 1200,
    minHeight: 900,
    title: 'Live & VOD Downloader',
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
    autoHideMenuBar: true,
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    require('electron').shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev || process.env.VITE_DEV_SERVER_URL) {
    const devServerUrl = 'http://localhost:5173';
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

ipcMain.handle('get-app-version', () => app.getVersion());

ipcMain.handle('get-downloads-path', () => app.getPath('downloads'));

ipcMain.handle('get-tasks', () => taskStore.all());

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

// Browser extension pairing: a short one-time code typed in the extension popup.
ipcMain.handle('bridge-status', () => ({
  port: bridge ? bridge.port : null,
  paired: bridge ? bridge.isPaired() : false,
}));
ipcMain.handle('bridge-pairing-code', () => (bridge ? bridge.createPairingCode() : null));
ipcMain.handle('bridge-revoke', () => {
  if (bridge) bridge.revoke();
  return { port: bridge ? bridge.port : null, paired: false };
});

ipcMain.handle('set-settings', (_event, patch) => {
  const next = normalizeSettings(patch, getSettings());
  store.set('settings', next);
  if (dlManager) dlManager.applySettings(next);
  if (desktop) desktop.onSettingsChanged();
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
  const error = await require('electron').shell.openPath(destination);
  return error ? { success: false, error } : { success: true };
});

ipcMain.handle('show-task-in-folder', (_event, id) => {
  const destination = taskDestination(id);
  if (!destination) return { success: false, error: 'FILE_NOT_FOUND' };
  require('electron').shell.showItemInFolder(destination);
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
  return result.canceled ? null : result.filePaths[0];
});

// Files produced by the cutter, the only raw paths the renderer may reveal.
const producedFiles = new Set();
ipcMain.handle('reveal-produced-file', (_event, filePath) => {
  if (!producedFiles.has(filePath) || !fs.existsSync(filePath)) return { success: false, error: 'FILE_NOT_FOUND' };
  require('electron').shell.showItemInFolder(filePath);
  return { success: true };
});

ipcMain.handle('select-cookie-file', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Text Files', extensions: ['txt'] }],
    title: 'Sélectionner le fichier cookies.txt'
  });
  if (result.canceled) return null;
  return result.filePaths[0];
});

// ── Twitch Followed Channels Fetcher ──────────────────────────────────
ipcMain.handle('fetch-twitch-follows', async (event, cookieFilePath) => {
  try {
    if (!cookieFilePath || !fs.existsSync(cookieFilePath)) {
      return { success: false, errorCode: 'FILE_NOT_FOUND', error: 'cookies.txt not found' };
    }

    // 1. Parse cookies.txt to extract auth-token
    const raw = fs.readFileSync(cookieFilePath, 'utf-8');
    let authToken = '';

    // Method A: Standard Netscape tab parsing
    const lines = raw.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
    for (const line of lines) {
      const parts = line.split('\t');
      if (parts.length >= 7) {
        const name = parts[5]?.trim();
        const value = parts[6]?.trim();
        if (name === 'auth-token' && value) {
          authToken = value;
          break;
        }
      }
    }

    // Method B: Regex fallback if tabs were normalized to spaces
    if (!authToken) {
      const match = raw.match(/auth-token[\t\s]+([a-zA-Z0-9_\-]+)/i);
      if (match) authToken = match[1];
    }

    if (!authToken) {
      return { success: false, errorCode: 'NO_TOKEN', error: 'auth-token not found in cookies.txt' };
    }

    // 2. Fetch followed channels via Twitch GQL API (Combined batch for live & followed channels)
    const TWITCH_GQL = 'https://gql.twitch.tv/gql';
    const CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

    const batchQuery = [
      {
        operationName: "FollowingLive_User",
        query: `query FollowingLive_User {
          currentUser {
            follows(first: 100) {
              edges {
                node {
                  id
                  login
                  displayName
                  profileImageURL(width: 70)
                  stream { id type }
                }
              }
            }
          }
        }`
      },
      {
        operationName: "FollowedChannels",
        query: `query FollowedChannels {
          currentUser {
            follows(first: 100) {
              edges {
                node {
                  id
                  login
                  displayName
                  profileImageURL(width: 70)
                }
              }
            }
          }
        }`
      }
    ];

    const res = await fetch(TWITCH_GQL, {
      method: 'POST',
      headers: {
        'Client-ID': CLIENT_ID,
        'Authorization': `OAuth ${authToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(batchQuery)
    });

    const dataArray = await res.json();
    let allChannelsMap = new Map();

    if (Array.isArray(dataArray)) {
      dataArray.forEach(data => {
        const follows = data?.data?.currentUser?.follows;
        if (follows && follows.edges) {
          follows.edges.forEach(edge => {
            const node = edge?.node;
            if (node && node.login && !allChannelsMap.has(node.login.toLowerCase())) {
              allChannelsMap.set(node.login.toLowerCase(), {
                login: node.login,
                displayName: node.displayName || node.login,
                profileImage: node.profileImageURL || undefined,
                isLive: !!(node.stream && node.stream.id),
                url: `https://www.twitch.tv/${node.login}`
              });
            }
          });
        }
      });
    }

    const allChannels = Array.from(allChannelsMap.values());

    if (allChannels.length === 0) {
      return { success: false, errorCode: 'TOKEN_EXPIRED', error: 'Token expired or invalid' };
    }

    return { 
      success: true, 
      channels: allChannels, 
      total: allChannels.length
    };

  } catch (err) {
    return { success: false, error: `Erreur: ${err.message || err}` };
  }
});

const { execSync } = require('child_process');

class PersistentQuotaManager {
  constructor() {
    let globalDir = '';
    if (process.platform === 'win32') {
      const progData = process.env.PROGRAMDATA || 'C:\\ProgramData';
      try {
        const testDir = path.join(progData, 'LiveAndVODDownloader');
        if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
        globalDir = testDir;
      } catch (e) {
        // Fallback to user appData if ProgramData is not writable (e.g. per-user install without admin)
        globalDir = path.join(app.getPath('appData'), 'LiveAndVODDownloader');
      }
    } else if (process.platform === 'darwin') {
      const home = process.env.HOME || require('os').homedir();
      globalDir = path.join(home, 'Library', 'Application Support', 'LiveAndVODDownloader');
    } else {
      const home = process.env.HOME || require('os').homedir();
      globalDir = path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'LiveAndVODDownloader');
    }
    this.globalFile = path.join(globalDir, '.sys_quota.json');
  }

  getUsedCount() {
    let count = 0;
    
    // 1. Check userData store
    const localVal = store.get('trial_used_count', 0);
    if (typeof localVal === 'number' && localVal > count) {
      count = localVal;
    }

    // 2. Check Global store (ProgramData or ~/.config)
    try {
      if (fs.existsSync(this.globalFile)) {
        const raw = fs.readFileSync(this.globalFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.used === 'number' && parsed.used > count) {
          count = parsed.used;
        }
      }
    } catch (e) {}

    // 3. Check Windows Registry (Windows ONLY)
    if (process.platform === 'win32') {
      try {
        const regCmd = 'reg query "HKCU\\Software\\LiveAndVODDownloader" /v TrialUsed';
        const output = execSync(regCmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const match = output.match(/REG_DWORD\s+0x([0-9a-fA-F]+)/);
        if (match && match[1]) {
          const regVal = parseInt(match[1], 16);
          if (!isNaN(regVal) && regVal > count) {
            count = regVal;
          }
        }
      } catch (e) {}
    }

    // Sync all to max value
    this.saveCount(count);
    return count;
  }

  saveCount(count) {
    // 1. Save in config.json
    store.set('trial_used_count', count);

    // 2. Save in Global dir
    try {
      const dir = path.dirname(this.globalFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.globalFile, JSON.stringify({ used: count, updated: Date.now() }));
    } catch (e) {}

    // 3. Save in Windows Registry (Windows ONLY)
    if (process.platform === 'win32') {
      try {
        const regAddCmd = `reg add "HKCU\\Software\\LiveAndVODDownloader" /v TrialUsed /t REG_DWORD /d ${count} /f`;
        execSync(regAddCmd, { stdio: ['ignore', 'ignore', 'ignore'] });
      } catch (e) {}
    }
  }

  increment() {
    const current = this.getUsedCount();
    const next = current + 1;
    this.saveCount(next);
    return next;
  }
}

const quotaManager = new PersistentQuotaManager();

app.whenReady().then(async () => {
  // Validate saved key at startup (isManualActivation=false, so master keys are ignored)
  const savedKey = store.get('license_key');
  if (savedKey && typeof savedKey === 'string' && savedKey.trim().length > 0) {
    const result = await validateLicense(savedKey, false);
    currentLicenseStatus = result.status;
    licenseDetails = result.data;
    // If the saved key is no longer valid, clean it up
    if (!result.valid) {
      store.delete('license_key');
      store.delete('last_validation');
      currentLicenseStatus = 'FREE';
    }
  } else {
    currentLicenseStatus = 'FREE';
  }

  // Enregistrer tous les IPC en premier
  ipcMain.handle('get-license-status', () => {
    const used = quotaManager.getUsedCount();
    const remaining = Math.max(0, 10 - used);
    return {
      status: currentLicenseStatus,
      key: store.get('license_key', ''),
      usedDownloads: used,
      remainingDownloads: remaining,
      maxFree: 10
    };
  });

  ipcMain.handle('activate-license', async (event, key) => {
    const res = await validateLicense(key, true);
    if (res.valid) {
       currentLicenseStatus = res.status;
       licenseDetails = res.data;
    }
    return res;
  });

  ipcMain.handle('buy-license', (event, plan) => {
    const targetUrl = plan === 'elite' ? BUY_URL_ELITE : BUY_URL_PRO;
    require('electron').shell.openExternal(targetUrl);
  });

  // Every download start goes through here, so the free quota also covers DVR recordings.
  function startDownload(id, url, options) {
    if (currentLicenseStatus === 'FREE') {
      const used = quotaManager.getUsedCount();
      if (used >= 10) {
        if (mainWindow) {
          mainWindow.webContents.send('download-error', { 
            id, 
            error: 'Quota gratuit épuisé (10/10). Veuillez activer une licence PRO ou ELITE pour continuer.' 
          });
        }
        return false;
      }
    }
    const accepted = dlManager && dlManager.download(id, url, options);
    if (accepted && currentLicenseStatus === 'FREE') {
      const newUsed = quotaManager.increment();
      if (mainWindow) {
        mainWindow.webContents.send('quota-updated', {
          usedDownloads: newUsed,
          remainingDownloads: Math.max(0, 10 - newUsed)
        });
      }
    }
    return Boolean(accepted);
  }

  ipcMain.on('start-download', (_event, id, url, options) => {
    startDownload(id, url, options);
  });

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

  ipcMain.handle('check-live', async (event, url) => {
    // Uses yt-dlp --simulate to check if a channel URL is currently live.
    // Returns true if live, false otherwise.
    return new Promise((resolve) => {
      const ytDlpPath = dlManager.getYtDlpPath();
      const { spawn } = require('child_process');
      const proc = spawn(ytDlpPath, [
        url,
        '--simulate',
        '--no-playlist',
        '--print', 'is_live',
        '--quiet'
      ]);
      let output = '';
      let isResolved = false;
      const finish = (res) => {
        if (isResolved) return;
        isResolved = true;
        clearTimeout(timer);
        resolve(res);
      };
      proc.stdout.on('data', d => { output += d.toString(); });
      proc.on('close', () => {
        const isLive = output.trim() === 'True';
        finish(isLive);
      });
      proc.on('error', () => finish(false));
      // Timeout after 30 seconds
      const timer = setTimeout(() => { try { proc.kill(); } catch {} finish(false); }, 30000);
    });
  });

  ipcMain.handle('get-video-info', async (event, url, options) => {
    if (dlManager) return dlManager.getVideoMetadata(url, options);
    return { success: false, error: 'Manager not ready' };
  });

  ipcMain.handle('select-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory']
    });
    if (result.canceled) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('select-video-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'Videos', extensions: ['mp4', 'mkv', 'webm', 'mov'] }]
    });
    if (result.canceled) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('ffmpeg-cut', async (_event, options) => {
    if (!dlManager) return { success: false, error: 'Manager not ready' };
    const result = await dlManager.ffmpegCutVideo(options || {});
    if (result.success) producedFiles.add(result.dest);
    return result;
  });

  ipcMain.handle('get-saved-folder', () => {
    return store.get('output_folder', '');
  });

  // --- DVR: record watched channels automatically when they go live ---
  const MAX_WATCHLIST = 50;
  const DVR_INTERVAL_MS = 3 * 60 * 1000;
  const readWatchlist = () => {
    const list = store.get('watchlist', []);
    return Array.isArray(list) ? list.filter(item => item && typeof item.url === 'string') : [];
  };
  const watchKey = (item) => item.id || item.url;

  ipcMain.handle('get-watchlist', () => readWatchlist());

  ipcMain.handle('add-to-watchlist', (_event, item) => {
    const list = readWatchlist();
    let url;
    try {
      url = new URL(String(item && item.url || '').trim());
    } catch {
      return { success: false, error: 'INVALID_URL', list };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { success: false, error: 'INVALID_URL', list };
    if (list.some(entry => entry.url === url.toString())) return { success: true, list };
    if (list.length >= MAX_WATCHLIST) return { success: false, error: 'WATCHLIST_FULL', list };
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 120) : url.hostname;
    list.push({
      id: crypto.randomBytes(6).toString('hex'),
      url: url.toString(),
      name,
      outputFolder: typeof item.outputFolder === 'string' ? item.outputFolder.slice(0, 1024) : '',
      addedAt: Date.now(),
      lastRecordingAt: null,
    });
    store.set('watchlist', list);
    setTimeout(checkWatchlist, 1000);
    return { success: true, list };
  });

  ipcMain.handle('remove-from-watchlist', (_event, key) => {
    const list = readWatchlist().filter(item => watchKey(item) !== key);
    store.set('watchlist', list);
    return list;
  });

  const dvrRecordings = new Map(); // watch key -> task id of the running recording
  const dvrChecking = new Set();

  function isLiveNow(url) {
    return new Promise((resolve) => {
      const { spawn } = require('child_process');
      const proxyArgs = networkArguments({ ...getSettings(), speedLimitKBps: 0 });
      const proc = spawn(dlManager.getYtDlpPath(), [url, '--simulate', '--no-playlist', '--print', 'is_live', '--quiet', ...proxyArgs], { windowsHide: true });
      let output = '';
      const timer = setTimeout(() => { try { proc.kill(); } catch { /* gone */ } }, 30000);
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.on('error', () => { clearTimeout(timer); resolve(false); });
      proc.on('close', () => { clearTimeout(timer); resolve(output.trim().split(/\s+/)[0] === 'True'); });
    });
  }

  function checkWatchlist() {
    if (!dlManager) return;
    for (const item of readWatchlist()) {
      const key = watchKey(item);
      const running = dvrRecordings.get(key);
      if ((running && dlManager.tasks.has(running)) || dvrChecking.has(key)) continue;
      dvrChecking.add(key);
      isLiveNow(item.url).then((live) => {
        if (!live) return;
        const id = `dvr-${crypto.randomBytes(4).toString('hex')}`;
        const title = `${item.name || item.url} (live)`;
        const options = {
          format: 'optimized', isLive: true, relentlessMode: true, ghostMode: false, useCookies: false, autoCut: false,
          outputFolder: item.outputFolder || store.get('output_folder', '') || app.getPath('downloads'),
          language: getSettings().language, title,
        };
        console.log(`[DVR] ${item.url} is live: recording.`);
        if (!startDownload(id, item.url, options)) return;
        dvrRecordings.set(key, id);
        store.set('watchlist', readWatchlist().map(entry => (watchKey(entry) === key ? { ...entry, lastRecordingAt: Date.now() } : entry)));
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('download-added', { id, url: item.url, options, title });
          mainWindow.webContents.send('watchlist-updated', readWatchlist());
        }
      }).catch((error) => console.error('[DVR] live check failed:', error.message))
        .finally(() => dvrChecking.delete(key));
    }
  }
  setInterval(checkWatchlist, DVR_INTERVAL_MS);


  ipcMain.on('save-output-folder', (event, folder) => {
    store.set('output_folder', folder);
  });

const WEBSITE_URL = 'https://brahman1.github.io/DownloaderWebSite/';

  const https = require('https');

  let updateFilePath = null;

  ipcMain.handle('start-app-update', async () => {
    if (!latestAppUpdate || !latestAppUpdate.downloadUrl || !latestAppUpdate.checksumUrl) {
       if (mainWindow && !mainWindow.isDestroyed()) {
         mainWindow.webContents.send('app-update-error', 'Mise à jour non vérifiable : somme SHA-256 absente.');
       }
       require('electron').shell.openExternal(WEBSITE_URL);
       return { success: false };
    }
    
    if (!latestAppUpdate.isDirectDownload) {
       require('electron').shell.openExternal(latestAppUpdate.downloadUrl);
       return { success: true };
    }

    const downloadUrl = latestAppUpdate.downloadUrl;
    let expectedChecksum;
    try {
      const checksumResponse = await fetch(latestAppUpdate.checksumUrl);
      const checksumText = await checksumResponse.text();
      expectedChecksum = (checksumText.match(/\b[a-fA-F0-9]{64}\b/) || [])[0]?.toLowerCase();
      if (!checksumResponse.ok || !expectedChecksum) throw new Error('SHA-256 missing or invalid');
    } catch (error) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app-update-error', error.message);
      return { success: false };
    }
    const fileName = path.basename(new URL(downloadUrl).pathname) || 'update_file';
    updateFilePath = path.join(os.tmpdir(), fileName);

    if (fs.existsSync(updateFilePath)) {
       try { fs.unlinkSync(updateFilePath); } catch (e) {}
    }

    const fileStream = fs.createWriteStream(updateFilePath);
    const hash = crypto.createHash('sha256');
    
    const downloadFile = (url) => {
      https.get(url, (response) => {
        if (response.statusCode === 301 || response.statusCode === 302) {
          downloadFile(response.headers.location);
          return;
        }
        
        if (response.statusCode !== 200) {
           if (mainWindow && !mainWindow.isDestroyed()) {
               mainWindow.webContents.send('app-update-error', 'Server returned ' + response.statusCode);
           }
           return;
        }

        const totalBytes = parseInt(response.headers['content-length'], 10) || 0;
        let downloadedBytes = 0;

        response.on('data', (chunk) => {
          hash.update(chunk);
          downloadedBytes += chunk.length;
          const percent = totalBytes ? (downloadedBytes / totalBytes) * 100 : 0;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('app-update-progress', { percent });
          }
        });

        response.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close();
        });
        fileStream.on('close', () => {
          const actualChecksum = hash.digest('hex').toLowerCase();
          if (actualChecksum !== expectedChecksum) {
            fs.unlink(updateFilePath, () => {});
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('app-update-error', 'Échec de vérification SHA-256 de la mise à jour.');
            }
            return;
          }
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('app-update-progress', { percent: 100 });
            mainWindow.webContents.send('app-update-downloaded', { version: latestAppUpdate.version });
          }
        });
      }).on('error', (err) => {
         fs.unlink(updateFilePath, () => {});
         if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('app-update-error', err.message);
         }
      });
    };

    downloadFile(downloadUrl);
    return { success: true };
  });

  ipcMain.handle('open-external-url', async (_event, url) => {
    const target = url || WEBSITE_URL;
    if (target.startsWith('http://') || target.startsWith('https://')) {
      require('electron').shell.openExternal(target);
    }
    return { success: true };
  });

  ipcMain.handle('install-app-update', () => {
    if (updateFilePath && fs.existsSync(updateFilePath)) {
      const ext = path.extname(updateFilePath).toLowerCase();
      try {
        if (os.platform() === 'win32' && ext === '.exe') {
          const child = spawn(`"${updateFilePath}"`, [], {
             detached: true,
             stdio: 'ignore',
             shell: true
          });
          child.unref();
          app.quit();
        } else {
          require('electron').shell.showItemInFolder(updateFilePath);
          app.quit();
        }
      } catch (e) {
         console.error('Failed to install update', e);
      }
    } else {
      require('electron').shell.openExternal(WEBSITE_URL);
    }
  });

  ipcMain.handle('check-app-update', async (_event, manual) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!manual && latestAppUpdate) {
        mainWindow.webContents.send('app-update-available', latestAppUpdate);
      } else {
        checkGitHubReleases(mainWindow, manual);
      }
    }
  });

  createWindow();

  // --- LOCAL BRIDGE FOR THE BROWSER EXTENSION ---
  const sendToRenderer = (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  };
  const focusMainWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  };
  bridge = new BridgeServer({
    getToken: () => store.get('bridge_token', ''),
    setToken: (token) => store.set('bridge_token', token),
    version: app.getVersion(),
    log: (message) => console.log(`[Bridge] ${message}`),
    onIntercept: (data) => {
      console.log(`[Bridge] ${data.mode} stream request from the extension.`);
      sendToRenderer('extension-intercept', data);
      focusMainWindow();
    },
    onLinks: (data) => {
      console.log(`[Bridge] ${data.links.length} link(s) from the extension (${data.source}).`);
      sendToRenderer('browser-links', data);
      focusMainWindow();
    },
  });
  bridge.listen().catch((error) => console.error('[Bridge] not started:', error.message));

  
  const aria2 = new Aria2Engine({ binPath: resolveAria2Path(), dataDir: appDataPath, log: (message) => console.log(message) });
  dlManager = new YtDlpManager(mainWindow, store, () => currentLicenseStatus, { taskStore, getSettings, aria2 });
  dlManager.restore();
  desktop = setupDesktopIntegration({ manager: dlManager, getSettings, getWindow: () => mainWindow, taskStore });
  dlManager.checkForUpdates();
  setupAutoUpdater(mainWindow);

  app.once('before-quit', () => {
    if (desktop) desktop.stop();
    if (dlManager) dlManager.shutdown();
    if (bridge) bridge.close();
  });

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let latestAppUpdate = null;

function setupAutoUpdater(win) {
  checkGitHubReleases(win, false);
}

let lastCheckTime = 0;
const AUTO_COOLDOWN = 5 * 60 * 1000;
const MANUAL_COOLDOWN = 15 * 1000;

function sendLog(win, msg) {
  console.log('[Updater]', msg);
  if (win && !win.isDestroyed()) {
    win.webContents.send('app-update-log', msg);
  }
}

async function checkGitHubReleases(win, manual = false) {
  try {
    sendLog(win, 'Démarrage de la vérification de mise à jour. Manual: ' + manual);
    const now = Date.now();
    const cooldown = manual ? MANUAL_COOLDOWN : AUTO_COOLDOWN;
    
    if (now - lastCheckTime < cooldown) {
      sendLog(win, 'Vérification annulée : Le cooldown n\'est pas écoulé. Temps restant: ' + Math.round((cooldown - (now - lastCheckTime))/1000) + 's');
      if (latestAppUpdate) {
        if (win && !win.isDestroyed()) win.webContents.send('app-update-available', latestAppUpdate);
      } else if (manual) {
        if (win && !win.isDestroyed()) win.webContents.send('app-update-not-available', { version: app.getVersion() });
      }
      return;
    }

    sendLog(win, 'Requête vers l\'API GitHub: https://api.github.com/repos/brahman1/DownloaderWebSite/releases/latest');
    const res = await fetch('https://api.github.com/repos/brahman1/DownloaderWebSite/releases/latest', {
      headers: {
        'User-Agent': 'Live-VOD-Downloader-App',
        'Accept': 'application/vnd.github.v3+json'
      }
    });

    if (res.ok) {
      lastCheckTime = Date.now();
      const data = await res.json();
      const latestVersion = (data.tag_name || '').replace(/^[^\d]*/, '').trim();
      const currentVersion = app.getVersion();
      
      sendLog(win, `Réponse OK. Version distante: ${latestVersion} | Version locale: ${currentVersion}`);
      
      if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
        sendLog(win, 'Une mise à jour plus récente a été détectée.');
        const platform = os.platform();
        const arch = os.arch();
        let targetExt = '.zip';
        let archKeywords = [];

        if (platform === 'win32') {
          targetExt = '.exe';
        } else if (platform === 'darwin') {
          targetExt = '.dmg';
          archKeywords = arch === 'arm64' ? ['arm64', 'aarch64', 'm1'] : ['x64', 'intel', 'mac'];
        } else if (platform === 'linux') {
          targetExt = '.zip';
        }

        let bestAsset = null;
        if (data.assets && data.assets.length > 0) {
          const extAssets = data.assets.filter(a => a.name.toLowerCase().endsWith(targetExt));
          if (extAssets.length > 0) {
             if (platform === 'darwin' && extAssets.length > 1) {
                bestAsset = extAssets.find(a => archKeywords.some(kw => a.name.toLowerCase().includes(kw))) || extAssets[0];
             } else {
                bestAsset = extAssets[0];
             }
          } else {
             bestAsset = data.assets[0];
          }
        }

        const checksumAsset = bestAsset && data.assets.find(asset =>
          asset.name.toLowerCase() === `${bestAsset.name}.sha256`.toLowerCase()
        );
        const downloadUrl = bestAsset ? bestAsset.browser_download_url : WEBSITE_URL;
        sendLog(win, `Asset sélectionné: ${bestAsset ? bestAsset.name : 'Aucun asset compatible trouvé, fallback site web'}`);
        
        latestAppUpdate = {
          version: latestVersion,
          releaseNotes: data.body || 'Une nouvelle mise à jour est disponible !',
          downloadUrl: downloadUrl,
          checksumUrl: checksumAsset?.browser_download_url,
          isDirectDownload: bestAsset != null && checksumAsset != null
        };

        if (win && !win.isDestroyed()) {
          win.webContents.send('app-update-available', latestAppUpdate);
        }
      } else {
        sendLog(win, 'La version locale est identique ou supérieure à la version distante.');
        if (manual && win && !win.isDestroyed()) {
          win.webContents.send('app-update-not-available', { version: currentVersion });
        }
      }
    } else if (res.status === 403) {
      sendLog(win, 'Erreur 403: Rate Limited par GitHub.');
      if (manual && win && !win.isDestroyed()) {
        win.webContents.send('app-update-rate-limited');
      }
    } else {
      sendLog(win, `Erreur réseau: Statut HTTP ${res.status}`);
      if (manual && win && !win.isDestroyed()) {
        win.webContents.send('app-update-not-available', { version: app.getVersion() });
      }
    }
  } catch (e) {
    sendLog(win, `Erreur inattendue: ${e.message}`);
    if (manual && win && !win.isDestroyed()) {
      win.webContents.send('app-update-not-available', { version: app.getVersion() });
    }
  }
}

function isNewerVersion(latest, current) {
  const parse = v => v.split('.').map(n => parseInt(n, 10) || 0);
  const l = parse(latest);
  const c = parse(current);
  for (let i = 0; i < Math.max(l.length, c.length); i++) {
    const lNum = l[i] || 0;
    const cNum = c[i] || 0;
    if (lNum > cNum) return true;
    if (lNum < cNum) return false;
  }
  return false;
}

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
