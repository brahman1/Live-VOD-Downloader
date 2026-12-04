'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LEMON_API = 'https://api.lemonsqueezy.com/v1/licenses/validate';
const BUY_URLS = {
  pro: 'https://livestreamsownloadmanager.lemonsqueezy.com/checkout/buy/67d072dd-18ac-456c-827f-0c1f9e7c7c17',
  elite: 'https://livestreamsownloadmanager.lemonsqueezy.com/checkout/buy/bfb97181-45cb-458f-b80a-9e050dd30a3a',
};
const FREE_LIMIT = 10;
const OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const REGISTRY_KEY = 'HKCU\\Software\\LiveAndVODDownloader';

/** Plan name from the Lemon Squeezy variant/product: ELITE or PRO. */
function tierFromMeta(meta = {}) {
  const variant = String(meta.variant_name || meta.product_name || '').toLowerCase();
  return variant.includes('elite') ? 'ELITE' : 'PRO';
}

/**
 * Free-plan download counter kept in three places (config, a machine-wide
 * file, the Windows registry); the highest value wins, so deleting one copy
 * does not reset the trial.
 */
class PersistentQuota {
  constructor({ store, userDataDir, platform = process.platform, env = process.env }) {
    this.store = store;
    this.platform = platform;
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
      const home = env.HOME || os.homedir();
      globalDir = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'LiveAndVODDownloader');
    }
    this.globalFile = path.join(globalDir, '.sys_quota.json');
  }

  getUsedCount() {
    let count = 0;
    const local = this.store.get('trial_used_count', 0);
    if (typeof local === 'number' && local > count) count = local;

    try {
      const parsed = JSON.parse(fs.readFileSync(this.globalFile, 'utf8'));
      if (parsed && typeof parsed.used === 'number' && parsed.used > count) count = parsed.used;
    } catch (_) { /* no global copy yet */ }

    if (this.platform === 'win32') {
      try {
        const output = execSync(`reg query "${REGISTRY_KEY}" /v TrialUsed`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        const match = output.match(/REG_DWORD\s+0x([0-9a-fA-F]+)/);
        const value = match ? parseInt(match[1], 16) : NaN;
        if (!Number.isNaN(value) && value > count) count = value;
      } catch (_) { /* no registry value yet */ }
    }

    this.saveCount(count);
    return count;
  }

  saveCount(count) {
    this.store.set('trial_used_count', count);
    try {
      fs.mkdirSync(path.dirname(this.globalFile), { recursive: true });
      fs.writeFileSync(this.globalFile, JSON.stringify({ used: count, updated: Date.now() }));
    } catch (_) { /* machine-wide copy is best effort */ }
    if (this.platform === 'win32') {
      try {
        execSync(`reg add "${REGISTRY_KEY}" /v TrialUsed /t REG_DWORD /d ${Number(count) | 0} /f`, { stdio: 'ignore', windowsHide: true });
      } catch (_) { /* registry copy is best effort */ }
    }
  }

  increment() {
    const next = this.getUsedCount() + 1;
    this.saveCount(next);
    return next;
  }
}

/**
 * License state (FREE / PRO / ELITE), Lemon Squeezy validation with a 7-day
 * offline grace period, and the free-plan quota.
 */
class License {
  constructor({ store, userDataDir, fetchFn = globalThis.fetch, masterKeys = [], quota }) {
    this.store = store;
    this.fetchFn = fetchFn;
    // Development-only overrides from the environment; never shipped in releases.
    this.masterKeys = masterKeys.map(key => key.toLowerCase());
    this.quota = quota || new PersistentQuota({ store, userDataDir });
    this.status = 'FREE';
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
      const res = await this.fetchFn(LEMON_API, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ license_key: cleanKey }),
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        const status = tierFromMeta(data.meta);
        this.store.set('last_validation', Date.now());
        this.store.set('license_key', cleanKey);
        this.store.set('license_tier', status);
        return { valid: true, status, data };
      }
      this.store.delete('license_key');
      return { valid: false, status: 'FREE', error: 'LICENSE_INVALID' };
    } catch (_) {
      // Offline: a key validated in the last 7 days stays valid.
      const lastValid = this.store.get('last_validation');
      const savedKey = this.store.get('license_key');
      if (savedKey && savedKey === cleanKey && lastValid && Date.now() - lastValid < OFFLINE_GRACE_MS) {
        return { valid: true, status: this.store.get('license_tier', 'PRO'), offline: true };
      }
      this.store.delete('license_key');
      return { valid: false, status: 'FREE', error: 'LICENSE_OFFLINE_EXPIRED' };
    }
  }

  /** Re-validates the saved key at startup (master keys are ignored here). */
  async init() {
    const savedKey = this.store.get('license_key');
    if (!savedKey || typeof savedKey !== 'string' || !savedKey.trim()) {
      this.status = 'FREE';
      return;
    }
    const result = await this.validate(savedKey, false);
    this.status = result.valid ? result.status : 'FREE';
    if (!result.valid) {
      this.store.delete('license_key');
      this.store.delete('last_validation');
    }
  }

  async activate(key) {
    const result = await this.validate(key, true);
    if (result.valid) this.status = result.status;
    return result;
  }

  snapshot() {
    const used = this.quota.getUsedCount();
    return {
      status: this.status,
      key: this.store.get('license_key', ''),
      usedDownloads: used,
      remainingDownloads: Math.max(0, FREE_LIMIT - used),
      maxFree: FREE_LIMIT,
    };
  }

  /** True when a free user has used up the trial downloads. */
  freeQuotaExhausted() {
    return this.isFree() && this.quota.getUsedCount() >= FREE_LIMIT;
  }

  /** Counts one free download; returns the quota to show, or null for paid plans. */
  recordDownload() {
    if (!this.isFree()) return null;
    const used = this.quota.increment();
    return { usedDownloads: used, remainingDownloads: Math.max(0, FREE_LIMIT - used) };
  }

  registerIpc(ipcMain, openExternal) {
    ipcMain.handle('get-license-status', () => this.snapshot());
    ipcMain.handle('activate-license', (_event, key) => this.activate(key));
    ipcMain.handle('buy-license', (_event, plan) => openExternal(plan === 'elite' ? BUY_URLS.elite : BUY_URLS.pro));
  }
}

module.exports = { License, PersistentQuota, tierFromMeta, FREE_LIMIT };
