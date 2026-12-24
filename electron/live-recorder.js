'use strict';

const crypto = require('crypto');
const { liveAddress, channelKey } = require('./watched-channels');

const FIRST_WAIT_MS = 60 * 1000;
const LONGEST_WAIT_MS = 30 * 60 * 1000;
/** Stopped lives remembered at most; the oldest go first. */
const MAX_STOPPED = 200;

/**
 * Decides whether a live that was seen gets recorded, for both lists of channels:
 *  - one recording per live, whoever asked for it (either list, or the user);
 *  - a live the user stopped is left alone until the channel ends it or starts another;
 *  - a recording that fails is tried again, less and less often;
 *  - a live the plan refuses is asked again at the next check, without a word.
 */
class LiveRecorder {
  /**
   * @param {object} options
   * @param {() => object|null} options.getManager
   * @param {(id: string, url: string, options: object) => boolean} options.startDownload
   * @param {(channel: string, payload: object) => void} options.send to the window
   * @param {{get: Function, set: Function}} options.store keeps the stopped lives over a restart
   * @param {(url: string) => boolean} [options.recordsItself] whether the plan lets this channel
   *   record without being asked, both lists together
   */
  constructor({ getManager, startDownload, send, store, recordsItself = () => true, now = Date.now }) {
    Object.assign(this, { getManager, startDownload, send, store, recordsItself, now });
    this.failures = new Map(); // channel -> { liveId, count, retryAt }
  }

  _tasksOf(url) {
    const manager = this.getManager();
    if (!manager) return [];
    const key = channelKey(url);
    return [...manager.tasks.values()].filter(task => !task.finished && task.options && task.options.isLive && channelKey(task.url) === key);
  }

  /**
   * The recording of this channel under way (running or waiting), or null. One whose file is being
   * finished no longer counts: joining hours of video takes minutes, and the channel's next live
   * may already be on. Nor does one on pause: forgotten there, it would end the watch for good.
   */
  active(url) {
    const task = this._tasksOf(url).find(one => one.state !== 'finalizing' && !one.isPaused);
    return task ? task.id : null;
  }

  _stopped() {
    const saved = this.store.get('stopped_lives', {});
    return saved && typeof saved === 'object' ? saved : {};
  }

  _forgetStopped(key) {
    const stopped = this._stopped();
    if (!(key in stopped)) return;
    delete stopped[key];
    this.store.set('stopped_lives', stopped);
  }

  /**
   * The channel is not live any more: its next live starts afresh. A live stopped by the user is
   * forgotten at the second such answer in a row only: sites sometimes give a wrong one.
   */
  offline(url) {
    const key = channelKey(url);
    this.failures.delete(key);
    const stopped = this._stopped();
    if (!(key in stopped)) return;
    if (stopped[key].offline) { this._forgetStopped(key); return; }
    stopped[key].offline = true;
    this.store.set('stopped_lives', stopped);
  }

  /**
   * Records a live that was just seen. `manual`: the user asked for it.
   * @returns {{id: string} | {refused: string}}
   */
  record({ url, title, liveId = '', options = {}, manual = false }) {
    const manager = this.getManager();
    if (!manager) return { refused: 'NOT_READY' };
    const running = this.active(url);
    if (running) return { id: running };
    // Cut by a forced close: what is left of its recorder is being ended (left-recorders.js).
    // Nothing new until then: two recorders of one live must never run at once.
    if (manager.endingLeftRecorders && this._tasksOf(url).some(task => task.isPaused && task.interrupted)) return { refused: 'FINISHING' };
    const key = channelKey(url);
    const same = (one) => !one || !liveId || one === liveId;
    if (manual) {
      this.failures.delete(key);
      this._forgetStopped(key);
    } else {
      if (!this.recordsItself(url)) return { refused: 'PLAN_CHANNEL_LIMIT' };
      // Its file is being finished, and the site still says "live" for a moment.
      if (this._tasksOf(url).some(task => task.state === 'finalizing' && same(task.liveId))) return { refused: 'FINISHING' };
      // Paused by the user: that live waits for them. One cut by the app closing does not count.
      if (this._tasksOf(url).some(task => task.isPaused && !task.interrupted && same(task.liveId))) return { refused: 'PAUSED' };
      const stopped = this._stopped();
      if (stopped[key] && same(stopped[key].liveId)) {
        if (stopped[key].offline) { delete stopped[key].offline; this.store.set('stopped_lives', stopped); }
        return { refused: 'STOPPED' };
      }
      const failed = this.failures.get(key);
      if (failed && failed.liveId === liveId && this.now() < failed.retryAt) return { refused: 'WAITING' };
    }
    const chosen = { ...options, title, isLive: true, relentlessMode: true, watched: true, automatic: !manual };
    // Not queued until the hours begin: the live may be over by then. Seen again then if it is not.
    if (!manual && manager.held && !manager.startsWhileHeld(chosen)) return { refused: 'OUT_OF_HOURS' };
    const refusal = manager.liveRefusal(chosen);
    if (refusal) return { refused: refusal };

    const id = `live-${crypto.randomBytes(6).toString('hex')}`;
    const address = liveAddress(url);
    this.send('download-added', { id, url: address, options: chosen, title });
    if (!this.startDownload(id, address, chosen)) {
      this._failed(key, liveId);
      return { refused: 'FAILED' };
    }
    const task = manager.tasks.get(id);
    if (task && !task.liveId) task.liveId = liveId;
    return { id };
  }

  _failed(key, liveId) {
    const before = this.failures.get(key);
    const count = before && before.liveId === liveId ? before.count + 1 : 1;
    this.failures.set(key, { liveId, count, retryAt: this.now() + Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** (count - 1)) });
  }

  /** Called by the manager for every live that leaves its list, whoever started it. */
  ended(task, status, error) {
    const key = channelKey(task.url);
    const liveId = task.liveId || '';
    if (status === 'cancelled' || task.userStopped) {
      const stopped = this._stopped();
      delete stopped[key];
      stopped[key] = { liveId };
      this.store.set('stopped_lives', Object.fromEntries(Object.entries(stopped).slice(-MAX_STOPPED)));
    } else if (status === 'failed' && error !== 'OFFLINE') {
      this._failed(key, liveId);
    } else {
      this.failures.delete(key);
    }
  }
}

module.exports = { LiveRecorder };
