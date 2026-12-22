'use strict';

const fs = require('fs');
const path = require('path');
const { writePrivate } = require('./simple-store');
const { withoutSecretParams } = require('./log-redaction');

const INTERRUPTED_STATUSES = new Set(['pending', 'downloading']);
const HISTORY_STATUSES = new Set(['completed', 'error']);
// Session secrets must never land on disk. A restored raw-stream download
// therefore resumes without the browser cookies it was started with.
const SECRET_OPTION_KEYS = ['cookies', 'customCookies'];

function sanitizeOptions(options) {
  if (!options || typeof options !== 'object') return {};
  const copy = { ...options };
  for (const key of SECRET_OPTION_KEYS) delete copy[key];
  if (copy.rawHeaders && typeof copy.rawHeaders === 'object') {
    copy.rawHeaders = Object.fromEntries(
      Object.entries(copy.rawHeaders).filter(([name]) => name.toLowerCase() !== 'cookie')
    );
  }
  return copy;
}

/** A record as written to disk: a finished one keeps its address without secrets. */
function forDisk(record) {
  if (record.status !== 'completed') return record;
  let options = record.options;
  if (options && typeof options.rawUrl === 'string') options = { ...options, rawUrl: withoutSecretParams(options.rawUrl) };
  // The address the browser ended on is often a signed one, and is of no use once the file is there.
  if (options && options.fallbackUrl !== undefined) { options = { ...options }; delete options.fallbackUrl; }
  return { ...record, url: withoutSecretParams(record.url), options };
}

/**
 * Persists download records to a JSON file. Writes are debounced and atomic
 * (temp file + rename) so a crash mid-write never leaves a truncated file.
 */
class TaskStore {
  constructor(filePath, { debounceMs = 500 } = {}) {
    this.filePath = filePath;
    this.debounceMs = debounceMs;
    this.records = new Map();
    this.saveTimer = null;
  }

  /**
   * Loads records from disk. Downloads that were running or waiting when the
   * app stopped come back as paused so the user decides when to resume them.
   */
  load() {
    this.records.clear();
    let list = [];
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(parsed)) list = parsed;
      }
    } catch (error) {
      console.error('[TaskStore] Unreadable task file, starting empty:', error.message);
      list = [];
    }
    for (const raw of list) {
      if (!raw || typeof raw.id !== 'string' || typeof raw.url !== 'string') continue;
      const record = { ...raw, options: sanitizeOptions(raw.options) };
      if (INTERRUPTED_STATUSES.has(record.status)) {
        record.status = 'paused';
        record.interrupted = true;
      }
      this.records.set(record.id, record);
    }
    return this.all();
  }

  all() {
    return [...this.records.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  get(id) {
    return this.records.get(id);
  }

  has(id) {
    return this.records.has(id);
  }

  create(record) {
    const now = Date.now();
    const full = {
      status: 'pending',
      progress: 0,
      size: '',
      destination: '',
      createdAt: now,
      ...record,
      options: sanitizeOptions(record.options),
    };
    this.records.set(full.id, full);
    this._scheduleSave();
    return full;
  }

  /** Updates an existing record. Unknown ids are ignored (e.g. removed tasks). */
  update(id, patch) {
    const current = this.records.get(id);
    if (!current) return null;
    const next = { ...current, ...patch };
    if (patch.options) next.options = sanitizeOptions(patch.options);
    this.records.set(id, next);
    this._scheduleSave();
    return next;
  }

  remove(id) {
    const existed = this.records.delete(id);
    if (existed) this._scheduleSave();
    return existed;
  }

  clearHistory() {
    for (const [id, record] of this.records) {
      if (HISTORY_STATUSES.has(record.status)) this.records.delete(id);
    }
    this._scheduleSave();
  }

  _scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, this.debounceMs);
  }

  /** Writes immediately. Called on shutdown and by the debounce timer. */
  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      // The history lists every address downloaded: private to this account. A finished
      // download no longer needs its signed address: the signature and keys are left out.
      writePrivate(this.filePath, JSON.stringify(this.all().map(forDisk), null, 2));
    } catch (error) {
      console.error('[TaskStore] Failed to save tasks:', error.message);
    }
  }
}

module.exports = { TaskStore, sanitizeOptions };
