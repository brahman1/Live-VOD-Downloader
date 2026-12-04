const { contextBridge, ipcRenderer } = require('electron');

// Registers a listener and returns a function that removes it, so React
// effects can unsubscribe on cleanup instead of stacking duplicate handlers.
function subscribe(channel, callback) {
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('electronAPI', {
  download: (id, url, options) => ipcRenderer.send('start-download', id, url, options),
  onDownloadProgress: (callback) => subscribe('download-progress', callback),
  onDownloadDestination: (callback) => subscribe('download-destination', callback),
  onDownloadError: (callback) => subscribe('download-error', callback),
  onDownloadComplete: (callback) => subscribe('download-complete', callback),
  onQuotaUpdated: (callback) => subscribe('quota-updated', callback),
  onLog: (callback) => subscribe('log', callback),
  cancelDownload: (id) => ipcRenderer.send('cancel-download', id),
  stopLive: (id) => ipcRenderer.send('stop-live', id),
  pauseDownload: (id) => ipcRenderer.send('pause-download', id),
  resumeDownload: (id) => ipcRenderer.send('resume-download', id),
  checkLive: (url) => ipcRenderer.invoke('check-live', url),
  getVideoInfo: (url, options) => ipcRenderer.invoke('get-video-info', url, options),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  getDownloadsPath: () => ipcRenderer.invoke('get-downloads-path'),
  selectCookieFile: () => ipcRenderer.invoke('select-cookie-file'),
  selectVideoFile: () => ipcRenderer.invoke('select-video-file'),
  ffmpegCut: (options) => ipcRenderer.invoke('ffmpeg-cut', options),
  removeDownload: (id) => ipcRenderer.send('remove-download', id),
  getLicenseStatus: () => ipcRenderer.invoke('get-license-status'),
  activateLicense: (key) => ipcRenderer.invoke('activate-license', key),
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
  startAppUpdate: () => ipcRenderer.invoke('start-app-update'),
  installAppUpdate: () => ipcRenderer.invoke('install-app-update'),
  checkAppUpdate: (manual) => ipcRenderer.invoke('check-app-update', manual),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', url),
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
  clearHistory: () => ipcRenderer.invoke('clear-history'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (patch) => ipcRenderer.invoke('set-settings', patch),
  openTaskFile: (id) => ipcRenderer.invoke('open-task-file', id),
  showTaskInFolder: (id) => ipcRenderer.invoke('show-task-in-folder', id)
});
