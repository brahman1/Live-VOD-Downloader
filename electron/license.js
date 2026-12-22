'use strict';

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TRIAL_DAYS, limitsFor } = require('./plan');
const { winTool } = require('./system-tools');

const DAY_MS = 24 * 60 * 60 * 1000;
// Aval Pro is sold on Gumroad: one product, in two versions (1 year, Lifetime).
const GUMROAD_VERIFY_URL = 'https://api.gumroad.com/v2/licenses/verify';
// Public id of the Aval Pro product. Keys are checked against it, so a key sold for any
// other product is refused.
const GUMROAD_PRODUCT_ID = '67UAGcvNDYAVHVnVel0bQg==';
// A licence is for 2 PCs. Gumroad counts activations but cannot give one back without the
// seller's token, so one spare activation covers a reinstall.
const PCS_PER_LICENCE = 2;
const MAX_ACTIVATIONS = PCS_PER_LICENCE + 1;
const YEAR_MS = 365 * DAY_MS;
// The offline grace period relies on what the last online check left in the settings file. That
// record is sealed for this computer and user, so typing it by hand or copying it from another PC
// unlocks nothing. Not a secret against someone reading the app's code: it stops the easy trick.
const SEAL_PEPPER = 'aval-licence-seal-v1:7f3c9a51e2b84d06';
// Clocks differ a little: a check dated up to 5 minutes ahead still counts.
const CLOCK_SKEW_MS = 5 * 60 * 1000;
// Our own address, which forwards to the shop: the shop page can move without an app update.
const BUY_URLS = {
  pro: 'https://avaldownloader.com/buy/',
};
const OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const REGISTRY_KEY = 'HKCU\\Software\\LiveAndVODDownloader';
// macOS: the trial date is also kept in the login keychain (the Mac's counterpart of the
// registry copy). It is not a secret: a plain date, out of reach of a deleted app folder.
const KEYCHAIN_SERVICE = 'com.aval.trial';
const KEYCHAIN_ACCOUNT = 'TrialStart';

/** The keychain copy, through Apple's own `security` tool: no prompt, no shell. */
const macKeychain = {
  read() {
    const output = execFileSync('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    return Number(output.trim());
  },
  write(startedAt) {
    execFileSync('/usr/bin/security', ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT,
      '-l', 'Aval', '-w', String(Math.trunc(startedAt))], { stdio: 'ignore', timeout: 5000 });
  },
};

/**
 * What a Gumroad purchase gives. Refunded or charged-back purchases give nothing; the
 * "1 year" version ends a year after the purchase, "Lifetime" never does.
 */
function readPurchase(purchase, now = Date.now()) {
  if (!purchase || purchase.refunded || purchase.chargebacked || (purchase.disputed && !purchase.dispute_won)) {
    return { error: 'LICENSE_INVALID' };
  }
  const yearly = /\b1\s*year\b/i.test(String(purchase.variants || ''));
  const soldAt = Date.parse(purchase.sale_timestamp || purchase.created_at || '');
  const expiresAt = yearly ? (Number.isFinite(soldAt) ? soldAt + YEAR_MS : 0) : null;
  if (expiresAt !== null && expiresAt <= now) return { error: 'LICENSE_EXPIRED', expiresAt };
  return { expiresAt };
}

/** A key as shown: its last 4 characters only. */
function maskedKey(key) {
  const text = String(key || '');
  return text ? `••••-${text.slice(-4)}` : '';
}

/** Key of the seal: this computer and this user account. */
function sealKey() {
  let user = '';
  try { user = os.userInfo().username; } catch (_) { /* no user name */ }
  return crypto.createHash('sha256').update([SEAL_PEPPER, os.hostname(), user, os.homedir(), os.platform()].join('\n')).digest();
}

/** Seal of the last online check: the key, when it was checked, and when a 1-year licence ends. */
function sealOf(key, checkedAt, expiresAt) {
  return crypto.createHmac('sha256', sealKey()).update([key, checkedAt, expiresAt || ''].join('|')).digest('hex');
}

