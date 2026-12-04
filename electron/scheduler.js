'use strict';

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesOf(hhmm) {
  const match = TIME.exec(hhmm || '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * True when `date` falls in the daily window [start, stop). Windows may cross
 * midnight (e.g. 23:00 -> 07:00). Equal start and stop means "all day".
 */
function isWithinWindow(date, start, stop) {
  const from = minutesOf(start);
  const to = minutesOf(stop);
  if (from === null || to === null || from === to) return true;
  const now = date.getHours() * 60 + date.getMinutes();
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/**
 * Holds the download queue outside the allowed hours. Calls `onChange(open)`
 * only when the window opens or closes, never on every tick.
 */
class Scheduler {
  constructor({ getSettings, onChange, now = () => new Date(), intervalMs = 30_000 }) {
    this.getSettings = getSettings;
    this.onChange = onChange;
    this.now = now;
    this.intervalMs = intervalMs;
    this.open = null;
    this.timer = null;
  }

  start() {
    this.check();
    this.timer = setInterval(() => this.check(), this.intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Re-evaluates the window; call it after settings change too. */
  check() {
    const s = this.getSettings();
    const open = !s.scheduleEnabled || isWithinWindow(this.now(), s.scheduleStart, s.scheduleStop);
    if (open !== this.open) {
      this.open = open;
      this.onChange(open);
    }
    return open;
  }
}

module.exports = { Scheduler, isWithinWindow, minutesOf, TIME };
