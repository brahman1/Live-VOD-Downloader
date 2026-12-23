'use strict';

const crypto = require('crypto');
const { channelKey, autoRecorded } = require('./watched-channels');

const MAX_WATCHLIST = 50;
const DVR_INTERVAL_MS = 3 * 60 * 1000;

/**
 * Validated watchlist entry, or { error }.
 * @param {string[]} [ticked] the channels ticked in the main list: the plan counts both lists
 */
function makeWatchItem(item, list, max = MAX_WATCHLIST, ticked = []) {
  let url;
  try {
    url = new URL(String((item && item.url) || '').trim());
  } catch (_) {
    return { error: 'INVALID_URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: 'INVALID_URL' };
  const key = channelKey(url.toString());
  if (list.some(entry => channelKey(entry.url) === key)) return { duplicate: true };
  if (list.length >= MAX_WATCHLIST) return { error: 'WATCHLIST_FULL' };
  const counted = autoRecorded({ main: ticked, previous: list.map(entry => entry.url), max: MAX_WATCHLIST, free: false });
  if (!counted.has(key) && counted.size >= max) return { error: 'PLAN_CHANNEL_LIMIT' };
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
 * The previous list of channels: checked every few minutes, and recorded as soon as they are
 * seen live. The check and the decision to record are those of the main list (main.js,
 * live-recorder.js), so a channel present in both is recorded once.
 */
function setupDvr({ ipcMain, store, getManager, getSettings, getDefaultFolder, getTicked = () => [], checkChannel, recorder, send }) {
  const readWatchlist = () => {
    const list = store.get('watchlist', []);
    return Array.isArray(list) ? list.filter(item => item && typeof item.url === 'string') : [];
  };
  const watchKey = (item) => item.id || item.url;
  const checking = new Set();

  async function checkItem(item) {
    const key = watchKey(item);
    if (checking.has(key)) return;
    checking.add(key);
    try {
      const { state, liveId } = await checkChannel(item.url);
      // Removed from the list while it was being checked: nothing more to do.
      if (state !== 'live' || !readWatchlist().some(entry => watchKey(entry) === key)) return;
      const { id } = recorder.record({
        url: item.url,
        liveId,
        title: `${item.name || item.url} (live)`,
        options: {
          format: 'optimized', ghostMode: false, useCookies: false, autoCut: false,
          outputFolder: item.outputFolder || getDefaultFolder(), language: getSettings().language,
        },
      });
      if (!id) return;
      store.set('watchlist', readWatchlist().map(entry => (watchKey(entry) === key ? { ...entry, lastRecordingAt: Date.now() } : entry)));
      send('watchlist-updated', readWatchlist());
    } catch (error) {
      console.error('[DVR] live check failed:', error.message);
    } finally {
      checking.delete(key);
    }
  }

  function checkWatchlist() {
    const manager = getManager();
    if (!manager) return Promise.resolve();
    // Channels the plan does not record stay in the list but are not watched.
    return Promise.all(readWatchlist().filter(item => recorder.recordsItself(item.url)).map(checkItem));
  }

  ipcMain.handle('get-watchlist', () => readWatchlist());

  ipcMain.handle('add-to-watchlist', (_event, raw) => {
    const list = readWatchlist();
    const manager = getManager();
    const result = makeWatchItem(raw, list, manager ? manager.planLimits().maxChannels : MAX_WATCHLIST, getTicked());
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

module.exports = { setupDvr, makeWatchItem, MAX_WATCHLIST };
