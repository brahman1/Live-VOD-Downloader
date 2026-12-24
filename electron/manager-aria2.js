'use strict';

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { toProgress, formatBytes } = require('./aria2-engine');
const { globalOptionsFromSettings } = require('./aria2-engine');
const { CONNECTIONS_PER_DOWNLOAD } = require('./aria2-engine');
const { sanitizeFileName } = require('./url-router');
const { torrentInfo } = require('./url-router');
const { withDefaultTrackers } = require('./magnet-trackers');
const { aria2Checksum } = require('./checksum');
const { USER_AGENTS } = require('./user-agents');
const { cookieSafeTarget } = require('./cookie-redirects');
const { isPageInsteadOfFile } = require('./page-instead');

/**
 * A server that refuses a file asked over many connections ("too many requests", HTTP 429, or
 * 503), or that cuts the connection: the file is asked again, later and over fewer connections,
 * and what was received is kept. aria2 itself gives up when every connection is refused.
 *
 * A cut connection is often a server that drops what calls itself a browser without being one:
 * the tries then alternate between aria2's own name and the browser's (`ownAgent`).
 */
const GENTLE_STEPS = [
  { connections: 4, waitMs: 5000, ownAgent: true },
  { connections: 1, waitMs: 15000, ownAgent: false },
  { connections: 1, waitMs: 30000, ownAgent: true },
];
/** Refused for asking too much, which the name given has nothing to do with. */
const tooManyRequests = (status) => String(status.errorCode) === '22';
function refusedOrCut(status) {
  const code = String(status.errorCode);
  const message = status.errorMessage || '';
  if (code === '22') return /status=(429|503)\b/.test(message);
  // 2: timeout, 6: network problem, 1: "unknown", told apart by its message.
  // The same cut reads "Got EOF from the server" on Windows and "Failed to receive data, cause:
  // protocol error" on Linux.
  return code === '2' || code === '6' || (code === '1' && /\bEOF\b|network problem|failed to (receive|send) data|protocol error|connection (reset|closed|aborted)/i.test(message));
}

/** The next, gentler try after `tries` of them, never over more connections than before. */
function gentlerTry(tries, connections) {
  const step = GENTLE_STEPS[tries];
  return step ? { ...step, connections: Math.max(1, Math.min(step.connections, connections)) } : null;
}

/**
 * YtDlpManager methods for the aria2 engine: plain files over HTTP(S)/FTP with
 * many connections per file, torrents and metalinks. Mixed into the manager.
 */
