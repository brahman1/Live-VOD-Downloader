'use strict';

// What each plan allows. One place, read by the engines (which enforce it) and
// sent to the window (which explains it). 0 means "no limit".

const TRIAL_DAYS = 14;

const FREE = Object.freeze({
  /** Tallest picture a video is downloaded in. */
  maxHeight: 1080,
  maxConcurrent: 2,
  /** Live recordings running at the same time. */
  maxLives: 1,
  /** Watched channels that are checked and recorded. */
  maxChannels: 1,
  /** Twitch-ready mode, batch add, site grabber, schedule. */
  proFeatures: false,
});

const PRO = Object.freeze({ maxHeight: 0, maxConcurrent: 10, maxLives: 0, maxChannels: 50, proFeatures: true });

/** Limits of a licence status: FREE, or anything else (TRIAL, PRO, ELITE). */
const limitsFor = (status) => (status === 'FREE' ? FREE : PRO);

module.exports = { TRIAL_DAYS, FREE, PRO, limitsFor };
