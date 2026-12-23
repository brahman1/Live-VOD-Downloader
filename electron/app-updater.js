'use strict';

const { app, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const { linuxPackageKind, replaceAppImage } = require('./linux-desktop');
const { verifyRelease } = require('./update-signature');
const { markFromInternet } = require('./web-mark');

const WEBSITE_URL = 'https://avaldownloader.com/';
const RELEASES_API = 'https://api.github.com/repos/brahman1/DownloaderWebSite/releases/latest';
// Without the API (limited to 60 requests an hour per address): the release page redirects to its tag.
const RELEASES_PAGE = 'https://github.com/brahman1/DownloaderWebSite/releases/latest';
const RELEASE_FILES = 'https://github.com/brahman1/DownloaderWebSite/releases/download';
const INSTALLER_NAME = 'Aval_Setup.exe';
/** The installer each system downloads, as published with every release. */
function installerName(platform = os.platform(), arch = os.arch(), kind = linuxPackageKind(platform)) {
  if (platform === 'darwin') return `Aval_macOS_${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`;
  if (platform === 'win32') return INSTALLER_NAME;
  // Linux: the same kind of file as this copy (an AppImage stays an AppImage).
  return kind === 'deb'
    ? `Aval_Linux_${arch === 'arm64' ? 'arm64' : 'amd64'}.deb`
    : `Aval_Linux_${arch === 'arm64' ? 'arm64' : 'x86_64'}.AppImage`;
}
// A Mac's architecture in file names; a file naming the other one is never offered.
const MAC_ARCH_WORDS = { arm64: ['arm64', 'aarch64', 'apple-silicon'], x64: ['x64', 'x86_64', 'intel'] };
// The same on Linux, where packages say amd64 (.deb) or x86_64 (AppImage).
const LINUX_ARCH_WORDS = { arm64: ['arm64', 'aarch64'], x64: ['amd64', 'x86_64', 'x64'] };
const AUTO_COOLDOWN = 5 * 60 * 1000;
// The app often stays in the tray for days: it looks again this often.
const CHECK_EVERY = 6 * 60 * 60 * 1000;
const MANUAL_COOLDOWN = 15 * 1000;

function isNewerVersion(latest, current) {
  const parse = v => String(v).split('.').map(n => parseInt(n, 10) || 0);
  const l = parse(latest);
  const c = parse(current);
  for (let i = 0; i < Math.max(l.length, c.length); i++) {
    if ((l[i] || 0) > (c[i] || 0)) return true;
    if ((l[i] || 0) < (c[i] || 0)) return false;
  }
  return false;
}

/** Release asset for this platform (+ its .sha256 file), as published on GitHub. */
function pickAsset(assets = [], platform = os.platform(), arch = os.arch(), kind = linuxPackageKind(platform)) {
  const ext = platform === 'win32' ? '.exe' : platform === 'darwin' ? '.dmg' : kind === 'deb' ? '.deb' : '.appimage';
  const matching = assets.filter(a => a.name.toLowerCase().endsWith(ext));
  // No file for this platform: the website is offered instead, never another OS's installer.
  let best = null;
  if (platform === 'darwin') {
    // This Mac's own disk image (or a universal one); never the other architecture's.
    const own = MAC_ARCH_WORDS[arch === 'arm64' ? 'arm64' : 'x64'];
    const other = MAC_ARCH_WORDS[arch === 'arm64' ? 'x64' : 'arm64'];
    const names = (a) => a.name.toLowerCase();
    best = matching.find(a => names(a) === installerName(platform, arch).toLowerCase())
      || matching.find(a => own.some(word => names(a).includes(word)) && !other.some(word => names(a).includes(word)))
      || matching.find(a => names(a).includes('universal'))
      || null;
  } else if (platform === 'linux') {
    // This computer's architecture only: an x86_64 program does not start on ARM, nor the reverse.
    const own = LINUX_ARCH_WORDS[arch === 'arm64' ? 'arm64' : 'x64'];
    const other = LINUX_ARCH_WORDS[arch === 'arm64' ? 'x64' : 'arm64'];
    const names = (a) => a.name.toLowerCase();
    best = matching.find(a => names(a) === installerName(platform, arch, kind).toLowerCase())
      || matching.find(a => own.some(word => names(a).includes(word)) && !other.some(word => names(a).includes(word)))
      || null;
  } else if (matching.length > 0) {
    best = matching[0];
  }
  const checksum = best && assets.find(a => a.name.toLowerCase() === `${best.name}.sha256`.toLowerCase());
  return { asset: best, checksum: checksum || null };
}

/**
 * App self-update from GitHub releases. A download is only offered when the
 * release publishes a SHA-256 file; the installer is checked against it.
 */
/** The latest release from its page's redirect, when the API refuses: same files, no notes. */
async function releaseFromPage(fetchFn, platform = os.platform(), arch = os.arch()) {
  const res = await fetchFn(RELEASES_PAGE, { method: 'HEAD', redirect: 'manual', headers: { 'User-Agent': 'Aval-App' } });
  const location = res.headers && res.headers.get ? res.headers.get('location') || '' : '';
  const tag = (location.match(/\/releases\/tag\/([^/?#]+)/) || [])[1];
  if (!tag) return null;
  const file = (name) => ({ name, browser_download_url: `${RELEASE_FILES}/${tag}/${name}` });
  const name = installerName(platform, arch);
  return { tag_name: decodeURIComponent(tag), body: '', assets: [file(name), file(`${name}.sha256`), file(`${name}.sig`)] };
}

class AppUpdater {
  constructor({ getWindow, fetchFn = globalThis.fetch, request = (url, onResponse) => https.get(url, onResponse), launch, onNewVersion = () => {}, getVersion = () => app.getVersion(), macInstaller, verifySignature = verifyRelease }) {
    this.verifySignature = verifySignature;
    this.getWindow = getWindow;
    this.getVersion = getVersion;
    // Called once per new version found (a desktop notification while the window is hidden).
    this.onNewVersion = onNewVersion;
    this.notifiedVersion = null;
    this.timer = null;
    // Opens a file the way Explorer does; resolves to '' when it started.
    this.launch = launch || (file => shell.openPath(file));
    // macOS: checks the new app and swaps it in once this one has quit (see mac-update.js).
    this.macInstaller = macInstaller || require('./mac-update');
    this.fetchFn = fetchFn;
    // Asks for the installer's file; replaced when the request must go through a proxy.
    this.request = request;
    this.latest = null;
    this.lastCheckTime = 0;
    this.updateFilePath = null;
    this.installing = false;
    this.leaving = false;
    this.downloading = false;
  }

  _send(channel, payload) {
    const win = this.getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }

  _log(message) {
    console.log('[Updater]', message);
    this._send('app-update-log', message);
  }

  async check(manual = false) {
    try {
      this._log(`Update check (manual: ${manual})`);
      const cooldown = manual ? MANUAL_COOLDOWN : AUTO_COOLDOWN;
      const elapsed = Date.now() - this.lastCheckTime;
      if (elapsed < cooldown) {
        this._log(`Skipped: cooldown, ${Math.round((cooldown - elapsed) / 1000)}s left`);
        if (this.latest) this._send('app-update-available', this.latest);
        else if (manual) this._send('app-update-not-available', { version: this.getVersion() });
        return;
      }

      const res = await this.fetchFn(RELEASES_API, {
        headers: { 'User-Agent': 'Live-VOD-Downloader-App', Accept: 'application/vnd.github.v3+json' },
      }).catch(() => null);
      let data = null;
      if (res && res.ok) {
        data = await res.json();
      } else {
        this._log(`API: ${res ? `HTTP ${res.status}` : 'no answer'}, trying the release page`);
        data = await releaseFromPage(this.fetchFn).catch(() => null);
      }
      if (!data) {
        if (manual) this._send(res && res.status === 403 ? 'app-update-rate-limited' : 'app-update-not-available', { version: this.getVersion() });
        return;
      }

      this.lastCheckTime = Date.now();
      const latestVersion = String(data.tag_name || '').replace(/^[^\d]*/, '').trim();
      const currentVersion = this.getVersion();
      this._log(`Remote ${latestVersion} / local ${currentVersion}`);
      if (!latestVersion || !isNewerVersion(latestVersion, currentVersion)) {
        if (manual) this._send('app-update-not-available', { version: currentVersion });
        return;
      }

      const { asset, checksum } = pickAsset(data.assets);
      // The publisher's signature of that file (see update-signature.js).
      const signature = asset && (data.assets || []).find(a => a.name.toLowerCase() === `${asset.name}.sig`.toLowerCase());
      this._log(`Asset: ${asset ? asset.name : 'none, website fallback'}`);
      this.latest = {
        version: latestVersion,
        releaseNotes: data.body || '',
        downloadUrl: asset ? asset.browser_download_url : WEBSITE_URL,
        checksumUrl: checksum ? checksum.browser_download_url : undefined,
        signatureUrl: signature ? signature.browser_download_url : undefined,
        fileName: asset ? asset.name : undefined,
        // Installed from the app only when the release is signed; else the website is offered.
        isDirectDownload: Boolean(asset && checksum && signature),
      };
      this._send('app-update-available', this.latest);
      if (this.notifiedVersion !== latestVersion) {
        this.notifiedVersion = latestVersion;
        try { this.onNewVersion(latestVersion); } catch (_) { /* a notification is optional */ }
      }
    } catch (error) {
      this._log(`Unexpected error: ${error.message}`);
      if (manual) this._send('app-update-not-available', { version: this.getVersion() });
    }
  }

  /** One download at a time: a second click would fetch the file twice and swap the first away. */
  async download() {
    if (this.downloading) return { success: true };
    this.downloading = true;
    this.transferStarted = false;
    try {
      return await this._download();
    } finally {
      // Still true only while the file is really being fetched; its end or its failure clears it.
      if (!this.transferStarted) this.downloading = false;
    }
  }

  async _download() {
    const latest = this.latest;
    if (!latest || !latest.downloadUrl || !latest.checksumUrl || (latest.isDirectDownload && !latest.signatureUrl)) {
      this._send('app-update-error', 'UPDATE_NO_CHECKSUM');
      shell.openExternal(WEBSITE_URL);
      return { success: false };
    }
    if (!latest.isDirectDownload) {
      shell.openExternal(latest.downloadUrl);
      return { success: true };
    }

    let expected;
    try {
      const response = await this.fetchFn(latest.checksumUrl);
      const text = await response.text();
      expected = (text.match(/\b[a-fA-F0-9]{64}\b/) || [])[0];
      if (!response.ok || !expected) throw new Error('UPDATE_NO_CHECKSUM');
      expected = expected.toLowerCase();
    } catch (error) {
      this._send('app-update-error', error.message);
      return { success: false };
    }

    // The publisher's signature of this version, this file name and this checksum. Without
    // it the file is not even downloaded: a checksum alone comes from the same place as the
    // file. The version is part of what is signed, so an older release cannot be shown as new.
    try {
      const response = await this.fetchFn(latest.signatureUrl);
      const signature = response.ok ? (await response.text()).trim() : '';
      if (!this.verifySignature({ version: latest.version, name: latest.fileName, sha256: expected, signature })) throw new Error('UPDATE_NOT_SIGNED');
    } catch (_) {
      this._log('Refused: the release is not signed by the publisher');
      this._send('app-update-error', 'UPDATE_NOT_SIGNED');
      return { success: false };
    }

    const fileName = path.basename(new URL(latest.downloadUrl).pathname) || 'update_file';
    // A folder of its own with an unpredictable name: nothing else writes there.
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aval-update-')), fileName);
    this.updateFilePath = target;
    this.updateHash = expected;
    this.updateVersion = latest.version;

    this.transferStarted = true;
    const fail = (message) => {
      this.downloading = false;
      fs.unlink(target, () => {});
      this._send('app-update-error', message);
    };
    const get = (url, redirects = 0) => {
      this.request(url, (response) => {
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location && redirects < 5) {
          response.resume();
          get(new URL(response.headers.location, url).toString(), redirects + 1);
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          fail(`HTTP ${response.statusCode}`);
          return;
        }
        const total = parseInt(response.headers['content-length'], 10) || 0;
        const hash = crypto.createHash('sha256');
        const file = fs.createWriteStream(target);
        let received = 0;
        response.on('data', (chunk) => {
          hash.update(chunk);
          received += chunk.length;
          this._send('app-update-progress', { percent: total ? (received / total) * 100 : 0 });
        });
        response.pipe(file);
        file.on('close', () => {
          if (hash.digest('hex') !== expected) {
            fail('UPDATE_CHECKSUM_MISMATCH');
            return;
          }
          this.downloading = false;
          this._send('app-update-progress', { percent: 100 });
          this._send('app-update-downloaded', { version: latest.version });
        });
      }).on('error', (error) => fail(error.message));
    };
    get(latest.downloadUrl);
    return { success: true };
  }

  /**
   * One installation at a time. A second click while the first one checks or copies the update
   * started a second installation, which deleted the file the first was using: on macOS the app
   * closed without being replaced and a half-removed copy stayed in Applications. Once the app
   * is leaving, nothing more is started either.
   */
  async install() {
    if (this.installing || this.leaving) return undefined;
    this.installing = true;
    try {
      return await this._install();
    } finally {
      this.installing = false;
    }
  }

  /** Quits for the installation. If the app is still there after a while, a new try is allowed. */
  _quit() {
    this.leaving = true;
    const timer = setTimeout(() => { this.leaving = false; }, 60000);
    if (timer.unref) timer.unref();
    app.quit();
  }

  _install() {
    const file = this.updateFilePath;
    if (!file || !fs.existsSync(file)) {
      shell.openExternal(WEBSITE_URL);
      return;
    }
    // The file waited on disk since its download: it is run only if it is still the verified one.
    const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (!this.updateHash || actual !== this.updateHash) {
      fs.unlink(file, () => {});
      this.updateFilePath = null;
      this._send('app-update-error', 'UPDATE_CHECKSUM_MISMATCH');
      return;
    }
    if (os.platform() === 'darwin' && path.extname(file).toLowerCase() === '.dmg') return this._installMac(file);
    if (os.platform() === 'linux') return this._installLinux(file);
    if (os.platform() !== 'win32' || path.extname(file).toLowerCase() !== '.exe') {
      shell.showItemInFolder(file);
      this._quit();
      return;
    }
    // The installer asks Windows for administrator rights. A plain process start cannot
    // grant them (it fails with EACCES); opening the file like Explorer shows the prompt.
    return Promise.resolve()
      .then(() => this.launch(file))
      .then((problem) => { if (problem) throw new Error(problem); this._quit(); })
      .catch((error) => {
        console.error('Failed to start the update installer:', error.message);
        this._send('app-update-error', 'UPDATE_LAUNCH_FAILED');
        try { shell.showItemInFolder(file); } catch { /* the folder stays reachable from the website */ }
      });
  }

  /**
   * Linux. AppImage: the new file replaces this one and starts at once; if its folder is not the
   * user's to write, the new file is shown in its folder instead. .deb: the system's software
   * installer opens it (it asks for the password) and the app quits so its files can be replaced.
   */
  async _installLinux(file) {
    const appImage = process.env.APPIMAGE;
    if (appImage && file.toLowerCase().endsWith('.appimage')) {
      try {
        replaceAppImage(file, appImage);
        this._log('Updated in place: Aval restarts');
        app.relaunch({ execPath: appImage, args: [] });
        this._quit();
      } catch (error) {
        this._log(`Replacing the AppImage is not possible (${error.message}): showing the new file`);
        try { fs.chmodSync(file, 0o755); } catch { /* shown either way */ }
        this._send('app-update-error', 'UPDATE_LAUNCH_FAILED');
        shell.showItemInFolder(file);
      }
      return;
    }
    const failed = await Promise.resolve(this.launch(file)).catch(() => 'failed');
    if (failed) {
      this._send('app-update-error', 'UPDATE_LAUNCH_FAILED');
      shell.showItemInFolder(file);
      return;
    }
    this._quit();
  }

  /**
   * macOS: the new Aval.app replaces this one and starts by itself. If the image is genuine but
   * cannot be installed from here (a folder the user may not write to, a test build...), it opens
   * in the Finder for the usual drag to Applications. An image that fails a check (another
   * developer, a broken signature, another version) is deleted, never shown: the app stays open.
   */
  async _installMac(file) {
    try {
      const staged = await this.macInstaller.stageUpdate({ dmg: file, version: this.updateVersion });
      this._log('Update checked and ready: Aval restarts');
      this.macInstaller.scheduleSwap(staged);
    } catch (error) {
      if (!error.imageChecked) {
        this._log(`Update refused (${error.message}): the file is deleted`);
        fs.rmSync(file, { force: true });
        this.updateFilePath = null;
        this._send('app-update-error', 'UPDATE_REFUSED');
        return;
      }
      this._log(`Installing by itself is not possible (${error.message}): opening the disk image`);
      // Dragged by hand, the new app is checked by the Mac like any download. (Not before: an app
      // Aval installs itself must not start with the "downloaded from the internet" question.)
      await markFromInternet(file, { url: this.latest && this.latest.downloadUrl }).catch(() => 0);
      // shell.openPath answers with an error text: then the image is at least shown in the Finder.
      const failed = await Promise.resolve(this.launch(file)).catch(() => 'failed');
      if (failed) shell.showItemInFolder(file);
    }
    this._quit();
  }

  /** Checks now, then every few hours while the app runs. */
  start(every = CHECK_EVERY) {
    this.stop();
    this.check(false);
    this.timer = setInterval(() => this.check(false), every);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  registerIpc(ipcMain) {
    ipcMain.handle('start-app-update', () => this.download());
    ipcMain.handle('install-app-update', () => this.install());
    ipcMain.handle('check-app-update', (_event, manual) => {
      if (!manual && this.latest) this._send('app-update-available', this.latest);
      else this.check(Boolean(manual));
    });
    ipcMain.handle('open-external-url', (_event, url) => {
      const target = typeof url === 'string' && url ? url : WEBSITE_URL;
      if (/^https?:\/\//i.test(target)) shell.openExternal(target);
      return { success: true };
    });
  }
}

module.exports = { AppUpdater, isNewerVersion, pickAsset, releaseFromPage, installerName, WEBSITE_URL };
