const { app } = require('electron');
const { spawn, exec, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const ffmpegPath = require('ffmpeg-static');
const locales = require('../src/locales.json');
const { liveArguments } = require('./platform-adapters');
const { DownloadQueue } = require('./download-queue');
const { DEFAULT_SETTINGS, networkArguments } = require('./settings');
const { toProgress, globalOptionsFromSettings, CONNECTIONS_PER_DOWNLOAD } = require('./aria2-engine');
const { sanitizeFileName, torrentInfo } = require('./url-router');
const { aria2Checksum } = require('./checksum');
const { matchRule, applyRule } = require('./site-rules');
const { categoryFor, folderNameFor } = require('./categories');

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0'
];

class YtDlpManager {
  constructor(window, store, getLicenseStatus, { taskStore = null, getSettings = () => DEFAULT_SETTINGS, aria2 = null } = {}) {
    this.window = window;
    this.store = store;
    this.getLicenseStatus = getLicenseStatus;
    this.taskStore = taskStore;
    this.getSettings = getSettings;
    this.aria2 = aria2;
    this.gidToTask = new Map();
    this.shuttingDown = false;
    // Outside the scheduled hours the queue is held: nothing new starts.
    this.held = false;
    this.completedSinceIdle = 0;
    /** Hooks set by the main process (notifications, after-done action). */
    this.onFinished = null;
    this.onIdle = null;
    if (aria2) {
      aria2.on('status', (status) => this._onAria2Status(status));
      aria2.on('exit', (code) => this._onAria2Exit(code));
    }
    this.processes = new Map();
    this.destinations = new Map();
    this.tasks = new Map();
    const settings = getSettings();
    this.queue = new DownloadQueue(settings.maxConcurrent);
    this.language = settings.language || 'en';
    this.tempDir = path.join(os.tmpdir(), 'livevault-temp');
    if (!fs.existsSync(this.tempDir)) {
      try { fs.mkdirSync(this.tempDir, { recursive: true }); } catch (e) {}
    }
    this.ensureBinariesReady();
  }

  getBinName() {
    if (os.platform() === 'win32') return 'yt-dlp.exe';
    if (os.platform() === 'darwin') return 'yt-dlp_macos';
    return 'yt-dlp'; // Linux
  }

