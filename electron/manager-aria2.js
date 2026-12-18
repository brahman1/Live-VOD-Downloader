'use strict';

const { app } = require('electron');
const path = require('path');
const { toProgress } = require('./aria2-engine');
const { globalOptionsFromSettings } = require('./aria2-engine');
const { CONNECTIONS_PER_DOWNLOAD } = require('./aria2-engine');
const { sanitizeFileName } = require('./url-router');
const { torrentInfo } = require('./url-router');
const { aria2Checksum } = require('./checksum');
const { USER_AGENTS } = require('./user-agents');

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

      // Paused earlier in this session: aria2 still holds the download.
      if (task.gid && this.aria2.has(task.gid)) {
        await this.aria2.unpause(task.gid);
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
      const headers = [`User-Agent: ${browserAgent ? browserAgent[1].replace(/[\r\n]/g, '').trim() : USER_AGENTS[0]}`];
      const referer = header('referer');
      if (referer && typeof referer[1] === 'string') headers.push(`Referer: ${referer[1].replace(/[\r\n]/g, '').trim()}`);
      // Cookies forwarded by the extension (user opt-in), for downloads behind a login.
      if (options.includeBrowserSession === true && typeof options.customCookies === 'string' && options.customCookies) {
        headers.push(`Cookie: ${options.customCookies.replace(/[\r\n]/g, '')}`);
      }

      const connections = Number(options.connections) > 0 ? Number(options.connections) : CONNECTIONS_PER_DOWNLOAD;
      const checksum = options.checksum ? aria2Checksum(options.checksum) : null;
      const gid = options.torrentFile
        ? await this.aria2.addTorrent(options.torrentFile, { dir })
        : isTorrent
          ? await this.aria2.add(task.url, { dir })
          : await this.aria2.add(task.url, { dir, out, headers, connections, checksum });
      task.gid = gid;
      this.gidToTask.set(gid, id);
      this.sendLog(id, isTorrent ? `aria2 : torrent -> ${dir}` : `aria2 : ${connections} connexions -> ${dir}${checksum ? ' (empreinte vérifiée à la fin)' : ''}`);

      // The user may have paused or cancelled while aria2 was starting.
      if (task.isCancelled || task.finished) {
        this.gidToTask.delete(gid);
        await this.aria2.remove(gid);
      } else if (task.isPaused) {
        await this.aria2.pause(gid);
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
      this.sendLog(id, 'aria2 : métadonnées reçues, téléchargement des fichiers.');
    } else if (status.status === 'complete') {
      this.gidToTask.delete(status.gid);
      task.gid = null;
      this.sendToWindow('download-progress', { id, percent: 100, speed: '', eta: '', size: progress.size });
      this.sendToWindow('download-segments', { id, segments: progress.segments, connections: 0 });
      this._finishTask(id, 'completed');
    } else if (status.status === 'error') {
      this.gidToTask.delete(status.gid);
      task.gid = null;
      this._finishTask(id, 'failed', `ARIA2|${status.errorCode || ''}|${status.errorMessage || ''}`);
    }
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

module.exports = Aria2Tasks;