class Aria2Tasks {
  async _executeAria2(task) {
    const { id, options } = task;
    if (!this.aria2) {
      this._finishTask(id, 'failed', 'ARIA2_MISSING');
      return;
    }
    const isTorrent = Boolean(options.torrentFile || torrentInfo(task.url));
    // Peers are reached directly: a torrent would bypass the user's proxy.
    if (isTorrent && this.getSettings().proxy) {
      this._finishTask(id, 'failed', 'ARIA2_TORRENT_PROXY');
      return;
    }
    try {
      await this.aria2.start(globalOptionsFromSettings(this.getSettings()));

      // Still waiting for the user's choice of files: ask again rather than download everything.
      if (task.awaitingFiles && this.aria2.has(task.awaitingFiles.gid)) {
        this._sendFileChoice(id);
        return;
      }
      // Paused earlier in this session: aria2 still holds the download.
      if (task.gid && this.aria2.has(task.gid)) {
        for (const gid of task.metalinkGids || [task.gid]) await this.aria2.unpause(gid).catch(() => {});
        this.sendLog(id, 'Reprise (aria2).');
        return;
      }

      // New download, or resumed after a restart: re-adding the same dir/out
      // lets aria2 continue from the partial file and its .aria2 control file.
      const known = this.destinations.get(id);
      const dir = known ? path.dirname(known) : (options.outputFolder || app.getPath('downloads'));
      const out = known ? path.basename(known) : (options.fileName ? sanitizeFileName(options.fileName) : undefined);
      // The browser's own user agent when the extension sent one, so the site sees the same client.
      const header = (wanted) => options.rawHeaders && Object.entries(options.rawHeaders)
        .find(([name, value]) => name.toLowerCase() === wanted && typeof value === 'string' && value.trim());
      const browserAgent = header('user-agent');
      // Second try after a web page came in place of the file: under aria2's own name. Sites
      // that check browsers for robots (Anubis on download mirrors) let a download tool through.
      const headers = task.ownAgent ? [] : [`User-Agent: ${browserAgent ? browserAgent[1].replace(/[\r\n]/g, '').trim() : USER_AGENTS[0]}`];
      const referer = header('referer');
      if (referer && typeof referer[1] === 'string') headers.push(`Referer: ${referer[1].replace(/[\r\n]/g, '').trim()}`);
      // Cookies forwarded by the extension (user opt-in), for downloads behind a login. They
      // only go to the site they belong to: aria2 would also send them after a redirect
      // to another site (see cookie-redirects.js).
      // After a web page came in place of the file: the address the browser itself was
      // receiving the file from, when the extension gave it. The cookies belong to the first
      // address's site: they do not go to this one.
      const source = task.useFallback && options.fallbackUrl ? options.fallbackUrl : task.url;
      let target = source;
      if (!isTorrent && source === task.url && options.includeBrowserSession === true && typeof options.customCookies === 'string' && options.customCookies) {
        const cookie = options.customCookies.replace(/[\r\n]/g, '');
        // With a proxy, nothing is fetched outside aria2 (it would bypass the proxy).
        const safe = this.getSettings().proxy
          ? { url: task.url, keepCookie: true }
          : await cookieSafeTarget(task.url, { cookie, headers: headers.length ? { 'User-Agent': headers[0].slice('User-Agent: '.length) } : {} });
        target = safe.url;
        if (safe.keepCookie) headers.push(`Cookie: ${cookie}`);
        else this.sendLog(id, 'aria2 : le lien mène à un autre site, les cookies ne sont pas envoyés.');
      }

      const connections = task.gentleConnections || (Number(options.connections) > 0 ? Number(options.connections) : CONNECTIONS_PER_DOWNLOAD);
      const checksum = options.checksum ? aria2Checksum(options.checksum) : null;
      // A local .torrent is added paused, so the user can pick its files first.
      const addedPaused = Boolean(options.torrentFile && /\.torrent$/i.test(options.torrentFile));
      const gid = options.torrentFile
        ? await this.aria2.addTorrent(options.torrentFile, { dir, pause: addedPaused })
        : isTorrent
          // A magnet without any tracker gets public ones, or it would find no peer (see magnet-trackers.js).
          ? await this.aria2.add(withDefaultTrackers(task.url), { dir })
          : await this.aria2.add(target, { dir, out, headers, connections, checksum, plainFile: true, fresh: !known });
      task.gid = gid;
      task.plainFile = !isTorrent && !options.torrentFile;
      this.gidToTask.set(gid, id);
      this.sendLog(id, isTorrent ? `aria2 : torrent -> ${dir}` : `aria2 : ${connections} connexions -> ${dir}${checksum ? ' (empreinte vérifiée à la fin)' : ''}`);

      // The user may have paused or cancelled while aria2 was starting.
      if (task.isCancelled || task.finished) {
        this.gidToTask.delete(gid);
        await this.aria2.remove(gid);
      } else if (task.isPaused && !addedPaused) {
        await this.aria2.pause(gid);
      }
      // A local .torrent was added paused: its files are known already.
      if (addedPaused && !task.isCancelled && !task.finished) {
        await this._offerFileChoice(id, gid);
      }
    } catch (error) {
      this.sendLog(id, `aria2 : ${error.message}`);
      this._finishTask(id, 'failed', error.code && error.code.startsWith('ARIA2_') ? error.code : `ARIA2_ERROR|${error.message}`);
    }
  }

