'use strict';

const path = require('path');
const { CookieVault } = require('./cookie-vault');

/**
 * In-app sign-in for sites whose content needs an account (Twitch sub-only VODs,
 * YouTube members/age-gated videos, private or login-walled Instagram, Facebook, TikTok,
 * X and Kick posts), and for YouTube's "confirm you are not a bot" check. The user signs in on the site's own page in a
 * separate window with its own session; the app never sees the password. Once signed
 * in, that session's cookies are exported to a private cookies.txt that yt-dlp uses.
 * This works whatever the user's browser is (Chromium on Windows no longer lets other
 * apps read its cookies).
 */
const SITES = {
  twitch: {
    label: 'Twitch',
    domains: ['twitch.tv'],
    loginUrl: 'https://www.twitch.tv/login',
    signedIn: ['auth-token'],
    accountCookie: 'login',
  },
  youtube: {
    label: 'YouTube',
    domains: ['youtube.com'],
    loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
    signedIn: ['LOGIN_INFO', 'SAPISID', '__Secure-3PAPISID'],
    accountCookie: null,
  },
  // signedIn: cookies these sites only set once signed in (checked absent on their sign-in pages).
  kick: {
    label: 'Kick',
    domains: ['kick.com'],
    loginUrl: 'https://kick.com/',
    signedIn: ['session_token'],
    accountCookie: null,
  },
  instagram: {
    label: 'Instagram',
    domains: ['instagram.com'],
    loginUrl: 'https://www.instagram.com/accounts/login/',
    signedIn: ['sessionid'],
    accountCookie: null,
  },
  facebook: {
    label: 'Facebook',
    domains: ['facebook.com'],
    aliases: ['fb.watch', 'fb.com'],
    loginUrl: 'https://www.facebook.com/login/',
    signedIn: ['c_user'],
    accountCookie: null,
  },
  tiktok: {
    label: 'TikTok',
    domains: ['tiktok.com'],
    loginUrl: 'https://www.tiktok.com/login',
    signedIn: ['sessionid', 'sid_tt'],
    accountCookie: null,
  },
  x: {
    label: 'X (Twitter)',
    domains: ['x.com', 'twitter.com'],
    loginUrl: 'https://x.com/i/flow/login',
    signedIn: ['auth_token'],
    accountCookie: null,
  },
};

const domainMatches = (cookieDomain, domains) => {
  const host = String(cookieDomain || '').replace(/^\./, '').toLowerCase();
  return domains.some(domain => host === domain || host.endsWith(`.${domain}`));
};

/** Which supported site a link belongs to, or null. */
function siteForUrl(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  if (host === 'youtu.be') return 'youtube';
  return Object.keys(SITES).find(site => domainMatches(host, [...SITES[site].domains, ...(SITES[site].aliases || [])])) || null;
}

function siteCookies(site, cookies) {
  return (cookies || []).filter(cookie => domainMatches(cookie.domain, SITES[site].domains));
}

function isSignedIn(site, cookies) {
  return siteCookies(site, cookies).some(cookie => SITES[site].signedIn.includes(cookie.name) && cookie.value);
}

/** Electron cookies -> Netscape cookies.txt, the format yt-dlp reads. */
function toNetscape(cookies) {
  const lines = ['# Netscape HTTP Cookie File', '# Written by Aval for yt-dlp. Do not share this file.', ''];
  for (const cookie of cookies) {
    const fields = [cookie.domain, cookie.path || '/', cookie.name, cookie.value];
    if (!cookie.domain || !cookie.name || fields.some(field => /[\t\r\n]/.test(String(field)))) continue;
    const domain = cookie.hostOnly ? cookie.domain.replace(/^\./, '') : (cookie.domain.startsWith('.') ? cookie.domain : `.${cookie.domain}`);
    lines.push([
      `${cookie.httpOnly ? '#HttpOnly_' : ''}${domain}`,
      cookie.hostOnly ? 'FALSE' : 'TRUE',
      cookie.path || '/',
      cookie.secure ? 'TRUE' : 'FALSE',
      cookie.session || !cookie.expirationDate ? '0' : String(Math.floor(cookie.expirationDate)),
      cookie.name,
      cookie.value,
    ].join('\t'));
  }
  return `${lines.join('\n')}\n`;
}

/** Reads back the cookies of a cookies.txt (enough to tell who is signed in). */
function parseNetscape(text) {
  const cookies = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.startsWith('#HttpOnly_') ? raw.slice('#HttpOnly_'.length) : raw;
    if (!line || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    cookies.push({ domain: parts[0], name: parts[5], value: parts[6] });
  }
  return cookies;
}

/** A Chrome user agent: some sign-in pages refuse ones that name Electron. */
function browserUserAgent(electronUserAgent) {
  return String(electronUserAgent || '').replace(/\s+(Electron|[\w.-]*downloader[\w.-]*)\/\S+/gi, '').trim();
}

