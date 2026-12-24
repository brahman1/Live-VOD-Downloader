'use strict';

// The request for a review on Trustpilot.
//
// Trustpilot's rules for businesses decide how it is made: everyone is asked the same way, at
// the same point, whatever they think of the app; nothing is offered in return; no question
// comes first to send the happy ones to the review page and the others elsewhere. So the only
// trigger is time (a week after the first launch: long enough to have an opinion), the words
// ask for an honest opinion "good or bad", and the address is the same for all.
//
// Nothing is sent by the app: the page opens in the user's own browser, with no identifier in
// its address, and whether it was asked or answered is only kept in the app's settings file.

const REVIEW_URL = 'https://www.trustpilot.com/evaluate/avaldownloader.com';
const DAY_MS = 24 * 60 * 60 * 1000;
/** After the first launch, before the first request. */
const FIRST_AFTER_MS = 7 * DAY_MS;
/** After a request left unanswered or answered "Later", before the only reminder. */
const AGAIN_AFTER_MS = 30 * DAY_MS;
/** The request and its one reminder: never a third time. */
const MAX_ASKS = 2;
const STORE_KEY = 'review_prompt';
const CHOICES = new Set(['write', 'later', 'never']);

/** What the settings file holds, whatever was written there. */
function readState(raw) {
  const from = raw && typeof raw === 'object' ? raw : {};
  const asks = Number.isInteger(from.asks) && from.asks > 0 ? Math.min(from.asks, MAX_ASKS) : 0;
  const lastAsk = Number.isFinite(from.lastAsk) && from.lastAsk > 0 ? from.lastAsk : 0;
  const answer = from.answer === 'write' || from.answer === 'never' ? from.answer : '';
  return { asks, lastAsk, answer };
}

/** True when the request is due now. */
function isDue({ firstLaunch, state, now }) {
  if (!Number.isFinite(firstLaunch) || firstLaunch <= 0 || now - firstLaunch < FIRST_AFTER_MS) return false;
  if (state.answer || state.asks >= MAX_ASKS) return false;
  // A clock set back is not a reason to ask again.
  return state.asks === 0 || now - state.lastAsk >= AGAIN_AFTER_MS;
}

class ReviewPrompt {
  /**
   * @param {object} options
   * @param {{get: Function, set: Function}} options.store the app's settings file
   * @param {() => number} options.firstLaunch when the app was first opened on this computer
   * @param {(url: string) => unknown} options.open opens an address in the user's browser
   */
  constructor({ store, firstLaunch, open, now = Date.now }) {
    Object.assign(this, { store, firstLaunch, open, now });
  }

  _state() { return readState(this.store.get(STORE_KEY, null)); }

  /**
   * Called when the request can be shown. True when it must be, and it then counts as made:
   * closing the app without answering is the same as "Later".
   */
  show() {
    const state = this._state();
    const now = this.now();
    let firstLaunch = 0;
    try { firstLaunch = Number(this.firstLaunch()); } catch (_) { return false; }
    if (!isDue({ firstLaunch, state, now })) return false;
    this.store.set(STORE_KEY, { ...state, asks: state.asks + 1, lastAsk: now });
    return true;
  }

  /** The user's answer; "write" also comes from the settings screen, asked or not. */
  answer(choice) {
    if (!CHOICES.has(choice)) return false;
    if (choice === 'later') return true;
    this.store.set(STORE_KEY, { ...this._state(), answer: choice });
    if (choice === 'write') {
      try { Promise.resolve(this.open(REVIEW_URL)).catch(() => {}); } catch (_) { /* no browser */ }
    }
    return true;
  }

  registerIpc(ipcMain) {
    ipcMain.handle('review-prompt-show', () => this.show());
    ipcMain.handle('review-prompt-answer', (_event, choice) => this.answer(choice));
  }
}

module.exports = { ReviewPrompt, isDue, readState, REVIEW_URL, FIRST_AFTER_MS, AGAIN_AFTER_MS, MAX_ASKS, STORE_KEY };