  ensureBinariesReady() {
    const userDataBin = path.join(app.getPath('userData'), 'bin');
    if (!fs.existsSync(userDataBin)) {
      try { fs.mkdirSync(userDataBin, { recursive: true }); } catch (e) {}
    }

    const binName = this.getBinName();
    const targetYtDlp = path.join(userDataBin, binName);
    const targetFfmpeg = path.join(userDataBin, os.platform() === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    const targetFfprobe = path.join(userDataBin, os.platform() === 'win32' ? 'ffprobe.exe' : 'ffprobe');

    // 1. Copy yt-dlp if not present
    let packagedYtDlp = app.isPackaged 
      ? path.join(process.resourcesPath, 'bin', binName)
      : path.join(__dirname, '../bin', binName);

    if (!fs.existsSync(targetYtDlp) && fs.existsSync(packagedYtDlp)) {
      try { fs.copyFileSync(packagedYtDlp, targetYtDlp); } catch (e) {}
    }

    // 2. Copy ffmpeg if not present or size differs
    try {
      const srcFfmpeg = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
      if (fs.existsSync(srcFfmpeg)) {
        const srcSize = fs.statSync(srcFfmpeg).size;
        const tgtSize = fs.existsSync(targetFfmpeg) ? fs.statSync(targetFfmpeg).size : 0;
        if (srcSize !== tgtSize) {
          fs.copyFileSync(srcFfmpeg, targetFfmpeg);
        }
      }
    } catch (e) {}

    // 3. Copy ffprobe if not present or size differs
    try {
      const srcFfprobe = require('ffprobe-static').path.replace('app.asar', 'app.asar.unpacked');
      if (fs.existsSync(srcFfprobe)) {
        const srcSize = fs.statSync(srcFfprobe).size;
        const tgtSize = fs.existsSync(targetFfprobe) ? fs.statSync(targetFfprobe).size : 0;
        if (srcSize !== tgtSize) {
          fs.copyFileSync(srcFfprobe, targetFfprobe);
        }
      }
    } catch (e) {}

    // Fix permissions on Unix
    if (os.platform() !== 'win32') {
      [targetYtDlp, targetFfmpeg, targetFfprobe].forEach(p => {
        try { if (fs.existsSync(p)) fs.chmodSync(p, '755'); } catch (e) {}
      });
    }

    this.binDir = userDataBin;
    return userDataBin;
  }

  getYtDlpPath() {
    const binName = this.getBinName();
    const userBinPath = path.join(app.getPath('userData'), 'bin', binName);
    if (fs.existsSync(userBinPath)) return userBinPath;

    let binPath;
    if (app.isPackaged) {
      binPath = path.join(process.resourcesPath, 'bin', binName);
    } else {
      binPath = path.join(__dirname, '../bin', binName);
    }
    
    if (os.platform() !== 'win32') {
      try { fs.chmodSync(binPath, '755'); } catch (e) {}
    }
    return binPath;
  }

  getFfmpegDir() {
    const userBinDir = path.join(app.getPath('userData'), 'bin');
    const ffmpegInUserBin = path.join(userBinDir, os.platform() === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (fs.existsSync(ffmpegInUserBin)) {
      return userBinDir;
    }
    try {
      const srcFfmpeg = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
      return path.dirname(srcFfmpeg);
    } catch (e) {
      return userBinDir;
    }
  }

  getFfmpegBin() {
    const userBinDir = path.join(app.getPath('userData'), 'bin');
    const ffmpegInUserBin = path.join(userBinDir, os.platform() === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (fs.existsSync(ffmpegInUserBin)) {
      return ffmpegInUserBin;
    }
    return require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
  }

  getFfprobeBin() {
    const userBinDir = path.join(app.getPath('userData'), 'bin');
    const ffprobeInUserBin = path.join(userBinDir, os.platform() === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    if (fs.existsSync(ffprobeInUserBin)) return ffprobeInUserBin;
    return require('ffprobe-static').path.replace('app.asar', 'app.asar.unpacked');
  }

  _redactArgs(args) {
    return args.map((arg, index) => {
      const previous = args[index - 1];
      if (previous === '--cookies') return '[cookies file]';
      if (previous === '--add-header' && /^cookie\s*:/i.test(arg)) return 'Cookie: [redacted]';
      return arg;
    });
  }

  _releaseSlot(task) {
    if (task) this.queue.release(task.id);
  }

  _finishTask(id, status, error) {
    const task = this.tasks.get(id);
    if (!task || task.finished) return;
    task.finished = true;
    if (task.retryTimer) clearTimeout(task.retryTimer);
    if (task.startupTimer) clearTimeout(task.startupTimer);
    if (task.liveMonitor) clearInterval(task.liveMonitor);
    this.processes.delete(id);
    this._releaseSlot(task);
    const gid = task.gid;
    if (gid && this.aria2) {
      // Stop the aria2 transfer; delete files only once aria2 has let go of them.
      this.gidToTask.delete(gid);
      task.gid = null;
      const removal = this.aria2.remove(gid);
      if (task.deleteRequested) removal.finally(() => this._deleteTaskFiles(id, task));
    } else if (task.deleteRequested) {
      this._deleteTaskFiles(id, task);
    }
    this.tasks.delete(id);
    this.queue.remove(id);
    if (status === 'completed') this.sendToWindow('download-complete', { id });
    if (status === 'cancelled') this.sendToWindow('download-error', { id, error: 'CANCELED' });
    if (status === 'failed') this.sendToWindow('download-error', { id, error: error || 'PROCESS_ERROR' });
    if (this.onFinished) {
      try { this.onFinished(id, status, error); } catch (_) { /* never break the queue */ }
    }
    if (status === 'completed') this.completedSinceIdle++;
    this._processQueue();
    this._checkIdle();
  }

  /** Fires onIdle once the queue has drained after at least one success. */
  _checkIdle() {
    if (this.completedSinceIdle === 0 || this.held) return;
    if (this.queue.activeCount > 0 || this.queue.waitingIds.length > 0) return;
    this.completedSinceIdle = 0;
    if (this.onIdle) {
      try { this.onIdle(); } catch (_) { /* ignore */ }
    }
  }

  _emitQueueOrder() {
    this.sendToWindow('queue-order', { waiting: this.queue.waitingIds, held: this.held });
  }

  /** Reorders a waiting download ('up' | 'down' | 'top' | 'bottom'). */
  moveInQueue(id, direction) {
    const moved = this.queue.move(id, direction);
    if (moved) this._emitQueueOrder();
    return moved;
  }

  /**
   * Holds or releases the queue (scheduler). Holding pauses running files and
   * videos but never lives, which would lose what they are broadcasting now.
   */
  setHeld(held) {
    if (held === this.held) return;
    this.held = held;
    if (held) {
      for (const task of this.tasks.values()) {
        if (task.state === 'running' && !task.options?.isLive && !task.isPaused) {
          task.pausedBySchedule = true;
          this.pause(task.id);
        }
      }
    } else {
      for (const task of this.tasks.values()) {
        if (task.pausedBySchedule) {
          task.pausedBySchedule = false;
          this.resume(task.id);
        }
      }
    }
    this._processQueue();
  }

  _formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
  }

  _startLiveMonitor(id, workDir) {
    const task = this.tasks.get(id);
    if (!task || task.liveMonitor) return;
    task.liveStartedAt = Date.now();
    task.liveLastSize = 0;
    task.liveLastSampleAt = task.liveStartedAt;

    const sample = () => {
      const currentTask = this.tasks.get(id);
      if (!currentTask || currentTask.finished || currentTask.isCancelled) return;
      let file;
      try {
        file = fs.readdirSync(workDir, { withFileTypes: true })
          .filter((entry) => entry.isFile() && /\.(part|ytdl)$/i.test(entry.name))
          .map((entry) => {
            const fullPath = path.join(workDir, entry.name);
            return { fullPath, stat: fs.statSync(fullPath) };
          })
          .filter((candidate) => candidate.stat.mtimeMs >= currentTask.liveStartedAt)
          .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || b.stat.size - a.stat.size)[0];
      } catch (_) { return; }
      if (!file || file.stat.size <= currentTask.liveLastSize) return;

      const now = Date.now();
      const sizeDelta = file.stat.size - currentTask.liveLastSize;
      const seconds = Math.max((now - currentTask.liveLastSampleAt) / 1000, 0.1);
      currentTask.liveLastSize = file.stat.size;
      currentTask.liveLastSampleAt = now;
      currentTask.livePartPath = file.fullPath;
      this._markStreamStarted(id);
      const elapsedSeconds = Math.floor((now - currentTask.liveStartedAt) / 1000);
      const elapsed = new Date(elapsedSeconds * 1000).toISOString().slice(11, 19);
      this.sendToWindow('download-progress', {
        id,
        percent: 100,
        speed: `${this._formatFileSize(sizeDelta / seconds)}/s (Live)`,
        eta: `${elapsed} capturé`,
        size: this._formatFileSize(file.stat.size)
      });
    };
    task.liveMonitor = setInterval(sample, 2000);
    sample();
  }

  _waitForStableFile(filePath, requiredStableSamples = 4) {
    return new Promise((resolve) => {
      let previousSize = -1;
      let stableSamples = 0;
      let attempts = 0;
      const timer = setInterval(() => {
        attempts++;
        let size = -1;
        try { size = fs.statSync(filePath).size; } catch (_) {}
        if (size > 0 && size === previousSize) stableSamples++;
        else stableSamples = 0;
        previousSize = size;
        if (stableSamples >= requiredStableSamples || attempts >= 15) {
          clearInterval(timer);
          resolve(stableSamples >= requiredStableSamples);
        }
      }, 1000);
    });
  }

  async _finalizeLivePart(id, task, downloadsDir) {
    if (task.finalizationStarted) return;
    task.finalizationStarted = true;
    const source = task.livePartPath;
    if (!source || !fs.existsSync(source) || fs.statSync(source).size === 0) {
      this.sendLog(id, 'Finalisation impossible : aucun fragment de live exploitable.');
      this._finishTask(id, 'failed', 'LIVE_EMPTY');
      return;
    }

    const stable = await this._waitForStableFile(source);
    if (!stable) {
      this.sendLog(id, 'Le fichier live continue d’être écrit ; finalisation annulée pour éviter un MP4 corrompu.');
      this._finishTask(id, 'failed', 'LIVE_STILL_RECORDING');
      return;
    }

    const sourceWithoutPart = source.replace(/\.part$/i, '');
    const parsedDestination = path.parse(sourceWithoutPart);
    const destination = path.join(
      parsedDestination.dir,
      `${parsedDestination.name}_stopped-${Date.now()}${parsedDestination.ext || '.mp4'}`
    );
    const ffmpegBin = this.getFfmpegBin();
    this.sendLog(id, 'Arrêt du live : remuxage du fichier partiel vers MP4...');
    this.sendToWindow('download-progress', { id, percent: 100, speed: 'Finalisation...', eta: 'Validation MP4', size: this._formatFileSize(fs.statSync(source).size) });

    let proc;
    try {
      // A live .part is often MPEG-TS data despite its extension. FFmpeg detects
      // the container from content and writes a separate MP4; the source is kept
      // until validation succeeds.
      proc = spawn(ffmpegBin, ['-y', '-i', source, '-c', 'copy', destination]);
      this.processes.set(id, proc);
    } catch (error) {
      this.sendLog(id, `Finalisation FFmpeg impossible : ${error.message}`);
      this._finishTask(id, 'failed', 'LIVE_FINALIZE_FAILED');
      return;
    }
    proc.on('error', (error) => {
      this.sendLog(id, `Erreur FFmpeg : ${error.message}`);
      this._finishTask(id, 'failed', 'LIVE_FINALIZE_FAILED');
    });
    proc.on('close', async (code) => {
      this.processes.delete(id);
      if (code !== 0 || !await this._validateMediaFile(destination)) {
        this.sendLog(id, 'Le live n’a pas pu être finalisé ; le fichier .part est conservé.');
        this._finishTask(id, 'failed', 'LIVE_FINALIZE_FAILED');
        return;
      }
      try { fs.unlinkSync(source); } catch (_) {}
      this.destinations.set(id, destination);
      this.sendToWindow('download-destination', { id, dest: destination });
      this.sendLog(id, `Live finalisé : ${destination}`);
      this._finishTask(id, 'completed');
    });
  }

  _markStreamStarted(id) {
    const task = this.tasks.get(id);
    if (!task) return;
    task.streamStarted = true;
    if (task.startupTimer) {
      clearTimeout(task.startupTimer);
      task.startupTimer = null;
    }
  }

  _publishYtDlpProgress(id, output) {
    if (!output.includes('[download]')) return false;

    this._markStreamStarted(id);
    if (output.includes('[download] Destination:')) {
      const dest = output.split('Destination:')[1].trim();
      if (dest) {
        this.destinations.set(id, dest);
        this.sendToWindow('download-destination', { id, dest });
      }
      this.sendToWindow('download-progress', {
        id,
        percent: 0,
        speed: this.language === 'fr' ? 'Flux détecté ; réception en cours...' : 'Stream detected; receiving...',
        eta: '',
        size: ''
      });
      this.sendLog(id, output.trim());
      return true;
    }

    let percent = null, speed = '', eta = '', totalSize = '', downloadedSize = '';
    const percentMatch = output.match(/([\d.]+)%/);
    if (percentMatch) percent = parseFloat(percentMatch[1]);
    const speedMatch = output.match(/at\s+([^\s]+)/);
    if (speedMatch) speed = speedMatch[1];
    const etaMatch = output.match(/ETA\s+([^\s]+)/);
    if (etaMatch) eta = etaMatch[1];
    const sizeOfMatch = output.match(/of\s+[~]?([^\s]+)/);
    if (sizeOfMatch) totalSize = sizeOfMatch[1];
    else {
      const downloadedMatch = output.match(/\[download\]\s+([^\s]+)/);
      if (downloadedMatch && downloadedMatch[1] && !downloadedMatch[1].includes('%')) downloadedSize = downloadedMatch[1];
    }
    const timeMatch = output.match(/\(([\d:]+)\)/);
    if (timeMatch && !eta) eta = `${timeMatch[1]} écoulé`;

    this.sendToWindow('download-progress', {
      id,
      percent: percent || 0,
      speed: speed || (this.language === 'fr' ? 'Réception du flux...' : 'Receiving stream...'),
      eta: eta || '',
      size: totalSize || downloadedSize || ''
    });
    return true;
  }

  _deleteTaskFiles(id, task) {
    const candidates = [this.destinations.get(id), ...(task?.parts || [])]
      .filter(Boolean)
      .flatMap(file => [file, `${file}.part`, `${file}.ytdl`, `${file}.aria2`]);
    for (const file of new Set(candidates)) {
      try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (error) {
        this.sendLog(id, `Suppression impossible : ${error.message}`);
      }
    }
    this.destinations.delete(id);
  }

  _validateMediaFile(filePath) {
    return new Promise((resolve) => {
      if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).size === 0) return resolve(false);
      const ffprobeBin = this.getFfprobeBin();
      const proc = spawn(ffprobeBin, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', filePath]);
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.on('error', () => resolve(false));
      proc.on('close', (code) => resolve(code === 0 && Number.parseFloat(output.trim()) >= 0));
    });
  }

  /** Mirrors download events into the persistent task store. */
  _persistEvent(channel, payload) {
    if (!this.taskStore || !payload || !payload.id) return;
    const { id } = payload;
    const record = this.taskStore.get(id);
    if (!record) return;
    switch (channel) {
      case 'download-progress': {
        const patch = { size: payload.size || record.size || '' };
        if (Number.isFinite(payload.percent)) patch.progress = payload.percent;
        if (record.status !== 'paused' && record.status !== 'error') patch.status = 'downloading';
        this.taskStore.update(id, patch);
        break;
      }
      case 'download-destination':
        this.taskStore.update(id, { destination: payload.dest });
        break;
      case 'download-complete':
        this.taskStore.update(id, { status: 'completed', progress: 100, errorMsg: undefined, finishedAt: Date.now() });
        break;
      case 'download-error':
        this.taskStore.update(id, { status: 'error', errorMsg: payload.error, finishedAt: Date.now() });
        break;
      default:
        break;
    }
  }

  sendToWindow(channel, payload) {
    this._persistEvent(channel, payload);
    if (this.window && !this.window.isDestroyed() && this.window.webContents && !this.window.webContents.isDestroyed()) {
      this.window.webContents['send'](channel, payload);
    }
  }

  sendLog(id, message) {
    this.sendToWindow('log', { id, message: message.toString().trim() });
    console.log(`[${id || 'SYSTEM'}] ${message.toString().trim()}`);
  }

  checkForUpdates() {
    const msg = this.language === 'fr' 
      ? 'Système: Vérification des mises à jour de yt-dlp...' 
      : 'System: Checking for yt-dlp updates...';
    this.sendLog(null, msg);
    
    const ytDlpPath = this.getYtDlpPath();
        
    const proc = spawn(ytDlpPath, ['-U']);
    
    proc.stdout.on('data', (data) => this.sendLog(null, data));
    proc.stderr.on('data', (data) => this.sendLog(null, `[UPDATE ERR] ${data}`));
    
    proc.on('close', (code) => {
      this.sendLog(null, `Update check terminé (Code: ${code})`);
    });

    proc.on('error', (err) => {
      this.sendLog(null, `CRITIQUE : yt-dlp introuvable dans le PATH système. ERREUR: ${err.message}`);
    });
  }

  _processQueue() {
    let id;
    while (!this.held && (id = this.queue.startNext()) !== null) {
      const task = this.tasks.get(id);
      if (!task || task.state !== 'queued') {
        this.queue.release(id);
        continue;
      }
      task.state = 'running';
      const startMsg = this.language === 'fr' ? `Démarrage: ${task.url}` : `Starting: ${task.url}`;
      this.sendLog(task.id, startMsg);
      this.sendToWindow('download-progress', {
        id: task.id,
        percent: 0,
        speed: this.language === 'fr' ? 'Connexion à la plateforme...' : 'Connecting to platform...',
        eta: '',
        size: ''
      });
      if (task.options.engine === 'aria2') {
        this._executeAria2(task);
      } else {
        this._executeYtDlp(task.id, task.url, task.options);
      }
    }
    this._emitQueueOrder();
  }

  // ---------------------------------------------------------------------------
  // aria2 engine: plain files over HTTP(S)/FTP with many connections per file.
  // ---------------------------------------------------------------------------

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
      const headers = [`User-Agent: ${USER_AGENTS[0]}`];
      const referer = options.rawHeaders && Object.entries(options.rawHeaders)
        .find(([name]) => name.toLowerCase() === 'referer');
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

  download(id, url, options) {
    if (options.language) this.language = options.language;

    let isTikTokPhoto = false;
    // TikTok photo workaround to allow audio extraction without crashing yt-dlp
    if (url.includes('tiktok.com') && url.includes('/photo/')) {
        url = url.replace(/\/photo\//, '/video/');
        isTikTokPhoto = true;
        const msg = this.language === 'fr' 
            ? 'Lien TikTok (Photo) détecté. Adaptation du lien en /video/ pour extraire en toute sécurité.' 
            : 'TikTok Link (Photo) detected. Adapting link to /video/ for safe extraction.';
        this.sendLog(id, msg);
    }

    if (this.tasks.has(id)) {
       const err = this.language === 'fr' 
         ? `Erreur: L'ID ${id} est déjà en cours de téléchargement.` 
         : `Error: ID ${id} is already being downloaded.`;
       this.sendLog(id, err);
        return false;
    }

    // Category (IDM-style) and, if enabled, a sub-folder per category. The
    // base folder is kept so a re-download never nests "Video/Video".
    const settings = this.getSettings();
    // Per-site rule (folder, connections, browser cookies), applied once per download.
    if (!options.siteRule) {
      const rule = matchRule(url, settings.siteRules);
      if (rule) {
        options = applyRule(options, rule);
        this.sendLog(id, `Règle du site appliquée : ${rule.domain}`);
      }
    }
    const category = categoryFor({ engine: options.engine, format: options.format, fileName: options.fileName, url });
    const baseFolder = options.baseFolder || options.outputFolder || app.getPath('downloads');
    options = {
      ...options,
      category,
      baseFolder,
      outputFolder: settings.organizeByCategory
        ? path.join(baseFolder, folderNameFor(category, settings.language))
        : baseFolder,
    };
    this.sendToWindow('download-meta', { id, category, outputFolder: options.outputFolder });

    this.tasks.set(id, {
        id,
        state: 'queued',
        isCancelled: false,
        parts: [],
        url: url,
        options: options,
        isTikTokPhoto: isTikTokPhoto
    });

    if (this.taskStore) {
      const title = typeof options.title === 'string' ? options.title.slice(0, 300) : undefined;
      if (this.taskStore.has(id)) {
        this.taskStore.update(id, { url, options, title, status: 'pending', progress: 0, errorMsg: undefined, finishedAt: undefined });
      } else {
        this.taskStore.create({ id, url, options, title });
      }
    }

    this.queue.enqueue(id);
    this.sendLog(id, this.language === 'fr' ? 'Mis en file d\'attente...' : 'Queued...');
    this.sendToWindow('download-progress', { id, percent: 0, speed: 'En attente', eta: '', size: '' });
    this._processQueue();
    return true;
  }

  _executeYtDlp(id, url, options) {
    const downloadsDir = options.outputFolder || app.getPath('downloads');
    
    let suffix = '';
    if (options.format === 'video_all') suffix = '_VS';
    else if (options.format === 'video_only') suffix = '_V';
    else if (options.format === 'audio') suffix = '_S';

    const currentTask = this.tasks.get(id);
    let workDir = downloadsDir;
    
    // Isolate TikTok Photos in a unique temp directory to prevent any path or naming issues during ffmpeg merge
    if (currentTask && currentTask.isTikTokPhoto) {
        workDir = path.join(downloadsDir, `tiktok_tmp_${id}`);
        if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });
        
        this._executeTikTokPhotoProcess(id, url, options, workDir, downloadsDir);
        return;
    }

    // Page URLs are the reliable default: yt-dlp's platform extractors know how to
    // select and merge audio/video. A raw stream can only come from the explicit
    // browser-extension action, never from automatic metadata probing.
    const useRawStream = options.interceptMode === 'raw' && typeof options.rawUrl === 'string';
    const targetUrl = useRawStream ? options.rawUrl : url;
    
    let args = [
      targetUrl,
      '--ffmpeg-location', this.getFfmpegDir(),
      '--newline',
      '-c',
      '-P', `home:${workDir}`,
      '--no-playlist',
      '--restrict-filenames',
      '--print', 'after_move:filepath',
      // Multithreading natif (IDM-like)
      ...(targetUrl.includes('youtube') || targetUrl.includes('youtu.be') || options.isLive ? [] : ['--concurrent-fragments', '16']),
      '-o', options.relentlessMode ? `%(uploader,channel,title).40s_%(upload_date,epoch)s-%(epoch)s.%(ext)s` : `%(uploader,channel,title).40s_%(upload_date,epoch)s.%(ext)s`
    ];

    if (targetUrl.includes('tiktok')) {
       args.push('--add-header', 'Referer: https://www.tiktok.com/');
    }

    if (options.ghostMode) {
      const agent = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
      args.push('--user-agent', agent);
      const ghostMsg = this.language === 'fr' 
        ? 'Ghost Mode activé : User-Agent anonyme injecté.' 
        : 'Ghost Mode enabled: Anonymous User-Agent injected.';
      this.sendLog(id, ghostMsg);
       // --sleep-requests to avoid being flagged as bot easily
      args.push('--sleep-requests', '1');
    } else if (!url.includes('youtube.com') && !url.includes('youtu.be')) {
      args.push('--user-agent', USER_AGENTS[0]);
    }

    if (currentTask && currentTask.isTikTokPhoto) {
      args.push('--write-all-thumbnails');
    }

    // Browser cookies are sensitive. They are used only for an explicit direct
    // stream selection or when the user opts into sharing their session from the
    // extension's download panel.
    const useBrowserSession = useRawStream || options.includeBrowserSession === true;
    if (useBrowserSession && options.customCookies) {
      args.push('--add-header', `Cookie: ${options.customCookies}`);
    }

    if (useBrowserSession && options.rawHeaders) {
      const allowedHeaders = new Set(['referer', 'origin', 'user-agent']);
      for (const [name, value] of Object.entries(options.rawHeaders)) {
        if (allowedHeaders.has(name.toLowerCase()) && typeof value === 'string' && value.trim()) {
          args.push('--add-header', `${name}: ${value.trim()}`);
        }
      }
      this.sendLog(id, 'En-têtes du flux direct appliqués.');
    }

    if (targetUrl.includes('youtube') || targetUrl.includes('youtu.be')) {
      args.push('--extractor-args', 'youtube:player_client=android');
    }

    if (options.useCookies) {
      if (options.cookieBrowser === 'file' && options.cookieFilePath) {
         args.push('--cookies', options.cookieFilePath);
         const fileMsg = this.language === 'fr' 
           ? 'Paramètre: Importation via fichier cookies.txt réussie.' 
           : 'Parameter: Successfully imported via cookies.txt file.';
         this.sendLog(id, fileMsg);
      } else {
         const browser = options.cookieBrowser || 'chrome';
         args.push('--cookies-from-browser', browser);
         const browserMsg = this.language === 'fr' 
           ? `Paramètre: Exportation des cookies de ${browser} activée.` 
           : `Parameter: Browser cookie export (${browser}) enabled.`;
         this.sendLog(id, browserMsg);
      }
    }

      if (options.autoCut) {
        // Split stream into sections (very useful for huge files) or just ignore for now if not fully supported without ffmpeg slicing
        // We will just fetch meta and chat
        this.sendLog(id, 'Auto-Cut actif (Simulation).');
        args.push('--write-description', '--write-thumbnail');
      }

       args.push(...liveArguments(url, options.isLive, options.captureFromStart === true));
       args.push(...networkArguments(this.getSettings()));

      const status = this.getLicenseStatus();
    if (status === 'FREE') {
      // Force 720p maximum and disable mp3/video_only which are PRO features
      if (options.format === 'audio' || options.format === 'video_only' || options.format === 'video_all') {
         options.format = 'optimized';
      }
    }

    if (!useRawStream) {
      if (options.format === 'audio') {
        args.push('-x', '--audio-format', 'mp3');
      } else if (options.format === 'eco') {
        args.push('-f', 'bestvideo[height<=480]+bestaudio/best[height<=480]/best');
      } else if (options.format === 'master') {
        args.push('-f', 'bestvideo+bestaudio/best');
      } else if (options.format === 'video_all' || options.format === 'video_only') {
        let res = options.resolution || '1080';
        if (status === 'FREE' && parseInt(res) > 720) res = '720';

        args.push('--merge-output-format', 'mp4', '--remux-video', 'mp4');
        
        if (options.format === 'video_only') {
           args.push('-f', `bestvideo[ext=mp4][height<=${res}]/bestvideo[height<=${res}]/best`);
        } else {
           args.push('-f', `bestvideo[ext=mp4][height<=${res}]+bestaudio[ext=m4a]/bestvideo[height<=${res}]+bestaudio/best`);
        }
      } else {
        // default optimized
        let maxRes = status === 'FREE' ? '720' : '1080';
        args.push('-f', `bestvideo[height<=${maxRes}]+bestaudio/best[height<=${maxRes}]/best`);
      }
    }

    const ytDlpPath = this.getYtDlpPath();
    const unpackedFfmpeg = this.getFfmpegBin();
    
    if (os.platform() !== 'win32') {
      try { fs.chmodSync(unpackedFfmpeg, '755'); } catch(e) {}
    }

    this.sendLog(id, `Process: ${ytDlpPath} ${this._redactArgs(args).join(' ')}`);

    try {
      const proc = spawn(ytDlpPath, args);
      this.processes.set(id, proc);
      if (options.isLive) this._startLiveMonitor(id, workDir);
      
      proc.on('error', (err) => {
        this.sendLog(id, `Erreur Processus: ${err.message}`);
        this._finishTask(id, 'failed', err.code === 'ENOENT' ? 'YT-DLP_MISSING' : `SYSTEM_ERROR|${err.message}`);
      });

      proc.stdout.on('data', (data) => {
        const output = data.toString();

        const movedPath = output.trim();
        if (movedPath && !movedPath.includes('[download]') && fs.existsSync(movedPath)) {
          this.destinations.set(id, movedPath);
          this.sendToWindow('download-destination', { id, dest: movedPath });
          return;
        }
        if (this._publishYtDlpProgress(id, output)) return;
        if (output.includes('[Merger]')) {
           const destMatch = output.match(/into\s+"([^"]+)"/);
           if (destMatch && destMatch[1]) {
               this.destinations.set(id, destMatch[1].trim());
           }
           this.sendLog(id, 'Fusion Audio/Vidéo en cours via FFmpeg...');
           this.sendToWindow('download-progress', {
               id, percent: 100, speed: 'Fusion...', eta: 'Patientez', size: ''
           });
        }
      });
  
      proc.stderr.on('data', (data) => {
        const errOut = data.toString();

        // yt-dlp writes normal download progress to stderr on Windows. Handle it
        // before filtering FFmpeg chatter, otherwise a healthy HLS recording can
        // look permanently stuck at 0% in the renderer.
        if (this._publishYtDlpProgress(id, errOut)) return;
        
        // --- Live Stream Native Progress (FFmpeg) ---
        // This must run before the HLS spam filter: Windows can batch HLS tags
        // and a valid `size=... time=...` progress line in one stderr event.
        if (errOut.includes('size=') && errOut.includes('time=')) {
           this._markStreamStarted(id);
           let speedStr = '', sizeStr = '', timeStr = '';
           
           const timeMatch = errOut.match(/time=([\d:\.]+)/);
           if (timeMatch) timeStr = timeMatch[1];
           
           const sizeMatch = errOut.match(/size=\s*([^\s]+)/);
           if (sizeMatch) sizeStr = sizeMatch[1];

           const speedMatch = errOut.match(/speed=\s*([^\s]+)/);
           if (speedMatch) speedStr = speedMatch[1];
           
           this.sendToWindow('download-progress', {
              id,
              percent: 100, // Live streams don't have a known max size, fill the bar
              speed: speedStr ? `${speedStr} (Direct)` : 'En direct',
              eta: timeStr ? `${timeStr} capturé` : '',
              size: sizeStr || ''
           });

           // FREE Tier Live restriction (30 mins hard kill)
           if (this.getLicenseStatus() === 'FREE' && timeStr) {
               const timeParts = timeStr.split(':');
               if (timeParts.length >= 2) {
                   const mins = parseInt(timeParts[1]);
                   const hours = parseInt(timeParts[0]);
                   if (hours > 0 || mins >= 30) {
                       this.sendLog(id, 'Avertissement: Limite de 30 minutes atteinte (Version Gratuite). Coupure.');
                       this.cancel(id);
                       setTimeout(() => {
                           this.sendToWindow('download-error', { id, error: 'FREE_LIMIT_LIVE_REACHED' });
                       }, 2000);
                   }
               }
           }
           return;
        }

        // --- FFmpeg / HLS Spam Filters ---
        if (
          errOut.includes('Skip (\'#EXT-X-') || 
          errOut.includes('[hls @') || 
          errOut.includes('https @') || 
          errOut.includes('Opening \'https://') ||
          errOut.includes('Input #') || 
          errOut.includes('Output #') || 
          errOut.includes('Stream mapping:') || 
          errOut.includes('Press [q] to stop') || 
          errOut.includes('Metadata:') || 
          errOut.includes('Stream #') ||
          errOut.includes('Duration: N/A') ||
          errOut.includes('Found duplicated MOOV Atom') ||
          errOut.includes('Unable to extract metadata') ||
          errOut.includes('No supported JavaScript runtime')
        ) {
          return; // Ignore raw ffmpeg verbosity
        }

        // Log if it's a real message
        if (errOut.trim() !== '') {
          this.sendLog(id, `[Erreur/Info] ${errOut.trim()}`);
        }
        
        // Smart Error Mapping
        if (errOut.includes('subscriber-only') || errOut.includes('You must be logged into an account that has access to this subscriber')) {
           const task = this.tasks.get(id);
           if (task) { task.hasFatalError = true; task.fatalErrorCode = 'SUB_ONLY'; }
          this.sendToWindow('download-error', { id, error: 'SUB_ONLY' });
        } else if (errOut.includes('HTTP Error 403') || errOut.includes('Forbidden') || errOut.includes('Unexpected response') || errOut.includes('access denied')) {
           const task = this.tasks.get(id);
           if (task) { task.hasFatalError = true; task.fatalErrorCode = options.useCookies ? 'PLATFORM_BLOCKED' : 'NEEDS_COOKIES'; }
          if (!options.useCookies) {
             this.sendToWindow('download-error', { id, error: 'NEEDS_COOKIES' });
          } else {
             this.sendToWindow('download-error', { id, error: 'PLATFORM_BLOCKED' });
          }
        } else if (errOut.includes('offline') || errOut.includes('Sign in to confirm your age') || errOut.includes('not found') || errOut.includes('not currently live')) {
           const task = this.tasks.get(id);
           if (task) { task.hasFatalError = true; task.fatalErrorCode = 'RESTRICTED_OR_OFFLINE'; }
          this.sendToWindow('download-error', { id, error: 'RESTRICTED_OR_OFFLINE' });
          if (errOut.includes('offline') || errOut.includes('not found') || errOut.includes('not currently live')) {
              this.sendToWindow('download-error', { id, error: 'OFFLINE' });
          }
        } else if (errOut.includes('HTTP Error 429')) {
           const task = this.tasks.get(id);
           if (task) { task.hasFatalError = true; task.fatalErrorCode = 'IP_BLOCKED'; }
          this.sendToWindow('download-error', { id, error: 'IP_BLOCKED' });
        } else if (errOut.includes('ffprobe or ffmpeg not found')) {
           const task = this.tasks.get(id);
           if (task) { task.hasFatalError = true; task.fatalErrorCode = 'FFMPEG_MISSING'; }
          this.sendToWindow('download-error', { id, error: 'FFMPEG_MISSING' });
        } else if (errOut.includes('No space left on device') || errOut.includes('Errno 28')) {
           const task = this.tasks.get(id);
           if (task) { task.hasFatalError = true; task.fatalErrorCode = 'DISK_FULL'; }
          this.sendToWindow('download-error', { id, error: 'DISK_FULL' });
        }
      });
  
      proc.on('close', async (code) => {
        // Delete processes reference early so it doesn't block restart
        this.processes.delete(id);

        const task = this.tasks.get(id);
        if (!task || task.finished) return;
        if (task.liveMonitor) {
          clearInterval(task.liveMonitor);
          task.liveMonitor = null;
        }
        if (task.startupTimer) {
          clearTimeout(task.startupTimer);
          task.startupTimer = null;
        }

        // --- PAUSE: process was killed by user to pause the download ---
        // The .part file must stay on disk for yt-dlp's -c flag to resume later.
        // Do NOT rename, do NOT send any completion event.
        if (task && task.isPaused && !task.isCancelled) {
          this.sendLog(id, 'Processus arrêté (pause). Fichier .part conservé pour reprise.');
          // A paused download must give its slot back, otherwise a few pauses
          // starve the whole queue.
          this._releaseSlot(task);
          if (task.resumeRequested) {
            task.resumeRequested = false;
            this._requeue(task);
          }
          this._processQueue();
          return;
        }

        if (task && task.isFinalizingLive) {
          this._finalizeLivePart(id, task, downloadsDir);
          return;
        }

        // --- FATAL ERROR (e.g. SUB_ONLY): error was already sent via stderr, silently exit ---
        if (task && task.hasFatalError) {
          this._finishTask(id, 'failed', task.fatalErrorCode || 'PLATFORM_BLOCKED');
          return;
        }

        // A partial file is resumable data, not a successful media file. Never rename
        // .part/.ytdl files, and never report them as completed.
        if (task && task.isCancelled) {
             this._finishTask(id, 'cancelled');
             return;
        }

        if (code !== 0) {
          // Transient network failures on a live should not turn into a fake
          // completed file. Retry a bounded number of times while keeping the
          // existing queue slot; explicit platform/offline errors above remain
          // terminal and are never retried.
          if (options.isLive && options.relentlessMode && (task.retryCount || 0) < 5) {
            task.retryCount = (task.retryCount || 0) + 1;
            task.state = 'retrying';
            this.sendLog(id, `Live interrompu ; nouvelle tentative ${task.retryCount}/5 dans 5 secondes.`);
            task.retryTimer = setTimeout(() => {
              const currentTask = this.tasks.get(id);
              if (currentTask && !currentTask.isCancelled && !currentTask.hasFatalError) {
                currentTask.state = 'running';
                this._executeYtDlp(id, currentTask.url, currentTask.options);
              }
            }, 5000);
            return;
          }
          this._finishTask(id, 'failed', `CRASH|${code === null ? 'SIGNALLED' : code}`);
          return;
        }

        const finalDest = this.destinations.get(id);
        if (task.isTikTokPhoto && finalDest && fs.existsSync(finalDest)) {
            this._convertTikTokPhotoToVideo(id, finalDest, downloadsDir);
            return; // wait for ffmpeg to finish before sending complete
        }

        if (!await this._validateMediaFile(finalDest)) {
          this.sendLog(id, 'La sortie ne passe pas la vérification FFprobe ; le fichier partiel est conservé pour reprise.');
          this._finishTask(id, 'failed', 'INVALID_MEDIA_OUTPUT');
          return;
        }
        this._finishTask(id, 'completed');
      });

    } catch (e) {
      this.sendToWindow('download-error', { id, error: 'PROCESS_ERROR' });
    }
  }

  cancel(id) {
    const task = this.tasks.get(id);
    if (!task) return;
    task.isCancelled = true;

    const proc = this.processes.get(id);
    if (!proc) {
        // A queued task has never occupied a slot. Cancelling it must not alter
        // the concurrency counter or pretend that a file was completed.
        this._finishTask(id, 'cancelled');
        return;
    }

    task.state = 'cancelling';
    this.sendLog(id, 'Annulation ; le fichier partiel sera conservé pour reprise.');

    if (os.platform() === 'win32') {
       exec(`taskkill /pid ${proc.pid} /T /F`);
    } else {
       proc.kill('SIGINT');
    }
  }

  stopLive(id) {
    const task = this.tasks.get(id);
    if (!task || !task.options?.isLive) return this.cancel(id);
    const proc = this.processes.get(id);
    if (!proc) {
      this._finalizeLivePart(id, task, task.options.outputFolder || app.getPath('downloads'));
      return;
    }
    task.isFinalizingLive = true;
    task.state = 'finalizing';
    this.sendLog(id, 'Arrêt demandé : le live sera finalisé en MP4.');
    if (os.platform() === 'win32') exec(`taskkill /pid ${proc.pid} /T /F`);
    else proc.kill('SIGINT');
  }

  shutdown() {
    // Electron can exit while yt-dlp still owns an FFmpeg child. Kill the whole
    // process tree synchronously so Windows releases .part files before the app
    // has terminated. Partial data is intentionally left in place for recovery.
    for (const [id, proc] of this.processes) {
      const task = this.tasks.get(id);
      if (task?.liveMonitor) clearInterval(task.liveMonitor);
      if (task?.retryTimer) clearTimeout(task.retryTimer);
      if (os.platform() === 'win32' && proc?.pid) {
        try { spawnSync('taskkill.exe', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }); } catch (_) {}
      } else {
        try { proc?.kill('SIGTERM'); } catch (_) {}
      }
    }
    this.processes.clear();
    this.shuttingDown = true;
    if (this.aria2) this.aria2.stop();
    // Running downloads are saved as-is and come back paused on next launch.
    if (this.taskStore) this.taskStore.flush();
  }

  pause(id) {
    const proc = this.processes.get(id);
    const task = this.tasks.get(id);
    if (!task || task.isPaused || task.finished) return;

    this.sendLog(id, 'Mise en pause du téléchargement...');

    // Mark as paused BEFORE killing so the close handler doesn't trigger completion
    task.isPaused = true;
    task.resumeRequested = false;
    task.state = 'paused';
    if (this.taskStore) this.taskStore.update(id, { status: 'paused' });
    this.sendToWindow('download-state', { id, status: 'paused', bySchedule: Boolean(task.pausedBySchedule) });

    if (task.gid && this.aria2) {
      // aria2 keeps the transfer paused in memory; resume() unpauses it.
      this.aria2.pause(task.gid).catch((error) => this.sendLog(id, `aria2 pause : ${error.message}`));
      this.queue.remove(id);
      this._processQueue();
      return;
    }

    if (!proc) {
      // Waiting in the queue or between live retries: nothing to kill, just
      // leave the queue and hand any slot to the next download.
      if (task.retryTimer) {
        clearTimeout(task.retryTimer);
        task.retryTimer = null;
      }
      this.queue.remove(id);
      this._processQueue();
      return;
    }

    // Kill the process immediately — the .part file stays on disk
    // yt-dlp's -c (continue) flag will pick up from the .part file on resume
    if (os.platform() === 'win32') {
      exec(`taskkill /pid ${proc.pid} /T /F`, () => {
        this.sendLog(id, 'Téléchargement suspendu. Le fichier partiel est conservé.');
      });
    } else {
      try { proc.kill('SIGINT'); } catch(e) {}
    }
  }

  resume(id) {
    const task = this.tasks.get(id);
    if (!task || !task.isPaused) return;

    this.sendLog(id, 'Reprise du téléchargement...');
    // An explicit resume (user or scheduler) settles who paused it.
    task.pausedBySchedule = false;

    if (this.processes.has(id)) {
      // The paused process is still shutting down; requeue once it has closed
      // so two yt-dlp instances never write the same .part file.
      task.resumeRequested = true;
      return;
    }
    this._requeue(task);
    this._processQueue();
  }

  /** Puts a paused task back in the queue; yt-dlp's -c flag resumes from the .part file. */
  _requeue(task) {
    task.isPaused = false;
    task.state = 'queued';
    if (this.taskStore) this.taskStore.update(task.id, { status: 'pending', interrupted: undefined });
    this.sendToWindow('download-state', { id: task.id, status: 'pending' });
    this.queue.enqueue(task.id);
    this.sendToWindow('download-progress', {
      id: task.id,
      percent: this.taskStore?.get(task.id)?.progress || 0,
      speed: this.language === 'fr' ? 'En attente' : 'Queued',
      eta: '',
      size: this.taskStore?.get(task.id)?.size || ''
    });
  }

  /**
   * Rebuilds paused tasks from the store after a restart so they can be
   * resumed. Must run before any new download is accepted.
   */
  restore() {
    if (!this.taskStore) return;
    for (const record of this.taskStore.all()) {
      if (record.status !== 'paused') continue;
      this.tasks.set(record.id, {
        id: record.id,
        state: 'paused',
        isPaused: true,
        isCancelled: false,
        parts: [],
        url: record.url,
        options: { ...record.options },
        isTikTokPhoto: false
      });
      if (record.destination) this.destinations.set(record.id, record.destination);
    }
  }

  getTasks() {
    return this.taskStore ? this.taskStore.all() : [];
  }

  clearHistory() {
    if (this.taskStore) this.taskStore.clearHistory();
  }

  /** Applies settings that affect running state (queue size, log language). */
  applySettings(settings) {
    this.queue.setMaxConcurrent(settings.maxConcurrent);
    if (settings.language) this.language = settings.language;
    if (this.aria2 && this.aria2.isRunning()) {
      try {
        // The speed limit is global for aria2: it caps all file downloads together.
        this.aria2.setGlobalOptions(globalOptionsFromSettings(settings)).catch(() => {});
      } catch (error) {
        // SOCKS proxy: aria2 cannot use it, so it must not keep downloading without it.
        this.sendLog(null, `aria2 : ${error.message}`);
        for (const id of [...this.gidToTask.values()]) {
          if (!this.tasks.get(id)?.isPaused) this.pause(id);
        }
      }
      // Torrent peers never go through a proxy: pause them as soon as one is set.
      if (settings.proxy) {
        for (const id of new Set(this.gidToTask.values())) {
          const task = this.tasks.get(id);
          if (task && !task.isPaused && (task.options.torrentFile || torrentInfo(task.url))) this.pause(id);
        }
      }
    }
    this._processQueue();
  }



  _mergeParts(id, parts, options) {
      if (parts.length === 1) {
          this.sendLog(id, `Mode Acharné: Assemblage ignoré (un seul morceau capturé).`);
          this.sendToWindow('download-complete', { id });
          return;
      }

      this.sendLog(id, `Mode Acharné: Assemblage de ${parts.length} morceaux en cours...`);
      this.sendToWindow('download-progress', {
           id, percent: 100, speed: 'Assemblage...', eta: 'Finalisation', size: ''
      });

      const downloadsDir = options.outputFolder || app.getPath('downloads');
      const concatFile = path.join(this.tempDir, `concat_${id}.txt`);
      
      // Get base extension from first part
      const ext = path.extname(parts[0]);
      // Construct final filename: "My Video [ID].mp4"
      // Wait, we can strip the -[epoch] part.
      // Example part: "Title [150818]-170422.mp4"
      const basename = path.basename(parts[0]);
      const baseMatch = basename.match(/(.*(?:\[[a-zA-Z0-9_-]+\]|_[0-9]+))-[0-9]+\.[a-zA-Z0-9]+$/);
      let finalName = `live_merged_${id}${ext}`;
      if (baseMatch) {
          finalName = `${baseMatch[1]}${ext}`;
      }
      const finalDest = path.join(downloadsDir, finalName);

      const fileList = parts.map(p => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
      fs.writeFileSync(concatFile, fileList);

      const ffmpegBin = this.getFfmpegBin();
      
      if (os.platform() !== 'win32') {
        try { fs.chmodSync(ffmpegBin, '755'); } catch(e) {}
      }
      
      const args = ['-f', 'concat', '-safe', '0', '-i', concatFile, '-c', 'copy', finalDest, '-y'];

      let proc;
      try {
          proc = spawn(ffmpegBin, args);
      } catch (e) {
          this.sendLog(id, `Erreur Spawn FFmpeg: ${e.message}`);
          return;
      }

      proc.stderr.on('data', (d) => {
          console.log(`[FFMPEG_MERGE] ${d.toString().trim()}`);
      });

      proc.on('error', (err) => {
          this.sendLog(id, `CRASH FFmpeg: ${err.message}`);
      });
      
      proc.on('close', (code) => {
           try { fs.unlinkSync(concatFile); } catch(e){}
           if (code === 0) {
               this.sendLog(id, `Assemblage réussi ! Nettoyage des morceaux...`);
               for (const part of parts) {
                   try { fs.unlinkSync(part); } catch (e) {}
               }
               this.sendToWindow('download-destination', { id, dest: finalDest });
           } else {
               this.sendLog(id, `Erreur lors de l'assemblage (Code ${code}). Les morceaux originaux sont conservés.`);
           }
           this.sendToWindow('download-complete', { id });
      });
  }
  async _executeTikTokPhotoProcess(id, url, options, workDir, downloadsDir) {
      const ytDlpPath = this.getYtDlpPath();
      const unpackedFfmpeg = this.getFfmpegDir();

      const fileNameTemplate = options.relentlessMode ? `%(title).70s [%(id)s]-%(epoch)s.%(ext)s` : `%(title).70s [%(id)s].%(ext)s`;

      const audioArgs = [
          url,
          '--ffmpeg-location', unpackedFfmpeg,
          '--newline',
          '-c',
          '-P', `home:${workDir}`,
          '--no-playlist',
          '--restrict-filenames',
          '-f', 'bestaudio',
          '--recode-video', 'mp4',
          '-o', fileNameTemplate
      ];

      const thumbArgs = [
          url,
          '--ffmpeg-location', unpackedFfmpeg,
          '--newline',
          '-c',
          '-P', `home:${workDir}`,
          '--no-playlist',
          '--restrict-filenames',
          '--write-all-thumbnails',
          '--skip-download',
          '-o', fileNameTemplate
      ];

      if (options.ghostMode) {
          const agent = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
          const ghostArgs = ['--user-agent', agent, '--sleep-requests', '1'];
          audioArgs.push(...ghostArgs);
          thumbArgs.push(...ghostArgs);
      }
      
      if (options.useCookies) {
          if (options.cookieBrowser === 'file' && options.cookieFilePath) {
             audioArgs.push('--cookies', options.cookieFilePath);
             thumbArgs.push('--cookies', options.cookieFilePath);
          } else {
             const browser = options.cookieBrowser || 'chrome';
             audioArgs.push('--cookies-from-browser', browser);
             thumbArgs.push('--cookies-from-browser', browser);
          }
      }

      try {
          this.sendLog(id, `[TikTok] Étape 1/3: Téléchargement du son (MP4)...`);
          await this._runProcessAsync(id, ytDlpPath, audioArgs, 'Téléchargement Audio');
          
          const taskObj = this.tasks.get(id);
          if (!taskObj || taskObj.isCancelled || taskObj.isPaused) return;

          this.sendLog(id, `[TikTok] Étape 2/3: Téléchargement des images...`);
          await this._runProcessAsync(id, ytDlpPath, thumbArgs, 'Téléchargement Images');
          
          if (!taskObj || taskObj.isCancelled || taskObj.isPaused) return;
          
          this.sendLog(id, `[TikTok] Étape 3/3: Assemblage FFmpeg...`);
          
          let finalMp4 = null;
          const files = fs.readdirSync(workDir);
          for(const f of files) {
              if (f.endsWith('.mp4')) {
                  finalMp4 = path.join(workDir, f);
                  break;
              }
          }
          
          if (finalMp4) {
              this._convertTikTokPhotoToVideo(id, finalMp4, downloadsDir);
          } else {
               this.sendLog(id, `[TikTok] Erreur: Audio MP4 introuvable.`);
               this._finishTask(id, 'failed', 'AUDIO_MISSING');
          }

      } catch (err) {
          const task = this.tasks.get(id);
          if (err.message === 'CANCELLED') {
              if (task && task.isPaused) {
                 this.sendLog(id, '[TikTok] Processus arrêté (pause).');
                 return;
              }
               this._finishTask(id, 'cancelled');
              return;
          }
           this.sendLog(id, `[TikTok] Erreur: ${err.message}`);
           this._finishTask(id, 'failed', `SYSTEM_ERROR|${err.message}`);
      }
  }

  _runProcessAsync(id, bin, args, context) {
      return new Promise((resolve, reject) => {
          const proc = spawn(bin, args);
          this.processes.set(id, proc);
          
          proc.stdout.on('data', (data) => {
             const output = data.toString();
             if (output.includes('[download]') && !output.includes('Destination')) {
                 let percent = null;
                 const percentMatch = output.match(/([\d\.]+)%/);
                 if (percentMatch) percent = parseFloat(percentMatch[1]);
                 if (percent !== null) {
                     this.sendToWindow('download-progress', { id, percent, speed: context, eta: '', size: '' });
                 }
             }
          });
          
          proc.stderr.on('data', () => {});
          
          proc.on('close', (code) => {
              this.processes.delete(id);
              const task = this.tasks.get(id);
              if (task && (task.isCancelled || task.isPaused)) {
                  reject(new Error('CANCELLED'));
               } else if (code === 0) {
                  resolve();
              } else {
                  reject(new Error(`Exit Code ${code}`));
              }
          });
          
          proc.on('error', (err) => {
              this.processes.delete(id);
              reject(err);
          });
      });
  }

  _convertTikTokPhotoToVideo(id, audioDest, realDownloadsDir) {
      const dir = path.dirname(audioDest);
      
      this.sendLog(id, `Fusion Vidéo/Audio en cours via FFmpeg (TikTok Photo)...`);
      this.sendToWindow('download-progress', {
           id, percent: 100, speed: 'Assemblage ffmpeg...', eta: 'Patientez', size: ''
      });

      let images = [];
      let finalAudioDest = audioDest;
      
      try {
          const files = fs.readdirSync(dir);
          for (const file of files) {
              const fullPath = path.join(dir, file);
              if (file.endsWith('.jpeg') || file.endsWith('.jpg') || file.endsWith('.webp') || file.endsWith('.png')) {
                  images.push(fullPath);
              } else if (!fullPath.endsWith('.mp4') && (file.endsWith('.mp3') || file.endsWith('.m4a') || file.endsWith('.wav'))) {
                  finalAudioDest = fullPath;
              }
          }
      } catch(e) {
          this.sendLog(id, `Erreur lecture dossier tmp: ${e.message}`);
      }

      if (images.length === 0) {
          this.sendLog(id, `Aucune image trouvée. Transfert du fichier audio uniquement.`);
          const fallbackDest = path.join(realDownloadsDir, path.basename(finalAudioDest));
          try {
              fs.renameSync(finalAudioDest, fallbackDest);
              this.destinations.set(id, fallbackDest);
              this.sendToWindow('download-destination', { id, fallbackDest });
          } catch(e) {}
           this._validateMediaFile(fallbackDest).then(valid => {
             this._finishTask(id, valid ? 'completed' : 'failed', valid ? undefined : 'INVALID_MEDIA_OUTPUT');
           });
          return;
      }

      const ffmpegBin = this.getFfmpegBin();
      const finalDestName = path.basename(finalAudioDest).replace(path.extname(finalAudioDest), '_FINAL.mp4');
      const finalDest = path.join(realDownloadsDir, finalDestName);
      
      let args = [];
      
      images.forEach((img) => {
          args.push('-loop', '1', '-t', '5', '-i', img);
      });
      
      args.push('-i', finalAudioDest);
      
      if (images.length > 1) {
          let filterComplex = '';
          for (let i = 0; i < images.length; i++) {
              filterComplex += `[${i}:v]`;
          }
          filterComplex += `concat=n=${images.length}:v=1:a=0[v]`;
          args.push('-filter_complex', filterComplex);
          args.push('-map', '[v]', '-map', `${images.length}:a`);
      } else {
          args.push('-map', '0:v', '-map', '1:a');
      }
      
      args.push('-c:v', 'libx264', '-c:a', 'copy', '-pix_fmt', 'yuv420p', '-shortest', '-y', finalDest);

      try {
          const proc = spawn(ffmpegBin, args);
          
          proc.stderr.on('data', () => {});

           proc.on('error', (err) => {
               this.sendLog(id, `Erreur FFmpeg (Photo): ${err.message}`);
               this._finishTask(id, 'failed', 'PROCESS_ERROR');
           });
          
           proc.on('close', async (code) => {
               if (!this.tasks.has(id)) return;
               if (code === 0 && fs.existsSync(finalDest)) {
                   this.sendLog(id, `Vidéo TikTok générée avec succès !`);
                   this.destinations.set(id, finalDest);
                   this.sendToWindow('download-destination', { id, dest: finalDest });
              } else {
                  this.sendLog(id, `Erreur FFmpeg (Code ${code}).`);
                  try {
                      const rescueDest = path.join(realDownloadsDir, path.basename(finalAudioDest));
                      fs.renameSync(finalAudioDest, rescueDest);
                      this.destinations.set(id, rescueDest);
                  } catch(e){}
              }
              
              try { fs.rmSync(dir, { recursive: true, force: true }); } catch(e){}
              
               const valid = code === 0 && await this._validateMediaFile(this.destinations.get(id));
               this._finishTask(id, valid ? 'completed' : 'failed', valid ? undefined : 'INVALID_MEDIA_OUTPUT');
           });
      } catch(e) {
           this.sendLog(id, `Crash FFmpeg Spawn: ${e.message}`);
           this._finishTask(id, 'failed', 'PROCESS_ERROR');
      }
  }

  async getStealthCookies(targetUrl) {
      // Kept as a compatibility stub for older callers. Silent cookie capture
      // is intentionally disabled: authentication must be explicitly chosen by
      // the user through a browser profile or a cookies.txt file.
      return null;

      const { BrowserWindow, session } = require('electron');
      
      return new Promise((resolve) => {
          const win = new BrowserWindow({ 
              show: false,
              width: 800,
              height: 600,
              webPreferences: { 
                 nodeIntegration: false, 
                 contextIsolation: true,
                 partition: 'persist:stealth'
              } 
          });
          
          win.webContents.setAudioMuted(true);
          win.loadURL(targetUrl).catch(()=>{});
          
          setTimeout(async () => {
              try {
                  const cookies = await session.fromPartition('persist:stealth').cookies.get({ url: targetUrl });
                  win.close();
                  
                  if (!cookies || cookies.length === 0) {
                      resolve(null);
                      return;
                  }
                  
                  let netscapeCookies = "# Netscape HTTP Cookie File\n";
                  for (const c of cookies) {
                      const domain = c.domain.startsWith('.') ? c.domain : `.${c.domain}`;
                      const flag = domain.startsWith('.') ? "TRUE" : "FALSE";
                      const cookiePath = c.path;
                      const secure = c.secure ? "TRUE" : "FALSE";
                      const expiration = c.expirationDate ? Math.floor(c.expirationDate) : 0;
                      netscapeCookies += `${domain}\t${flag}\t${cookiePath}\t${secure}\t${expiration}\t${c.name}\t${c.value}\n`;
                  }
                  
                  const outPath = path.join(this.tempDir, `stealth_${Date.now()}.txt`);
                  fs.writeFileSync(outPath, netscapeCookies);
                  resolve(outPath);
              } catch (e) {
                  if (!win.isDestroyed()) win.close();
                  resolve(null);
              }
          }, 3500);
      });
  }

  async extractUniversalLiveUrl(targetUrl) {
      // Raw stream extraction is only available after an explicit browser
      // extension action; metadata probing must remain page-URL based.
      return { success: false, error: 'RAW_INTERCEPTION_REQUIRES_CONFIRMATION' };

      const { BrowserWindow, session } = require('electron');
      
      return new Promise((resolve) => {
          const win = new BrowserWindow({ 
              show: false,
              width: 1280,
              height: 720,
              webPreferences: { 
                 nodeIntegration: false, 
                 contextIsolation: true,
                 partition: 'persist:stealth'
              } 
          });
          
          win.webContents.setAudioMuted(true);
          win.webContents.setUserAgent(USER_AGENTS[0]);

          let foundUrl = null;
          const stealthSession = session.fromPartition('persist:stealth');
          
          // Universal filter for any m3u8
          const filter = { urls: ['*://*/*.m3u8*'] };
          
          stealthSession.webRequest.onBeforeRequest(filter, (details, callback) => {
              const url = details.url.toLowerCase();
              // Ignore known ad networks and tracking
              if (url.includes('google') || url.includes('amazon') || url.includes('adsystem') || url.includes('pubmatic') || url.includes('doubleclick')) {
                  return callback({});
              }
              
              if (!foundUrl) {
                  foundUrl = details.url;
              }
              callback({});
          });

          win.loadURL(targetUrl).catch(()=>{});

          let checks = 0;
          const interval = setInterval(async () => {
              checks++;
              if (foundUrl) {
                  clearInterval(interval);
                  let title = 'Live Stream';
                  try {
                      title = await win.webContents.executeJavaScript('document.title');
                      title = title.replace(' | TikTok', '').replace(' - Twitch', '').trim();
                  } catch(e){}
                  
                  stealthSession.webRequest.onBeforeRequest(null);
                  if (!win.isDestroyed()) win.close();
                  resolve({ success: true, rawUrl: foundUrl, title });
              } else if (checks >= 25) { // wait up to 12.5 seconds
                  clearInterval(interval);
                  stealthSession.webRequest.onBeforeRequest(null);
                  if (!win.isDestroyed()) win.close();
                  resolve({ success: false, error: 'OFFLINE' });
              }
          }, 500);
      });
  }

  getVideoMetadata(url, options = {}) {
      return new Promise(async (resolve) => {
          let cleanUrl = url;

          const ytDlpPath = this.getYtDlpPath();
          const args = [
              cleanUrl,
              '--ffmpeg-location', this.getFfmpegDir(),
              '--dump-json',
              '--no-playlist'
          ];
          // Previews must go through the same proxy as downloads.
          const { proxy } = this.getSettings();
          if (proxy) args.push('--proxy', proxy);
          
          if (!cleanUrl.includes('youtube.com') && !cleanUrl.includes('youtu.be')) {
              args.push('--user-agent', USER_AGENTS[0]);
          }
          
          if (options.useCookies) {
              if (options.cookieBrowser === 'file' && options.cookieFilePath) {
                  args.push('--cookies', options.cookieFilePath);
              } else if (options.cookieBrowser && options.cookieBrowser !== 'none') {
                  args.push('--cookies-from-browser', options.cookieBrowser);
              }
          }

          const proc = spawn(ytDlpPath, args);
          let output = '';
          let errOutput = '';
          
          proc.stdout.on('data', d => { output += d.toString(); });
          proc.stderr.on('data', d => { errOutput += d.toString(); });
          
          const timer = setTimeout(() => { try { proc.kill(); } catch{} resolve({success:false, error:'Timeout'}); }, 25000);

          proc.on('close', async (code) => {
              clearTimeout(timer);
              if (code === 0) {
                  try {
                      // Dump JSON output can be multiple lines if there are multiple formats, or contain yt-dlp warning prints before the json.
                      // Best way to parse it is to find the LAST valid json object or just parse it directly. 
                      // actually dump-json prints exactly one json per url
                      const data = JSON.parse(output.trim());
                      resolve({
                          success: true,
                          title: data.title,
                          thumbnail: data.thumbnail,
                          isLive: data.is_live || false,
                          filesize: data.filesize_approx || data.filesize || null,
                          duration: data.duration_string || data.duration || null,
                          extractor: data.extractor || data.extractor_key
                      });
                  } catch(e) {
                      // Attempt to salvage if yt-dlp outputs warnings then JSON
                      try {
                          const lines = output.trim().split('\n');
                          const lastLine = lines[lines.length - 1];
                          const data = JSON.parse(lastLine);
                          resolve({
                              success: true,
                              title: data.title,
                              thumbnail: data.thumbnail,
                              isLive: data.is_live || false,
                              filesize: data.filesize_approx || data.filesize || null,
                              duration: data.duration_string || data.duration || null,
                              extractor: data.extractor || data.extractor_key
                          });
                      } catch (e2) {
                          resolve({ success: false, error: 'JSON Parse Error' });
                      }
                  }
               } else {
                   if (errOutput.includes('not currently live') || errOutput.includes('offline') || errOutput.includes('not found')) {
                      resolve({ success: false, error: 'OFFLINE: ' + errOutput.trim() });
                  } else {
                      // Dump everything to UI for debugging
                      resolve({ success: false, error: 'DEBUG LOG: ' + errOutput.trim() });
                  }
              }
          });

          proc.on('error', (err) => {
              clearTimeout(timer);
              resolve({ success: false, error: err.message });
          });
      });
  }

  ffmpegCutVideo(options) {
      return new Promise((resolve) => {
          const { input, start, end, mode } = options;
          if (typeof input !== 'string' || !input || !fs.existsSync(input) || !fs.statSync(input).isFile()) {
              return resolve({ success: false, error: 'CUT_SOURCE_MISSING' });
          }
          // "HH:MM:SS(.ms)", "MM:SS" or seconds; anything else is refused.
          const TIME_RE = /^(\d{1,2}:)?\d{1,2}:\d{2}(\.\d{1,3})?$|^\d+(\.\d{1,3})?$/;
          if ((start && !TIME_RE.test(String(start))) || (end && !TIME_RE.test(String(end)))) {
              return resolve({ success: false, error: 'CUT_TIME_FORMAT' });
          }
          // The output sits next to the source; "fast" keeps the container, re-encoding makes an MP4.
          const ext = path.extname(input);
          const outputExt = mode === 'fast' ? (ext || '.mp4') : '.mp4';
          const outputPath = path.join(path.dirname(input), `${path.basename(input, ext)}_cut_${Date.now()}${outputExt}`);

          const ffmpegBin = this.getFfmpegBin();
          if (os.platform() !== 'win32') {
              try { fs.chmodSync(ffmpegBin, '755'); } catch(e) {}
          }

          let args = ['-y'];

          if (start) args.push('-ss', start.toString());
          if (end) args.push('-to', end.toString());

          args.push('-i', input);

          if (mode === 'fast') {
              args.push('-c', 'copy');
          } else {
              args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'aac');
          }

          args.push(outputPath);

          const proc = spawn(ffmpegBin, args);
          
          let errLog = '';
          proc.stderr.on('data', (d) => { errLog += d.toString(); });

          proc.on('close', (code) => {
              if (code === 0 && fs.existsSync(outputPath)) {
                  resolve({ success: true, dest: outputPath });
              } else {
                  console.error("FFmpeg cut error:", errLog);
                  resolve({ success: false, error: 'CUT_FAILED' });
              }
          });

          proc.on('error', (err) => {
              resolve({ success: false, error: err.message });
          });
      });
  }

  remove(id) {
    const removeMsg = this.language === 'fr' 
      ? 'Suppression définitive du téléchargement et des fichiers...' 
      : 'Permanently deleting download and files...';
    this.sendLog(id, removeMsg);

    // Forget the record first so the cancellation events below are not persisted.
    const record = this.taskStore ? this.taskStore.get(id) : null;
    if (this.taskStore) this.taskStore.remove(id);

    const task = this.tasks.get(id);
    if (task) {
      task.deleteRequested = true;
      this.cancel(id);
      return;
    }

    // Completed/history tasks have no process. Deleting them cannot affect queue state.
    // After a restart the destination is only known from the stored record.
    if (record?.destination && !this.destinations.has(id)) this.destinations.set(id, record.destination);
    this._deleteTaskFiles(id, null);
  }
}

module.exports = YtDlpManager;
