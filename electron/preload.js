const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Registers a listener and returns a function that removes it, so React
// effects can unsubscribe on cleanup instead of stacking duplicate handlers.
function subscribe(channel, callback) {
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('electronAPI', {
  // 'darwin', 'win32' or 'linux': shortcuts, texts and the title bar follow the system.
  platform: process.platform,
  // Commands from the macOS menu bar (Settings..., Add several links...).
  onMenuCommand: (callback) => subscribe('menu-command', callback),
  download: (id, url, options) => ipcRenderer.send('start-download', id, url, options),
  onDownloadProgress: (callback) => subscribe('download-progress', callback),
  onDownloadDestination: (callback) => subscribe('download-destination', callback),
  onDownloadError: (callback) => subscribe('download-error', callback),
  onDownloadComplete: (callback) => subscribe('download-complete', callback),
  onLicenseUpdated: (callback) => subscribe('license-updated', callback),
  onLog: (callback) => subscribe('log', callback),
  cancelDownload: (id) => ipcRenderer.send('cancel-download', id),
  stopLive: (id) => ipcRenderer.send('stop-live', id),
  pauseDownload: (id) => ipcRenderer.send('pause-download', id),
  resumeDownload: (id) => ipcRenderer.send('resume-download', id),
  checkLive: (url) => ipcRenderer.invoke('check-live', url),
  recordLive: (request) => ipcRenderer.invoke('record-live', request),
  setTickedChannels: (urls) => ipcRenderer.send('ticked-channels', urls),
  onWatchNow: (callback) => subscribe('watch-now', callback),
  getVideoInfo: (url, options) => ipcRenderer.invoke('get-video-info', url, options),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  getDownloadsPath: () => ipcRenderer.invoke('get-downloads-path'),
  selectCookieFile: () => ipcRenderer.invoke('select-cookie-file'),
  selectVideoFile: () => ipcRenderer.invoke('select-video-file'),
  ffmpegCut: (options) => ipcRenderer.invoke('ffmpeg-cut', options),
  removeDownload: (id) => ipcRenderer.send('remove-download', id),
  getLicenseStatus: () => ipcRenderer.invoke('get-license-status'),
  activateLicense: (key) => ipcRenderer.invoke('activate-license', key),
  releaseLicense: () => ipcRenderer.invoke('release-license'),
  buyLicense: (plan) => ipcRenderer.invoke('buy-license', plan),
  getSavedFolder: () => ipcRenderer.invoke('get-saved-folder'),
  saveOutputFolder: (folder) => ipcRenderer.send('save-output-folder', folder),
  fetchTwitchFollows: (cookiePath) => ipcRenderer.invoke('fetch-twitch-follows', cookiePath),
  onAppUpdateAvailable: (callback) => subscribe('app-update-available', callback),
  onAppUpdateNotAvailable: (callback) => subscribe('app-update-not-available', callback),
  onAppUpdateRateLimited: (callback) => subscribe('app-update-rate-limited', callback),
  onAppUpdateProgress: (callback) => subscribe('app-update-progress', callback),
  onAppUpdateDownloaded: (callback) => subscribe('app-update-downloaded', callback),
  onAppUpdateError: (callback) => subscribe('app-update-error', callback),
  onAppUpdateLog: (callback) => subscribe('app-update-log', callback),
  onExtensionIntercept: (callback) => subscribe('extension-intercept', callback),
  onBrowserLinks: (callback) => subscribe('browser-links', callback),
  browserLinksDecision: (requestId, decision) => ipcRenderer.send('browser-links-decision', requestId, decision),
  getBridgeStatus: () => ipcRenderer.invoke('bridge-status'),
  createPairingCode: () => ipcRenderer.invoke('bridge-pairing-code'),
  extensionFolder: (action) => ipcRenderer.invoke('extension-folder', action),
  extensionInstall: (action, id) => ipcRenderer.invoke('extension-install', action, id),
  revokeBridge: () => ipcRenderer.invoke('bridge-revoke'),
  getAccounts: () => ipcRenderer.invoke('get-accounts'),
  signInAccount: (site) => ipcRenderer.invoke('sign-in-account', site),
  signOutAccount: (site) => ipcRenderer.invoke('sign-out-account', site),
  verifyChecksum: (id, expected) => ipcRenderer.invoke('verify-checksum', id, expected),
  grabSite: (url, options) => ipcRenderer.invoke('grab-site', url, options),
  selectTorrentFile: () => ipcRenderer.invoke('select-torrent-file'),
  revealProducedFile: (filePath) => ipcRenderer.invoke('reveal-produced-file', filePath),
  getWatchlist: () => ipcRenderer.invoke('get-watchlist'),
  addToWatchlist: (item) => ipcRenderer.invoke('add-to-watchlist', item),
  removeFromWatchlist: (key) => ipcRenderer.invoke('remove-from-watchlist', key),
  onWatchlistUpdated: (callback) => subscribe('watchlist-updated', callback),
  onDownloadAdded: (callback) => subscribe('download-added', callback),
  startAppUpdate: () => ipcRenderer.invoke('start-app-update'),
  installAppUpdate: () => ipcRenderer.invoke('install-app-update'),
  checkAppUpdate: (manual) => ipcRenderer.invoke('check-app-update', manual),
  nativeStatus: () => ipcRenderer.invoke('native-status'),
  onNativeStatus: (callback) => subscribe('native-status', callback),
  browserSession: (url) => ipcRenderer.invoke('browser-session', url),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getFreeSpace: (folder) => ipcRenderer.invoke('get-free-space', folder),
  // Path of a file dropped on the window (File.path no longer exists).
  // The page cannot make up such a File: its path is one the user really dropped, and the
  // main process is told so here (it only accepts paths it was told about).
  pathForFile: (file) => {
    try {
      const filePath = webUtils.getPathForFile(file);
      if (filePath) ipcRenderer.send('file-dropped', filePath);
      return filePath;
    } catch { return ''; }
  },
  openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', url),
  showReviewPrompt: () => ipcRenderer.invoke('review-prompt-show'),
  answerReviewPrompt: (choice) => ipcRenderer.invoke('review-prompt-answer', choice),
  getTasks: () => ipcRenderer.invoke('get-tasks'),
  probeUrl: (url) => ipcRenderer.invoke('probe-url', url),
  getQueueState: () => ipcRenderer.invoke('get-queue-state'),
  moveInQueue: (id, direction) => ipcRenderer.invoke('move-in-queue', id, direction),
  cancelAfterDone: () => ipcRenderer.invoke('cancel-after-done'),
  onQueueOrder: (callback) => subscribe('queue-order', callback),
  onDownloadState: (callback) => subscribe('download-state', callback),
  onDownloadMeta: (callback) => subscribe('download-meta', callback),
  onAfterDone: (callback) => subscribe('after-done', callback),
  onClipboardUrl: (callback) => subscribe('clipboard-url', callback),
  onDownloadSegments: (callback) => subscribe('download-segments', callback),
  onTorrentFiles: (callback) => subscribe('torrent-files', callback),
  onTwitchReport: (callback) => subscribe('twitch-report', callback),
  reencodeTask: (id) => ipcRenderer.invoke('reencode-task', id),
  updateYtDlp: () => ipcRenderer.invoke('update-ytdlp'),
  cookieSources: () => ipcRenderer.invoke('cookie-sources'),
  getFileChoices: () => ipcRenderer.invoke('get-file-choices'),
  selectTorrentFiles: (id, indexes) => ipcRenderer.invoke('select-torrent-files', id, indexes),
  clearHistory: () => ipcRenderer.invoke('clear-history'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (patch) => ipcRenderer.invoke('set-settings', patch),
  openTaskFile: (id) => ipcRenderer.invoke('open-task-file', id),
  showTaskInFolder: (id) => ipcRenderer.invoke('show-task-in-folder', id)
});
