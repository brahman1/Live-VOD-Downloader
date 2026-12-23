'use strict';

const MIN_CONCURRENT = 1;
const MAX_CONCURRENT = 10;

function clampConcurrency(value, fallback = 3) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_CONCURRENT, Math.max(MIN_CONCURRENT, n));
}

/**
 * FIFO download queue with a bounded number of active slots.
 * Pure state: it never spawns processes, the caller starts whatever
 * `startNext()` hands back and calls `release()` when the work stops.
 */
class DownloadQueue {
  constructor(maxConcurrent = 3) {
    this.maxConcurrent = clampConcurrency(maxConcurrent);
    this.waiting = [];
    this.active = new Set();
  }

  /** Adds an id at the end, or before the first waiting one that `before` accepts. */
  enqueue(id, before = null) {
    if (this.active.has(id) || this.waiting.includes(id)) return false;
    const index = before ? this.waiting.findIndex(before) : -1;
    this.waiting.splice(index === -1 ? this.waiting.length : index, 0, id);
    return true;
  }

  /** Takes the next waiting id (the next one `accepts` agrees to) and gives it a slot, or returns null. */
  startNext(accepts = () => true) {
    if (this.active.size >= this.maxConcurrent) return null;
    const index = this.waiting.findIndex(accepts);
    if (index === -1) return null;
    const [id] = this.waiting.splice(index, 1);
    this.active.add(id);
    return id;
  }

  /** Frees the slot held by `id`. Returns true when a slot was actually freed. */
  release(id) {
    return this.active.delete(id);
  }

  /** Drops `id` from the queue, whether it was waiting or active. */
  remove(id) {
    this.waiting = this.waiting.filter(queued => queued !== id);
    return this.active.delete(id);
  }

  /** Reorders a waiting download: 'up', 'down', 'top' or 'bottom'. */
  move(id, direction) {
    const index = this.waiting.indexOf(id);
    if (index === -1) return false;
    const target = {
      up: index - 1,
      down: index + 1,
      top: 0,
      bottom: this.waiting.length - 1,
    }[direction];
    if (target === undefined || target < 0 || target >= this.waiting.length || target === index) return false;
    this.waiting.splice(index, 1);
    this.waiting.splice(target, 0, id);
    return true;
  }

  /** Waiting ids in start order. */
  get waitingIds() {
    return [...this.waiting];
  }

  isActive(id) {
    return this.active.has(id);
  }

  isWaiting(id) {
    return this.waiting.includes(id);
  }

  /** Lowering the limit never stops running work; it only delays new starts. */
  setMaxConcurrent(value) {
    this.maxConcurrent = clampConcurrency(value, this.maxConcurrent);
    return this.maxConcurrent;
  }

  get activeCount() {
    return this.active.size;
  }
}

module.exports = { DownloadQueue, clampConcurrency, MIN_CONCURRENT, MAX_CONCURRENT };
