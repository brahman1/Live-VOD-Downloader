'use strict';

const { channelKey, autoRecorded } = require('./watched-channels');

const MAX_TOLD = 5000;

/**
 * Which channels the plan lets record by themselves, for the main process.
 *
 * The main list lives in the window, which tells here what is ticked in it. That is kept from one
 * run to the next, so the free version records one channel whichever list it is in, also right
 * after the trial ends and before the window is ready.
 */
class AutomaticChannels {
  /**
   * @param {{get: Function, set: Function}} store
   * @param {() => {maxChannels: number, proFeatures: boolean}} getLimits
   */
  constructor({ store, getLimits }) {
    this.store = store;
    this.getLimits = getLimits;
  }

  /** The addresses ticked in the main list, in its order; null when the window never told. */
  ticked() {
    const list = this.store.get('ticked_channels', null);
    return Array.isArray(list) ? list : null;
  }

  setTicked(urls) {
    if (!Array.isArray(urls)) return;
    const list = urls.filter((url) => typeof url === 'string' && url.length <= 2048).slice(0, MAX_TOLD);
    if (JSON.stringify(list) !== JSON.stringify(this.ticked())) this.store.set('ticked_channels', list);
  }

  includes(url) {
    const { maxChannels, proFeatures } = this.getLimits();
    const ticked = this.ticked();
    // Not told yet: the one channel of the free version may be in the main list.
    if (!proFeatures && !ticked) return false;
    const previous = this.store.get('watchlist', []);
    return autoRecorded({
      main: ticked || [],
      previous: (Array.isArray(previous) ? previous : []).filter((item) => item && typeof item.url === 'string').map((item) => item.url),
      max: maxChannels,
      free: !proFeatures,
    }).has(channelKey(url));
  }
}

module.exports = { AutomaticChannels };