  _onAria2Status(status) {
    const id = this.gidToTask.get(status.gid);
    const task = id && this.tasks.get(id);
    if (!task || task.finished) return;

    const progress = toProgress(status);
    if (progress.destination && this.destinations.get(id) !== progress.destination) {
      this.destinations.set(id, progress.destination);
      this.sendToWindow('download-destination', { id, dest: progress.destination });
    }

    if (status.status === 'active' || status.status === 'waiting') {
      if (task.isPaused) return;
      this.sendToWindow('download-progress', { id, percent: progress.percent, speed: progress.speed, eta: progress.eta, size: progress.size });
      this.sendToWindow('download-segments', { id, segments: progress.segments, connections: progress.connections });
    } else if (status.status === 'complete' && Array.isArray(status.followedBy) && status.followedBy.length) {
      // A magnet's metadata, a .torrent or a metalink: aria2 now downloads the real files.
      this.gidToTask.delete(status.gid);
      for (const next of status.followedBy) {
        this.gidToTask.set(next, id);
        this.aria2.track(next);
      }
      task.gid = status.followedBy[0];
      this.sendLog(id, 'aria2 : métadonnées reçues.');
      // Added paused (--pause-metadata): a torrent with several files, and a metalink with
      // several (one download each), wait for the user's choice of files.
      const offer = status.followedBy.length > 1
        ? this._offerMetalinkChoice(id, status.followedBy)
        : this._offerFileChoice(id, task.gid);
      offer.catch((error) => this.sendLog(id, `aria2 : ${error.message}`));
    } else if (status.status === 'complete' && task.metalinkGids && task.metalinkGids.size > 1) {
      // One file of a metalink is done: the task goes on with the others.
      this.gidToTask.delete(status.gid);
      task.metalinkGids.delete(status.gid);
      task.gid = [...task.metalinkGids][0];
    } else if (status.status === 'complete') {
      this.gidToTask.delete(status.gid);
      task.gid = null;
      // A web page saved under the file's name is not the file: never show it as done.
      const saved = task.plainFile ? this.destinations.get(id) || progress.destination : '';
      if (saved && isPageInsteadOfFile(saved)) {
        try { fs.rmSync(saved, { force: true }); } catch { /* already gone */ }
        // First the address the browser was really receiving the file from (the link itself may
        // be a waiting page that sends browsers on after a few seconds), then the link again
        // under aria2's own name.
        if (task.options.fallbackUrl && !task.triedFallback) {
          task.triedFallback = true;
          task.useFallback = true;
          this.sendLog(id, 'aria2 : le site a envoyé une page web à la place du fichier, essai avec l\'adresse suivie par le navigateur.');
          this._executeAria2(task);
          return;
        }
        if (!task.ownAgent) {
          task.useFallback = false;
          task.ownAgent = true;
          this.sendLog(id, 'aria2 : le site a envoyé une page web à la place du fichier, nouvel essai.');
          this._executeAria2(task);
          return;
        }
        this._finishTask(id, 'failed', 'ARIA2_NOT_A_FILE');
        return;
      }
      this.sendToWindow('download-progress', { id, percent: 100, speed: '', eta: '', size: progress.size });
      this.sendToWindow('download-segments', { id, segments: progress.segments, connections: 0 });
      const leftovers = task.leftoverFiles || [];
      task.leftoverFiles = null;
      for (const file of leftovers) {
        try { fs.rmSync(file, { force: true }); } catch (error) { this.sendLog(id, `aria2 : ${path.basename(file)} non retiré (${error.code || error.message}).`); }
      }
      if (leftovers.length) this.sendLog(id, `aria2 : ${leftovers.length} fichier(s) non choisi(s) retiré(s).`);
      // Files were left out: aria2 sees the torrent as unfinished and keeps its control file
      // beside the download. The chosen files are complete; nothing reads it again.
      if (leftovers.length && progress.destination) {
        try { fs.rmSync(`${progress.destination}.aria2`, { force: true }); } catch (_) { /* still held: harmless */ }
      }
      this._finishTask(id, 'completed');
    } else if (status.status === 'error') {
      this.gidToTask.delete(status.gid);
      task.gid = null;
      if (this._retryGently(id, task, status)) return;
      this._finishTask(id, 'failed', `ARIA2|${status.errorCode || ''}|${status.errorMessage || ''}`);
    }
  }

  /** After a refusal or a cut: plans the next, gentler try (see GENTLE_STEPS). False when there is none left. */
  _retryGently(id, task, status) {
    if (!task.plainFile || task.isCancelled || !refusedOrCut(status)) return false;
    const before = task.gentleConnections || (Number(task.options.connections) > 0 ? Number(task.options.connections) : CONNECTIONS_PER_DOWNLOAD);
    const next = gentlerTry(task.gentleTries || 0, before);
    if (!next) return false;
    task.gentleTries = (task.gentleTries || 0) + 1;
    task.gentleConnections = next.connections;
    if (!tooManyRequests(status)) task.ownAgent = next.ownAgent;
    this.sendLog(id, `aria2 : le serveur a refusé ou coupé la connexion (${status.errorMessage || status.errorCode}) ; nouvel essai dans ${Math.round(next.waitMs / 1000)} s avec ${next.connections} connexion(s)${task.ownAgent ? ', sans nom de navigateur' : ''}, ce qui est reçu est gardé.`);
    // Paused meanwhile: resuming starts the gentler try.
    if (task.isPaused) return true;
    this.sendToWindow('download-progress', {
      id,
      percent: toProgress(status).percent,
      speed: this.language === 'fr' ? 'Le serveur a refusé ; nouvel essai...' : 'The server refused; retrying...',
      eta: '',
      size: toProgress(status).size,
    });
    task.retryTimer = setTimeout(() => {
      task.retryTimer = null;
      if (!task.finished && !task.isCancelled && !task.isPaused) this._executeAria2(task);
    }, next.waitMs);
    return true;
  }