class SiteLogin {
  /**
   * @param {object} options
   * @param {object} [options.box] encrypts the cookies while no yt-dlp uses them (secret-box.js)
   * @param {() => boolean} [options.isBusy] true while a yt-dlp is running
   * @param {(session: object) => Promise<void>} [options.prepareSession] awaited before a sign-in
   *   window loads anything (the proxy of the settings)
   */
  constructor({ userDataDir, getSession, createWindow, box = null, isBusy = () => false, prepareSession = null }) {
    this.prepareSession = prepareSession;
    this.dir = path.join(userDataDir, 'accounts');
    this.vault = new CookieVault({
      dir: this.dir, box, isBusy, keeps: (site, text) => isSignedIn(site, parseNetscape(text)),
    });
    this.getSession = getSession; // (site) => Electron session for that site's sign-in
    this.createWindow = createWindow; // (site, session) => BrowserWindow
    this.open = new Map();
  }

  cookieFile(site) {
    return path.join(this.dir, `${site}.cookies.txt`);
  }

  _readFileCookies(site) {
    try { return parseNetscape(this.vault.read(site)); } catch { return []; }
  }

  status() {
    return Object.entries(SITES).map(([site, def]) => {
      const cookies = this._readFileCookies(site);
      const signedIn = isSignedIn(site, cookies);
      const account = signedIn && def.accountCookie ? (cookies.find(c => c.name === def.accountCookie) || {}).value || null : null;
      const hosts = [...def.domains, ...(def.aliases || []), ...(site === 'youtube' ? ['youtu.be'] : [])];
      return { site, label: def.label, hosts, signedIn, account };
    });
  }

  /**
   * The cookies.txt to give yt-dlp for this link, when its site is signed in. The file is there
   * only once asked for with useCookieFile (cookie-vault.js), right before yt-dlp starts.
   */
  cookieFileFor(url) {
    const site = siteForUrl(url);
    if (!site || !isSignedIn(site, this._readFileCookies(site))) return null;
    return { site, file: this.cookieFile(site) };
  }

  async _export(site, session) {
    const cookies = siteCookies(site, await session.cookies.get({}));
    this.vault.write(site, toNetscape(cookies));
  }

  /**
   * Opens the site's sign-in page on a blank session (an expired one would be exported again);
   * resolves with the new status once the window closes.
   */
  async signIn(site) {
    if (!SITES[site]) return Promise.resolve({ error: 'UNKNOWN_SITE', accounts: this.status() });
    const existing = this.open.get(site);
    if (existing && !existing.isDestroyed()) {
      existing.focus();
      return Promise.resolve({ error: 'ALREADY_OPEN', accounts: this.status() });
    }
    const session = this.getSession(site);
    try { await session.clearStorageData(); } catch (_) { /* nothing stored */ }
    if (this.prepareSession) await this.prepareSession(session);
    const win = this.createWindow(site, session);
    this.open.set(site, win);

    return new Promise((resolve) => {
      let finished = false;
      const check = async () => {
        if (finished) return;
        try {
          if (isSignedIn(site, await session.cookies.get({}))) {
            finished = true;
            await this._export(site, session);
            if (!win.isDestroyed()) win.close();
          }
        } catch (_) { /* window closing */ }
      };
      const onChanged = () => { setTimeout(check, 300); };
      session.cookies.on('changed', onChanged);
      const timer = setInterval(check, 1500);
      win.on('closed', () => {
        clearInterval(timer);
        session.cookies.removeListener('changed', onChanged);
        this.open.delete(site);
        resolve({ accounts: this.status() });
      });
      win.loadURL(SITES[site].loginUrl);
    });
  }

  async signOut(site) {
    if (!SITES[site]) return this.status();
    const win = this.open.get(site);
    if (win && !win.isDestroyed()) win.close();
    try { await this.getSession(site).clearStorageData(); } catch (_) { /* nothing stored */ }
    this.vault.forget(site);
    return this.status();
  }

  registerIpc(ipcMain) {
    ipcMain.handle('get-accounts', () => this.status());
    ipcMain.handle('sign-in-account', (_event, site) => this.signIn(String(site)));
    ipcMain.handle('sign-out-account', (_event, site) => this.signOut(String(site)));
  }
}

// Sites a sign-in may pass through: each site's own domains, and the accounts they let
// people sign in with (Google, Apple, Facebook, X, Microsoft, LINE, Kakao, Naver). Any other
// page opens in the user's browser instead, where its address can be seen: the sign-in
// window has no address bar, so a link there must not lead to a look-alike login page.
const IDENTITY_DOMAINS = [
  'google.com', 'youtube.com', 'gstatic.com', 'apple.com', 'icloud.com', 'facebook.com', 'instagram.com',
  'x.com', 'twitter.com', 'microsoft.com', 'microsoftonline.com', 'live.com', 'line.me', 'kakao.com', 'naver.com',
  'tiktokv.com', 'twitch.tv', 'kick.com',
];

/** True when the sign-in window for this site may show this address. */
function allowedInSignIn(site, url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  const own = SITES[site] ? [...SITES[site].domains, ...(SITES[site].aliases || [])] : [];
  // Google signs in on its country domains too (accounts.google.fr).
  if (/(^|\.)google\.(com?\.)?[a-z]{2,3}$/.test(host)) return true;
  return [...own, ...IDENTITY_DOMAINS].some((domain) => host === domain || host.endsWith(`.${domain}`));
}

module.exports = { SiteLogin, SITES, siteForUrl, isSignedIn, toNetscape, parseNetscape, browserUserAgent, allowedInSignIn };
