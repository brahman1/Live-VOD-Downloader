'use strict';

const { execSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TRIAL_DAYS, limitsFor } = require('./plan');

const LEMON_API = 'https://api.lemonsqueezy.com/v1/licenses';
const BUY_URLS = {
  pro: 'https://livestreamsownloadmanager.lemonsqueezy.com/checkout/buy/67d072dd-18ac-456c-827f-0c1f9e7c7c17',
};
const DAY_MS = 24 * 60 * 60 * 1000;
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

/** Plan name from the Lemon Squeezy variant/product: ELITE or PRO. */
function tierFromMeta(meta = {}) {
  const variant = String(meta.variant_name || meta.product_name || '').toLowerCase();
  return variant.includes('elite') ? 'ELITE' : 'PRO';
}

/**
 * Start of the Pro trial, kept in three places (config, a machine-wide file,
 * the Windows registry or the macOS keychain); the earliest date wins, so deleting
 * one copy or reinstalling does not start a new trial.
 */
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
      copies.push(JSON.parse(fs.readFileSync(this.globalFile, 'utf8')).startedAt);
    } catch (_) { /* no machine-wide copy yet */ }
    if (this.platform === 'win32') {
      try {
        const output = execSync(`reg query "${REGISTRY_KEY}" /v TrialStart`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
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
      fs.writeFileSync(this.globalFile, JSON.stringify({ startedAt }));
    } catch (_) { /* machine-wide copy is best effort */ }
    if (this.platform === 'win32') {
      try {
        execSync(`reg add "${REGISTRY_KEY}" /v TrialStart /t REG_SZ /d ${Math.trunc(startedAt)} /f`, { stdio: 'ignore', windowsHide: true });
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
 * Licence state: PRO or ELITE with a valid Lemon Squeezy key (7-day offline
 * grace period), else TRIAL during the first 14 days, else FREE.
 */
class License {
  constructor({ store, userDataDir, fetchFn = globalThis.fetch, masterKeys = [], trial }) {
    this.store = store;
    this.fetchFn = fetchFn;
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

    if (isManualActivation && this.masterKeys.includes(cleanKey.toLowerCase())) {
      this.store.set('last_validation', Date.now());
      this.store.set('license_key', cleanKey);
      return { valid: true, status: 'ELITE', master: true };
    }

    try {
      // A key is tied to this PC: activating registers it (the licence allows a set number of PCs),
      // and later checks name the registered PC.
      let instance = this.store.get('license_key') === cleanKey ? this.store.get('license_instance', '') : '';
      let data;
      if (!instance) {
        data = await this._call('activate', { license_key: cleanKey, instance_name: os.hostname().slice(0, 100) || 'PC' });
        if (!data.activated) {
          this._forget();
          const limit = data.license_key && data.license_key.activation_limit && data.license_key.activation_usage >= data.license_key.activation_limit;
          return { valid: false, status: 'FREE', error: limit ? 'LICENSE_LIMIT' : 'LICENSE_INVALID' };
        }
        instance = data.instance.id;
      } else {
        data = await this._call('validate', { license_key: cleanKey, instance_id: instance });
        if (!data.valid) {
          this._forget();
          return { valid: false, status: 'FREE', error: 'LICENSE_INVALID' };
        }
      }
      const status = tierFromMeta(data.meta);
      this.store.set('last_validation', Date.now());
      this.store.set('license_key', cleanKey);
      this.store.set('license_instance', instance);
      this.store.set('license_tier', status);
      return { valid: true, status };
    } catch (_) {
      // Offline: a key validated in the last 7 days stays valid.
      const lastValid = this.store.get('last_validation');
      const savedKey = this.store.get('license_key');
      if (savedKey && savedKey === cleanKey && lastValid && Date.now() - lastValid < OFFLINE_GRACE_MS) {
        return { valid: true, status: this.store.get('license_tier', 'PRO'), offline: true };
      }
      this._forget();
      return { valid: false, status: 'FREE', error: 'LICENSE_OFFLINE_EXPIRED' };
    }
  }

  /** One call to the licence service; throws when it cannot be reached. */
  async _call(action, body) {
    const res = await this.fetchFn(`${LEMON_API}/${action}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  _forget() {
    for (const key of ['license_key', 'license_instance', 'last_validation', 'license_tier']) this.store.delete(key);
  }

  /** Frees this PC's place on the licence, so the key can be used on another one. */
  async release() {
    const key = this.store.get('license_key', '');
    const instance = this.store.get('license_instance', '');
    try {
      if (key && instance) await this._call('deactivate', { license_key: key, instance_id: instance });
    } catch (_) {
      return { success: false, error: 'LICENSE_OFFLINE' };
    }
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

  async activate(key) {
    const result = await this.validate(key, true);
    if (result.valid) this.tier = result.status;
    return result;
  }

  snapshot() {
    const status = this.status;
    return {
      status,
      key: this.store.get('license_key', ''),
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

module.exports = { License, TrialClock, tierFromMeta };
