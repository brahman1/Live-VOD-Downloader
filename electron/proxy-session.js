'use strict';

// The proxy set in the settings also carries what the window itself loads (thumbnails, avatars)
// and the sign-in windows: without it, those requests showed the computer's own address to the
// sites while the downloads went through the proxy.

const SCHEMES = { 'http:': 'http', 'https:': 'https', 'socks4:': 'socks4', 'socks4a:': 'socks4', 'socks5:': 'socks5', 'socks5h:': 'socks5' };
const DEFAULT_PORTS = { http: 80, https: 443, socks4: 1080, socks5: 1080 };
// A proxy the app cannot hand to Chromium must not turn into direct requests: they go nowhere.
const NOWHERE = { mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:9' };
const MAX_LOGIN_TRIES = 3;

/**
 * Chromium's proxy settings for the app's proxy setting (the same text yt-dlp gets).
 * @returns {{config: object, credentials: null | {host: string, port: number, username: string, password: string}}}
 */
function chromiumProxy(proxy) {
  if (!proxy) return { config: { mode: 'direct' }, credentials: null };
  let url;
  try { url = new URL(proxy); } catch (_) { return { config: NOWHERE, credentials: null }; }
  const scheme = SCHEMES[url.protocol];
  if (!scheme || !url.hostname) return { config: NOWHERE, credentials: null };
  const port = Number(url.port) || DEFAULT_PORTS[scheme];
  const credentials = url.username
    ? { host: url.hostname.replace(/^\[|\]$/g, ''), port, username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }
    : null;
  // Chromium cannot sign in to a SOCKS proxy: nothing is sent rather than sent around it.
  if (credentials && scheme.startsWith('socks')) return { config: NOWHERE, credentials: null };
  return { config: { mode: 'fixed_servers', proxyRules: `${scheme}://${url.hostname}:${port}` }, credentials };
}

/** Whether Chromium can send requests through this proxy setting (not a SOCKS proxy with a password). */
function carriedByChromium(proxy) {
  const { config } = chromiumProxy(proxy);
  return Boolean(proxy) && config.mode === 'fixed_servers' && config !== NOWHERE;
}

/**
 * fetch for the app's own lookups (is there an update?) through Chromium's network, which
 * follows the proxy. net.fetch cannot stop at a redirect, which the "latest release" lookups
 * read: that one case is done with net.request.
 * @param {Electron.Net} net Electron's net module
 */
function chromiumFetch(net) {
  return (url, init = {}) => {
    if (init.redirect !== 'manual') return net.fetch(url, init);
    return new Promise((resolve, reject) => {
      const request = net.request({ url, method: init.method || 'GET', redirect: 'manual' });
      for (const [name, value] of Object.entries(init.headers || {})) request.setHeader(name, value);
      const answer = (status, headers) => resolve({ status, ok: status >= 200 && status < 300, headers: new Headers(headers) });
      request.on('redirect', (status, _method, location) => {
        answer(status, { location });
        request.abort();
      });
      request.on('response', (response) => {
        response.on('data', () => {});
        answer(response.statusCode, {});
      });
      request.on('error', reject);
      request.end();
    });
  };
}

/**
 * Chromium asks for a proxy's password when a page is opened through it, not for an image in a
 * page: the app's window is a local page, so its images would all be refused by a proxy that
 * wants a password. One request of the app's own, answered here, gives the session the password
 * for the requests that follow.
 * @param {Electron.Net} net Electron's net module
 * @param {string} url an address the app contacts anyway
 */
function signInToProxy(net, url, timeoutMs = 8000) {
  return (ses, credentials) => new Promise((resolve) => {
    let tries = 0;
    const timer = setTimeout(resolve, timeoutMs);
    const done = () => { clearTimeout(timer); resolve(); };
    try {
      const request = net.request({ method: 'HEAD', url, session: ses });
      request.on('login', (authInfo, callback) => {
        tries += 1;
        if (authInfo && authInfo.isProxy && tries <= MAX_LOGIN_TRIES) callback(credentials.username, credentials.password);
        else callback();
      });
      request.on('response', (response) => { response.on('data', () => {}); response.on('end', done); response.on('error', done); });
      request.on('error', done);
      request.end();
    } catch (_) {
      done();
    }
  });
}

class ProxySessions {
  /**
   * @param {object} options
   * @param {() => string} options.getProxy the proxy setting
   * @param {(session: object, credentials: object) => Promise<void>} [options.signIn] see signInToProxy
   */
  constructor({ getProxy, signIn = null, log = () => {} }) {
    this.getProxy = getProxy;
    this.signIn = signIn;
    this.log = log;
    this.sessions = new Set();
    this.credentials = null;
    this.tries = 0;
  }

  /** Puts a session behind the proxy, now and at each later change of the setting. */
  async add(ses) {
    this.sessions.add(ses);
    const { config, credentials } = chromiumProxy(this.getProxy());
    this.credentials = credentials;
    await this._apply(ses, config, credentials);
  }

  /** To call when the settings changed. */
  async refresh() {
    const { config, credentials } = chromiumProxy(this.getProxy());
    this.credentials = credentials;
    this.tries = 0;
    await Promise.all([...this.sessions].map((ses) => this._apply(ses, config, credentials)));
  }

  async _apply(ses, config, credentials) {
    try {
      await ses.setProxy(config);
      // Connections opened before the change would go on as they were, and so would a password.
      await ses.closeAllConnections();
      if (typeof ses.clearAuthCache === 'function') await ses.clearAuthCache();
    } catch (error) {
      this.log(`proxy not applied: ${error.message}`);
      return;
    }
    // Not waited for: the window does not open later because a proxy is slow to answer.
    if (credentials && this.signIn) this.signIn(ses, credentials).catch(() => {});
  }

  /**
   * Answers the proxy's own sign-in with the name and password of the setting, and nothing else:
   * a website's sign-in box is never answered here.
   */
  onLogin(event, authInfo, callback) {
    const known = this.credentials;
    if (!authInfo || !authInfo.isProxy || !known) return;
    if (String(authInfo.host).toLowerCase() !== known.host.toLowerCase() || Number(authInfo.port) !== known.port) return;
    event.preventDefault();
    this.tries += 1;
    // A refused password would be asked again without end.
    if (this.tries > MAX_LOGIN_TRIES) callback();
    else callback(known.username, known.password);
  }
}

module.exports = { chromiumProxy, ProxySessions, signInToProxy, carriedByChromium, chromiumFetch };