/**
 * Start of the Pro trial, kept in three places (config, a machine-wide file,
 * the Windows registry or the macOS keychain); the earliest date wins, so deleting
 * one copy or reinstalling does not start a new trial.
 */
/** True for a folder that is itself, not a link or junction to another place. */
function isPlainFolder(dir) {
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return false;
    const norm = (value) => path.resolve(value).toLowerCase();
    return norm(fs.realpathSync.native(dir)) === norm(dir);
  } catch (_) {
    return false;
  }
}

class TrialClock {
  constructor({ store, userDataDir, platform = process.platform, env = process.env, now = Date.now, keychain }) {
    this.store = store;
    this.platform = platform;
    this.now = now;
    this.keychain = keychain || (platform === 'darwin' ? macKeychain : null);
    this.startedAt = null;
    let globalDir;
    if (platform === 'win32') {
      const candidate = path.join(env.PROGRAMDATA || 'C:\\ProgramData', 'LiveAndVODDownloader');
      try {
        fs.mkdirSync(candidate, { recursive: true });
        // Every account can write in ProgramData: a folder made beforehand as a link (junction)
        // elsewhere would have the app write there. Only a real folder is used.
        if (!isPlainFolder(candidate)) throw new Error('LINKED_FOLDER');
        globalDir = candidate;
      } catch (_) {
        // ProgramData not writable (per-user install without admin rights).
        globalDir = userDataDir;
      }
    } else if (platform === 'darwin') {
      globalDir = path.join(env.HOME || os.homedir(), 'Library', 'Application Support', 'LiveAndVODDownloader');
    } else {
      // Linux: the app's settings are in ~/.config/LiveAndVODDownloader. This copy goes to
      // ~/.local/share instead, so removing the settings folder does not start a new trial.
      const home = env.HOME || os.homedir();
      globalDir = path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'LiveAndVODDownloader');
    }
    this.globalFile = path.join(globalDir, '.sys_trial.json');
  }

  /** The current time, never earlier than the latest one already seen (clock set back). */
  _time() {
    if (this.seen === undefined) this.seen = Number(this.store.get('trial_last_seen', 0)) || 0;
    const time = Math.max(this.now(), this.seen);
    // Written at most once an hour: this is read on every plan check.
    if (time - this.seen > 60 * 60 * 1000) {
      this.seen = time;
      this.store.set('trial_last_seen', time);
    }
    return time;
  }

  /** When the trial started: read once, the first launch starts it. */
  start() {
    if (this.startedAt) return this.startedAt;
    const time = this._time();
    const copies = [this.store.get('trial_started_at', 0)];
    try {
      if (!fs.lstatSync(this.globalFile).isSymbolicLink()) copies.push(JSON.parse(fs.readFileSync(this.globalFile, 'utf8')).startedAt);
    } catch (_) { /* no machine-wide copy yet */ }
    if (this.platform === 'win32') {
      try {
        const output = execFileSync(winTool('reg.exe'), ['query', REGISTRY_KEY, '/v', 'TrialStart'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        copies.push(Number((output.match(/REG_SZ\s+(\d+)/) || [])[1]));
      } catch (_) { /* no registry value yet */ }
    }
    if (this.keychain) {
      try { copies.push(this.keychain.read()); } catch (_) { /* no keychain item yet */ }
    }
    const valid = copies.filter(value => Number.isFinite(value) && value > 0 && value <= time);
    this.startedAt = valid.length ? Math.min(...valid) : time;
    this._save(this.startedAt);
    return this.startedAt;
  }

  _save(startedAt) {
    this.store.set('trial_started_at', startedAt);
    try {
      fs.mkdirSync(path.dirname(this.globalFile), { recursive: true });
      // Written as a new file, never through a link left in its place.
      try { if (fs.lstatSync(this.globalFile).isSymbolicLink()) fs.unlinkSync(this.globalFile); } catch (_) { /* none yet */ }
      const tmp = `${this.globalFile}.${process.pid}.tmp`;
      fs.rmSync(tmp, { force: true });
      fs.writeFileSync(tmp, JSON.stringify({ startedAt }), { flag: 'wx' });
      fs.renameSync(tmp, this.globalFile);
    } catch (_) { /* machine-wide copy is best effort */ }
    if (this.platform === 'win32') {
      try {
        execFileSync(winTool('reg.exe'), ['add', REGISTRY_KEY, '/v', 'TrialStart', '/t', 'REG_SZ', '/d', String(Math.trunc(startedAt)), '/f'], { stdio: 'ignore', windowsHide: true });
      } catch (_) { /* registry copy is best effort */ }
    }
    if (this.keychain) {
      try { this.keychain.write(startedAt); } catch (_) { /* keychain copy is best effort */ }
    }
  }

  endsAt() {
    return this.start() + TRIAL_DAYS * DAY_MS;
  }

  /** Whole days left, counting the current one; 0 once the trial is over. */
  daysLeft() {
    return Math.max(0, Math.ceil((this.endsAt() - this._time()) / DAY_MS));
  }
}

/**
 * Licence state: PRO with a valid Gumroad key (7-day offline grace period), ELITE with a
 * development key, else TRIAL during the first 14 days, else FREE.
 */
class License {
  constructor({ store, userDataDir, fetchFn = globalThis.fetch, masterKeys = [], trial, now = Date.now }) {
    this.store = store;
    this.fetchFn = fetchFn;
    this.now = now;
    // Development-only overrides from the environment; never shipped in releases.
    this.masterKeys = masterKeys.map(key => key.toLowerCase());
    this.trial = trial || new TrialClock({ store, userDataDir });
    /** What the key gives: FREE (no key), PRO or ELITE. */
    this.tier = 'FREE';
  }

  get status() {
    if (this.tier !== 'FREE') return this.tier;
    return this.trial.daysLeft() > 0 ? 'TRIAL' : 'FREE';
  }

  get limits() {
    return limitsFor(this.status);
  }

  isFree() {
    return this.status === 'FREE';
  }

  async validate(key, isManualActivation = false) {
    if (!key || typeof key !== 'string') return { valid: false, status: 'FREE' };
    const cleanKey = key.trim();

    // Development builds only (see main.js): for this run, never saved.
    if (isManualActivation && this.masterKeys.includes(cleanKey.toLowerCase())) {
      return { valid: true, status: 'ELITE', master: true };
    }

    const refuse = error => {
      this._forget();
      return { valid: false, status: 'FREE', error };
    };
    try {
      // This PC already counted as one of the key's activations: later checks do not count again.
      const activatedHere = this.store.get('license_key') === cleanKey && this.store.get('license_instance') === 'gumroad';
      // Checked first without counting, so a refused key takes no activation.
      const data = await this._verify(cleanKey, false);
      if (!data || !data.success) return refuse('LICENSE_INVALID');
      const purchase = readPurchase(data.purchase, this.now());
      if (purchase.error) return refuse(purchase.error);
      if (!activatedHere) {
        const allowed = MAX_ACTIVATIONS * Math.max(1, Number(data.purchase.quantity) || 1);
        if ((Number(data.uses) || 0) >= allowed) return refuse('LICENSE_LIMIT');
        const counted = await this._verify(cleanKey, true);
        if (!counted || !counted.success) return refuse('LICENSE_INVALID');
      }
      const checkedAt = this.now();
      this.store.set('last_validation', checkedAt);
      this.store.set('license_key', cleanKey);
      this.store.set('license_instance', 'gumroad');
      this.store.delete('license_tier');
      if (purchase.expiresAt) this.store.set('license_expires_at', purchase.expiresAt);
      else this.store.delete('license_expires_at');
      this.store.set('license_seal', sealOf(cleanKey, checkedAt, purchase.expiresAt));
      return { valid: true, status: 'PRO' };
    } catch (_) {
      // Offline: a key checked online on this PC in the last 7 days stays valid, until a 1-year
      // licence ends. Only a sealed record counts, never one dated in the future.
      const lastValid = Number(this.store.get('last_validation'));
      const savedKey = this.store.get('license_key');
      const expiresAt = this.store.get('license_expires_at', null);
      const now = this.now();
      if (expiresAt && expiresAt <= now) return refuse('LICENSE_EXPIRED');
      const sealed = typeof this.store.get('license_seal') === 'string'
        && this.store.get('license_seal') === sealOf(savedKey, lastValid, expiresAt);
      if (savedKey && savedKey === cleanKey && sealed && lastValid <= now + CLOCK_SKEW_MS && now - lastValid < OFFLINE_GRACE_MS) {
        return { valid: true, status: 'PRO', offline: true };
      }
      return refuse('LICENSE_OFFLINE_EXPIRED');
    }
  }

  /**
   * Checks a key with Gumroad, for Aval Pro only. `countActivation` adds one to the key's
   * activations. Throws when the service cannot be reached or is failing.
   */
  async _verify(key, countActivation) {
    const res = await this.fetchFn(GUMROAD_VERIFY_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ product_id: GUMROAD_PRODUCT_ID, license_key: key, increment_uses_count: String(countActivation) }).toString(),
    });
    // A server failure or rate limit says nothing about the key: handled like being offline.
    if (res.status >= 500 || res.status === 429) throw new Error(`licence service: HTTP ${res.status}`);
    return res.json();
  }

  _forget() {
    for (const key of ['license_key', 'license_instance', 'last_validation', 'license_tier', 'license_expires_at', 'license_seal']) this.store.delete(key);
  }

  /** Removes the licence from this PC. Its activation stays counted: Gumroad cannot give it back. */
  async release() {
    this._forget();
    this.tier = 'FREE';
    return { success: true };
  }

  /** Re-validates the saved key at startup (master keys are ignored here). */
  async init() {
    const savedKey = this.store.get('license_key');
    if (!savedKey || typeof savedKey !== 'string' || !savedKey.trim()) {
      this.tier = 'FREE';
      this.trial.start();
      return;
    }
    const result = await this.validate(savedKey, false);
    this.tier = result.valid ? result.status : 'FREE';
    if (!result.valid) this._forget();
  }

  /**
   * Checks the saved key again while the app runs (it can stay open for weeks in the tray):
   * a refunded key, or a 1-year licence that has ended, stops unlocking Pro.
   */
  async refresh() {
    const savedKey = this.store.get('license_key');
    if (this.tier === 'FREE' || !savedKey || typeof savedKey !== 'string') return;
    const result = await this.validate(savedKey, false);
    this.tier = result.valid ? result.status : 'FREE';
  }

  async activate(key) {
    const result = await this.validate(key, true);
    if (result.valid) this.tier = result.status;
    return result;
  }

  snapshot() {
    const status = this.status;
    return {
      status,
      // The window only needs to know a key is there: the key itself stays in the main process.
      key: maskedKey(this.store.get('license_key', '')),
      limits: limitsFor(status),
      // Shown while no key is active: days of trial left (0 once over) and its length.
      trialDaysLeft: this.tier === 'FREE' ? this.trial.daysLeft() : 0,
      trialDays: TRIAL_DAYS,
    };
  }

  registerIpc(ipcMain, openExternal) {
    ipcMain.handle('get-license-status', () => this.snapshot());
    ipcMain.handle('buy-license', () => openExternal(BUY_URLS.pro));
  }
}

module.exports = { License, TrialClock, readPurchase, GUMROAD_PRODUCT_ID, MAX_ACTIVATIONS };