  /**
   * Lists the files of a paused torrent. One file: it starts. Several: the window asks
   * which ones to keep (selectTorrentFiles), and the download waits until then.
   */
  async _offerFileChoice(id, gid) {
    const task = this.tasks.get(id);
    if (!task || task.finished || task.isCancelled) return;
    let files;
    try {
      files = await this.aria2.getFiles(gid);
    } catch (error) {
      this.sendLog(id, `aria2 : liste des fichiers indisponible (${error.message}), tout est téléchargé.`);
      await this.aria2.unpause(gid).catch(() => {});
      return;
    }
    const status = await this.aria2.tellStatus(gid, ['dir', 'bittorrent']).catch(() => ({}));
    files = await this._keepUserFiles(id, gid, files, status) || files;
    if (files.length <= 1) {
      if (!task.isPaused) await this.aria2.unpause(gid).catch(() => {});
      return;
    }
    const name = (status.bittorrent && status.bittorrent.info && status.bittorrent.info.name) || task.options.title || '';
    task.awaitingFiles = {
      gid, name, dir: status.dir || '',
      files: files.map(file => ({ index: file.index, path: displayPath(file.path, status.dir, name), length: file.length, fullPath: file.path })),
    };
    this._sendFileChoice(id);
  }

  /**
   * A torrent writes its files where its own paths say, and aria2 checks and overwrites a file
   * already there under the same name. When one of them is a file the user already has (no
   * .aria2 control file next to it, so not an unfinished download of this torrent), the
   * torrent goes to a folder of its own instead. Returns the new file list, or null.
   */
  async _keepUserFiles(id, gid, files, status) {
    const dir = status.dir || '';
    const name = (status.bittorrent && status.bittorrent.info && status.bittorrent.info.name) || '';
    if (!dir) return null;
    const control = name ? path.join(dir, `${name}.aria2`) : '';
    if (control && fs.existsSync(control)) return null;
    const clash = files.some((file) => file.path && fs.existsSync(file.path) && !fs.existsSync(`${file.path}.aria2`));
    if (!clash) return null;
    const base = sanitizeFileName(name || 'torrent') || 'torrent';
    let own = path.join(dir, `${base} (Aval)`);
    for (let n = 2; fs.existsSync(own); n++) own = path.join(dir, `${base} (Aval ${n})`);
    try {
      await this.aria2.changeDir(gid, own);
      this.sendLog(id, `aria2 : un fichier du même nom existe déjà, le torrent va dans « ${path.basename(own)} ».`);
      return await this.aria2.getFiles(gid);
    } catch (error) {
      // Never write over the user's file: stop instead.
      await this.aria2.remove(gid).catch(() => {});
      this._finishTask(id, 'failed', `ARIA2_ERROR|${error.message}`);
      throw error;
    }
  }

  /** A metalink with several files: one aria2 download per file, all paused until chosen. */
  async _offerMetalinkChoice(id, gids) {
    const task = this.tasks.get(id);
    if (!task || task.finished || task.isCancelled) return;
    const files = [];
    let dir = '';
    for (const [n, gid] of gids.entries()) {
      const [file] = await this.aria2.getFiles(gid).catch(() => []);
      if (!dir) dir = ((await this.aria2.tellStatus(gid, ['dir']).catch(() => ({}))).dir) || '';
      files.push({ index: n + 1, gid, path: displayPath(file ? file.path : '', dir, ''), length: file ? file.length : 0, fullPath: file ? file.path : '' });
    }
    task.metalinkGids = new Set(gids);
    task.awaitingFiles = { gid: gids[0], gids, name: task.options.title || 'Metalink', dir, files };
    this._sendFileChoice(id);
  }

