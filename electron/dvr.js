'use strict';

const { ytDlpProcess } = require('./js-runtime');
const { trackRun } = require('./yt-dlp-runs');
const { hideSecrets } = require('./private-config');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { isDownloadLink } = require('./url-router');

const MAX_WATCHLIST = 50;
const DVR_INTERVAL_MS = 3 * 60 * 1000;
const LIVE_CHECK_TIMEOUT_MS = 30000;
// At most this many live checks run yt-dlp at once. Every yt-dlp start unpacks itself into a temporary
// folder (_MEI…) and removes it only when it ends normally: a hundred watched channels checked
// together slowed the unpacking past the timeout above, and each check stopped there left its folder.
const LIVE_CHECK_PARALLEL = 4;

/** Runs the given async jobs at most `max` at a time, in the order they were queued. */
function createLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || queue.length === 0) return;
    active += 1;
    const { job, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(job)
      .then(resolve, reject)
      .finally(() => { active -= 1; next(); });
  };
  return (job) => new Promise((resolve, reject) => {
    queue.push({ job, resolve, reject });
    next();
  });
}

const liveCheckSlot = createLimiter(LIVE_CHECK_PARALLEL);

/** Asks yt-dlp whether a channel/page is live right now (false on any error). */
function isLiveNow(ytDlpPath, url, extraArgs = [], spawnFn = spawn) {
  if (!isDownloadLink(url)) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let proc;
    let run = { dispose: () => {} };
    try {
      // The proxy among the extra arguments may hold a password: not on the command line.
      run = hideSecrets([url, '--simulate', '--no-playlist', '--print', 'is_live', '--quiet', ...extraArgs]);
      proc = trackRun(spawnFn(ytDlpPath, ...ytDlpProcess(ytDlpPath, run.args, { windowsHide: true })));
    } catch (_) {
      run.dispose();
      resolve(false);
      return;
    }
    proc.on('error', run.dispose);
    proc.on('close', run.dispose);
    let output = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch (_) { /* gone */ }
      finish(false);
    }, LIVE_CHECK_TIMEOUT_MS);
    proc.stdout.on('data', (data) => { output += data.toString(); });
    proc.on('error', () => finish(false));
    proc.on('close', () => finish(output.trim().split(/\s+/)[0] === 'True'));
  });
}

/** isLiveNow, waiting for a free slot first: the timeout only starts once yt-dlp is started. */
function queuedLiveCheck(ytDlpPath, url, extraArgs = [], spawnFn = spawn) {
  return liveCheckSlot(() => isLiveNow(ytDlpPath, url, extraArgs, spawnFn));
}

/** Validated watchlist entry, or { error }. */
function makeWatchItem(item, list, max = MAX_WATCHLIST) {
  let url;
  try {
    url = new URL(String((item && item.url) || '').trim());
  } catch (_) {
    return { error: 'INVALID_URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: 'INVALID_URL' };
  if (list.some(entry => entry.url === url.toString())) return { duplicate: true };
  if (list.length >= MAX_WATCHLIST) return { error: 'WATCHLIST_FULL' };
  if (list.length >= max) return { error: 'PLAN_CHANNEL_LIMIT' };
  const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 120) : url.hostname;
  return {
    item: {
      id: crypto.randomBytes(6).toString('hex'),
      url: url.toString(),
      name,
      outputFolder: typeof item.outputFolder === 'string' ? item.outputFolder.slice(0, 1024) : '',
      addedAt: Date.now(),
      lastRecordingAt: null,
    },
  };
}

/**
 * DVR: watched channels are checked every few minutes and recorded as soon as
 * they go live. Recordings go through startDownload.
 */
function setupDvr({ ipcMain, store, getManager, getSettings, getDefaultFolder, liveCheckArgs, startDownload, send }) {
  const readWatchlist = () => {
    const list = store.get('watchlist', []);
    return Array.isArray(list) ? list.filter(item => item && typeof item.url === 'string') : [];
  };
  const watchKey = (item) => item.id || item.url;
  const recordings = new Map(); // watch key -> task id of the running recording
  const checking = new Set();

  function checkWatchlist() {
    const manager = getManager();
    if (!manager) return;
    // Channels beyond the plan's number stay in the list but are not watched.
    for (const item of readWatchlist().slice(0, manager.planLimits().maxChannels)) {
      const key = watchKey(item);
      const running = recordings.get(key);
      if ((running && manager.tasks.has(running)) || checking.has(key)) continue;
      checking.add(key);
      queuedLiveCheck(manager.getYtDlpPath(), item.url, liveCheckArgs()).then((live) => {
        if (!live) return;
        const id = `dvr-${crypto.randomBytes(4).toString('hex')}`;
        const title = `${item.name || item.url} (live)`;
        const options = {
          format: 'optimized', isLive: true, relentlessMode: true, ghostMode: false, useCookies: false, autoCut: false,
          outputFolder: item.outputFolder || getDefaultFolder(),
          language: getSettings().language, title,
        };
        console.log(`[DVR] ${item.url} is live: recording.`);
        if (!startDownload(id, item.url, options)) return;
        recordings.set(key, id);
        store.set('watchlist', readWatchlist().map(entry => (watchKey(entry) === key ? { ...entry, lastRecordingAt: Date.now() } : entry)));
        send('download-added', { id, url: item.url, options, title });
        send('watchlist-updated', readWatchlist());
      }).catch((error) => console.error('[DVR] live check failed:', error.message))
        .finally(() => checking.delete(key));
    }
  }

  ipcMain.handle('get-watchlist', () => readWatchlist());

  ipcMain.handle('add-to-watchlist', (_event, raw) => {
    const list = readWatchlist();
    const manager = getManager();
    const result = makeWatchItem(raw, list, manager ? manager.planLimits().maxChannels : MAX_WATCHLIST);
    if (result.error) return { success: false, error: result.error, list };
    if (result.duplicate) return { success: true, list };
    list.push(result.item);
    store.set('watchlist', list);
    setTimeout(checkWatchlist, 1000);
    return { success: true, list };
  });

  ipcMain.handle('remove-from-watchlist', (_event, key) => {
    const list = readWatchlist().filter(item => watchKey(item) !== key);
    store.set('watchlist', list);
    return list;
  });

  const timer = setInterval(checkWatchlist, DVR_INTERVAL_MS);
  return { check: checkWatchlist, stop: () => clearInterval(timer) };
}

module.exports = { setupDvr, isLiveNow, queuedLiveCheck, createLimiter, makeWatchItem, MAX_WATCHLIST, LIVE_CHECK_PARALLEL };
