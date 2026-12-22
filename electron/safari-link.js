'use strict';

// macOS, Safari. Safari has no channel for the app to call the extension, so:
// - pairing: Aval leaves the bridge token in the App Group folder it shares with its Safari
//   extension (AvalSafari.appex, inside Aval.app); the extension's native handler reads it there
//   and gives it to the extension, so no code is typed;
// - sessions: the user shares a site's sign-in from the extension's popup; the app keeps it for
//   this run only, in a file only the user can read, and uses it for links of that site.

const fs = require('fs');
const os = require('os');
const path = require('path');

const TEAM_ID = '85S9R3PNJT';
const GROUP_ID = `${TEAM_ID}.com.aval.shared`;
const PAIRING_FILE = 'bridge.json';

const groupFolder = (home = os.homedir()) => path.join(home, 'Library', 'Group Containers', GROUP_ID);

class SafariPairing {
  /**
   * @param {object} options
   * @param {() => {token: string, port: number, language: string}} options.getPairing
   * @param {() => Promise<boolean>} options.isOwnBuild the app is signed by Aval's team: only
   *   then may it use the App Group (macOS asks the user about any other app).
   */
  constructor({ getPairing, isOwnBuild, home = os.homedir(), platform = process.platform, log = () => {} }) {
    this.getPairing = getPairing;
    this.isOwnBuild = isOwnBuild;
    this.folder = groupFolder(home);
    this.platform = platform;
    this.log = log;
    this.allowed = null;
    this.written = '';
  }

  /** Writes the current pairing when it changed (token, port or language). */
  async refresh() {
    if (this.platform !== 'darwin') return false;
    if (this.allowed === null) this.allowed = await this.isOwnBuild().catch(() => false);
    if (!this.allowed) return false;
    const { token, port, language } = this.getPairing();
    if (!token || !port) return false;
    const content = JSON.stringify({ token, port, language: language === 'fr' ? 'fr' : 'en' });
    if (content === this.written) return true;
    try {
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      const file = path.join(this.folder, PAIRING_FILE);
      // A folder or a file left from before keeps its own rights, and a link would be followed:
      // the rights are set again and the temporary file is always a new one.
      fs.chmodSync(this.folder, 0o700);
      fs.rmSync(`${file}.tmp`, { force: true });
      fs.writeFileSync(`${file}.tmp`, content, { mode: 0o600, flag: 'wx' });
      fs.renameSync(`${file}.tmp`, file);
      this.written = content;
      this.log('Safari pairing ready');
      return true;
    } catch (error) {
      this.log(`Safari pairing not written: ${error.code || error.message}`);
      return false;
    }
  }
}

class SharedSessions {
  constructor({ dir, toNetscape, cleanCookies }) {
    this.dir = dir;
    this.toNetscape = toNetscape;
    this.cleanCookies = cleanCookies;
    this.sites = new Map();
  }

  /** Saves a shared sign-in; returns its file and how many cookies it holds. */
  add({ domains, cookies }) {
    // Only the cookies of the site the user shared, whatever else was sent.
    // The extension names the exact host (www.example.com): a cookie the browser set for the
    // domain above it (.example.com) belongs to that page too, but never one for a bare
    // suffix (com, co.uk).
    const above = (domain, site) => site.endsWith(`.${domain}`) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)
      && !/^(co|com|net|org|gov|ac|edu)\.[a-z]{2}$/.test(domain);
    const own = (domain) => domains.some(site => domain === site || domain.endsWith(`.${site}`) || above(domain, site));
    const kept = this.cleanCookies(cookies).filter(cookie => own(cookie.domain.toLowerCase().replace(/^\./, '')));
    if (kept.length === 0) throw new Error('NO_SESSION');
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, `${domains[0].replace(/[^a-z0-9.-]/gi, '_')}.shared.cookies.txt`);
    fs.writeFileSync(file, this.toNetscape(kept), { mode: 0o600 });
    this.sites.set(domains[0], { domains, file });
    return { file, count: kept.length };
  }

  /** The shared sign-in for this link's site, if the user shared one during this run. */
  fileFor(url) {
    let host;
    try { host = new URL(String(url)).hostname.toLowerCase(); } catch { return null; }
    for (const { domains, file } of this.sites.values()) {
      if (domains.some(site => host === site || host.endsWith(`.${site}`)) && fs.existsSync(file)) return file;
    }
    return null;
  }

  get size() {
    return this.sites.size;
  }

  clear() {
    this.sites.clear();
  }
}

module.exports = { SafariPairing, SharedSessions, groupFolder, GROUP_ID, TEAM_ID, PAIRING_FILE };