  _sendFileChoice(id) {
    const task = this.tasks.get(id);
    const pending = task && task.awaitingFiles;
    if (!pending) return;
    const total = pending.files.reduce((sum, file) => sum + file.length, 0);
    this.sendToWindow('torrent-files', { id, name: pending.name, files: publicFiles(pending.files) });
    this.sendToWindow('download-progress', {
      id, percent: 0, eta: '', size: formatBytes(total),
      speed: this.language === 'fr' ? 'En attente de votre choix de fichiers' : 'Waiting for your choice of files',
    });
    this.sendLog(id, `aria2 : ${pending.files.length} fichiers, en attente du choix.`);
  }

  /** Torrents waiting for a choice of files, for a window opened after the event. */
  pendingFileChoices() {
    const choices = [];
    for (const [id, task] of this.tasks) {
      if (task.awaitingFiles && !task.finished) choices.push({ id, name: task.awaitingFiles.name, files: publicFiles(task.awaitingFiles.files) });
    }
    return choices;
  }

  /** Applies the user's choice (aria2 1-based indexes) and starts the download. */
  async selectTorrentFiles(id, indexes) {
    const task = this.tasks.get(id);
    const pending = task && task.awaitingFiles;
    if (!pending || task.finished) return { success: false, error: 'NO_CHOICE_PENDING' };
    const valid = new Set(pending.files.map(file => file.index));
    const chosen = [...new Set((Array.isArray(indexes) ? indexes : []).map(Number))].filter(index => valid.has(index)).sort((a, b) => a - b);
    if (!chosen.length) return { success: false, error: 'NO_FILE_SELECTED' };
    if (pending.gids) {
      // A metalink: each file is its own download. Those left out are dropped, the others start.
      const picked = new Set(chosen);
      task.awaitingFiles = null;
      for (const file of pending.files) {
        if (picked.has(file.index)) continue;
        this.gidToTask.delete(file.gid);
        task.metalinkGids.delete(file.gid);
        await this.aria2.remove(file.gid).catch(() => {});
      }
      task.gid = [...task.metalinkGids][0];
      if (!task.isPaused) for (const gid of task.metalinkGids) await this.aria2.unpause(gid).catch(() => {});
      this.sendLog(id, `aria2 : ${chosen.length}/${pending.files.length} fichiers choisis.`);
      return { success: true };
    }
    await this.aria2.selectFiles(pending.gid, chosen);
    task.awaitingFiles = null;
    // Pieces are shared across file boundaries, so aria2 also writes bits of the files left out.
    // Those that did not exist before are removed once the torrent is complete.
    const picked = new Set(chosen);
    task.leftoverFiles = pending.files
      .filter(file => !picked.has(file.index) && insideDir(file.fullPath, pending.dir) && !fs.existsSync(file.fullPath))
      .map(file => file.fullPath);
    if (!task.isPaused) await this.aria2.unpause(pending.gid);
    this.sendLog(id, `aria2 : ${chosen.length}/${pending.files.length} fichiers choisis.`);
    return { success: true };
  }

  _onAria2Exit(code) {
    if (this.shuttingDown) return;
    // aria2 died unexpectedly: running files fail, paused ones can be re-added later.
    for (const [gid, id] of this.gidToTask) {
      const task = this.tasks.get(id);
      this.gidToTask.delete(gid);
      if (!task) continue;
      task.gid = null;
      if (!task.isPaused && !task.finished) this._finishTask(id, 'failed', `ARIA2_CRASHED|${code}`);
    }
  }
}

/** A torrent file's path as shown to the user: relative to the torrent's folder. */
function displayPath(filePath, dir, name) {
  let shown = String(filePath || '');
  if (dir && shown.startsWith(dir)) shown = shown.slice(dir.length);
  shown = shown.replace(/\\/g, '/').replace(/^\/+/, '');
  if (name && shown.startsWith(`${name}/`)) shown = shown.slice(name.length + 1);
  return shown;
}

/** The file list sent to the window: no absolute paths. */
function publicFiles(files) {
  return files.map(({ index, path: shown, length }) => ({ index, path: shown, length }));
}

function insideDir(filePath, dir) {
  if (!filePath || !dir) return false;
  const relative = path.relative(path.resolve(dir), path.resolve(filePath));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

Aria2Tasks.displayPath = displayPath;
Aria2Tasks.gentlerTry = gentlerTry;
module.exports = Aria2Tasks;
