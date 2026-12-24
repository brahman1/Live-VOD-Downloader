const { ytDlpProcess } = require('./js-runtime');
const { privateArgs, splitSecrets } = require('./private-config');
const { markFromInternet } = require('./web-mark');
const { trackRun, oldestRunStart } = require('./yt-dlp-runs');
const ytDlpMac = require('./ytdlp-mac');
const ytDlpUpdate = require('./ytdlp-update');
const { ownGroup, signalTree, insistOnStop } = require('./process-tree');

/** Printed by yt-dlp just before it downloads, on the free plan: tells a live from a video. */
const LIVE_MARK = 'AVAL_LIVE=';
// Before a live's download starts, yt-dlp prints the name of the file it will write: the
// recording follows that file and no other of the folder (see live-part.js).
const FILE_MARK = 'AVAL_FILE=';
// And which live it is: a channel's next live has another identifier (see manager-live.js).
const LIVE_ID_MARK = 'AVAL_LIVE_ID=';
const { app } = require('electron');
const { spawn, execFile, spawnSync } = require('child_process');
const { winTool } = require('./system-tools');
const { inside } = require('./approved-paths');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { liveArguments, streamPreference } = require('./platform-adapters');
const { ownLivePart, ownFilesState } = require('./live-part');
const { sameDownload } = require('./same-download');
const { BOT_CHECK, classifyYtDlpError } = require('./ytdlp-errors');
const { movedPath } = require('./ytdlp-output');
const { DownloadQueue } = require('./download-queue');
const { DEFAULT_SETTINGS, networkArguments } = require('./settings');
const { globalOptionsFromSettings } = require('./aria2-engine');
const { torrentInfo, isDownloadLink } = require('./url-router');
const { limitsFor, livesCounted } = require('./plan');
const { matchRule, applyRule } = require('./site-rules');
const { categoryFor, folderNameFor } = require('./categories');
const binaries = require('./binaries');
const { USER_AGENTS } = require('./user-agents');
const Aria2Tasks = require('./manager-aria2');
const TikTokPhotoTasks = require('./manager-tiktok-photo');
const MediaTools = require('./manager-media');
const TwitchTasks = require('./manager-twitch');
const LiveTasks = require('./manager-live');
const twitchReady = require('./twitch-ready');
const { redact } = require('./log-redaction');
const { useCookieFile } = require('./cookie-vault');
const { NAMES_VERSION, outputTemplate, hiddenNameGuard } = require('./output-names');

/** The extension a finished live gets: FLV, which few players open, becomes MP4. */
const playableExt = (ext) => (!ext || /^\.flv$/i.test(ext) ? '.mp4' : ext);

/**
 * Copying a recorded live into its final file, without re-encoding. Where a stream changes
 * source (Twitch, at the end of the opening advert), a frame or two keep the display time of
 * the new source, hours away from their place: copied as they are, they make the file claim
 * that length. A frame shown more than ten seconds after its turn is put back at its turn.
 */
const LIVE_COPY = ['-c', 'copy', '-bsf:v', 'setts=pts=if(gt(PTS-DTS\\,10/TB)\\,DTS\\,PTS)'];

// A task id names temporary files and folders: letters, digits, - and _ only.
const TASK_ID = /^[\w-]{1,64}$/;
// The browsers yt-dlp can read cookies from ('file': a cookies.txt, 'none': no cookies).
const COOKIE_BROWSERS = ['none', 'file', 'brave', 'chrome', 'chromium', 'edge', 'firefox', 'opera', 'safari', 'vivaldi', 'whale'];

/** The error of a live recording, from yt-dlp's "ERROR:" lines; '' for a passing one. */
function liveErrorCode(text, options) {
  const { code } = classifyYtDlpError(text);
  if (/ffprobe or ffmpeg not found/i.test(text)) return 'FFMPEG_MISSING';
  if (/No space left on device|Errno 28/i.test(text)) return 'DISK_FULL';
  if (/subscriber-only|account that has access to this subscriber/i.test(text)) return 'SUB_ONLY';
  if (code === 'BOT_CHECK') return code;
  if (code === 'OFFLINE') return code;
  if (code === 'RATE_LIMITED') return 'IP_BLOCKED';
  if (code === 'NEEDS_LOGIN' || code === 'SESSION_EXPIRED') return 'NEEDS_COOKIES';
  if (/HTTP Error 403|Forbidden|access denied/i.test(text)) return options.useCookies ? 'PLATFORM_BLOCKED' : 'NEEDS_COOKIES';
  return '';
}

class YtDlpManager {
  constructor({ getWindow = () => null, getLicenseStatus = () => 'FREE', taskStore = null, getSettings = () => DEFAULT_SETTINGS, aria2 = null, paths = null, fetchFn = undefined } = {}) {
    // How yt-dlp's own update is fetched (through the proxy when one is set, see main.js).
    this.fetchFn = fetchFn;
    // The folders and files the user chose (approved-paths.js). Without it (tests) nothing is refused.
    this.paths = paths;
    // A getter, so a window re-created later (macOS "activate") still receives events.
    this.getWindow = getWindow;
    this.getLicenseStatus = getLicenseStatus;
    this.taskStore = taskStore;
    this.getSettings = getSettings;
    this.aria2 = aria2;
    this.gidToTask = new Map();
    this.shuttingDown = false;
    // Outside the scheduled hours the queue is held: nothing new starts (but see startsWhileHeld).
    this.held = false;
    this.completedSinceIdle = 0;
    /** Hooks set by the main process (notifications, after-done action). */
    this.onFinished = null;
    this.onIdle = null;
    /** Called with (task, status, error) when a live leaves the list (see live-recorder.js). */
    this.onLiveEnded = null;
    if (aria2) {
      aria2.on('status', (status) => this._onAria2Status(status));
      aria2.on('exit', (code) => this._onAria2Exit(code));
    }
    this.processes = new Map();
    this.destinations = new Map();
    this.tasks = new Map();
    const settings = getSettings();
    this.queue = new DownloadQueue(this._maxConcurrent(settings));
    this.language = settings.language || 'en';
    // A folder of its own, made when first needed: a fixed name in the shared temp folder
    // could be made beforehand by another account (Mac, Linux) and read or replaced there.
    this.tempDir = null;
    this.ensureBinariesReady();
  }

  ensureBinariesReady() {
    this.binDir = binaries.ensureBinariesReady();
    return this.binDir;
  }

  getYtDlpPath() {
    return binaries.ytDlpPath();
  }

  /**
   * What tells Aval's own yt-dlp and FFmpeg from anyone else's in the list of processes: the
   * programs it runs now, and the folders it keeps them in (yt-dlp updates itself: the one a
   * forced close left running may be another file of these folders).
   */
  getOwnToolPaths() {
    const paths = [this.getYtDlpPath(), this.getFfmpegBin()];
    try { paths.push(binaries.userBinDir(), binaries.bundledBinDir()); } catch (_) { /* outside the app */ }
    return paths;
  }

  getFfmpegDir() {
    return binaries.ffmpegDir();
  }

  getFfmpegBin() {
    return binaries.ffmpegBin();
  }

  getFfprobeBin() {
    return binaries.ffprobeBin();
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
    if (task.stopFollowUp) { task.stopFollowUp(); task.stopFollowUp = null; }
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
      // The other files of a metalink stop with it.
      for (const other of task.metalinkGids || []) {
        if (other === gid) continue;
        this.gidToTask.delete(other);
        this.aria2.remove(other).catch(() => {});
      }
      if (task.deleteRequested) removal.finally(() => this._deleteTaskFiles(id, task));
    } else if (task.deleteRequested) {
      this._deleteTaskFiles(id, task);
    }
    this.tasks.delete(id);
    this.queue.remove(id);
    if (task.options?.isLive && !task.apart && this.onLiveEnded) this.onLiveEnded(task, status, error);
    if (status === 'completed') {
      if (task.options?.isLive && this.taskStore) this.taskStore.update(id, { liveParts: undefined });
      // The system's "downloaded from the internet" mark, so Windows and macOS warn before
      // a downloaded program or shortcut runs (see web-mark.js).
      const destination = this.destinations.get(id);
      const referrer = task.options && task.options.rawHeaders && task.options.rawHeaders.referer;
      let downloads = '';
      try { downloads = app.getPath('downloads'); } catch (_) { /* no Electron app (tests) */ }
      const roots = [task.options && task.options.outputFolder, task.options && task.options.baseFolder, downloads];
      if (destination) markFromInternet(destination, { url: task.url, referrer }, { roots }).catch(() => {});
      this.sendToWindow('download-complete', { id });
    }
    if (status === 'cancelled') this.sendToWindow('download-error', { id, error: 'CANCELED' });
    if (status === 'failed') this.sendToWindow('download-error', { id, error: error || 'PROCESS_ERROR' });
    if (this.onFinished) {
      try { this.onFinished(id, status, error); } catch (_) { /* never break the queue */ }
    }
    // The saved list knows where the file is: an app that records for weeks need not keep it here too.
    if (task.options?.isLive && this.taskStore) this.destinations.delete(id);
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
    task.liveWorkDir = workDir;
    task.liveLastSize = 0;
    task.liveLastSampleAt = task.liveStartedAt;
    task.liveActivityAt = task.liveStartedAt;
    task.liveFilesState = '';

    const sample = () => {
      const currentTask = this.tasks.get(id);
      if (!currentTask || currentTask.finished || currentTask.isCancelled) return;
      this._watchLiveFlow(id, currentTask, workDir);
      // This recording's own file, never the newest of the folder: other downloads write there too.
      const file = ownLivePart(workDir, currentTask.announced, currentTask.liveStartedAt);
      if (!file || file.stat.size <= currentTask.liveLastSize) return;

      const now = Date.now();
      const sizeDelta = file.stat.size - currentTask.liveLastSize;
      const seconds = Math.max((now - currentTask.liveLastSampleAt) / 1000, 0.1);
      currentTask.liveLastSize = file.stat.size;
      currentTask.liveLastSampleAt = now;
      if (currentTask.livePartPath !== file.fullPath) {
        currentTask.livePartPath = file.fullPath;
        this._saveLiveParts(currentTask);
      }
      this._markStreamStarted(id);
      const elapsedSeconds = Math.floor((now - currentTask.liveStartedAt) / 1000);
      const two = (value) => String(value).padStart(2, '0');
      const elapsed = `${two(Math.floor(elapsedSeconds / 3600))}:${two(Math.floor(elapsedSeconds / 60) % 60)}:${two(elapsedSeconds % 60)}`;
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
    this._rememberLivePart(task);
    const sources = this._liveParts(task);
    // Picture and sound received apart and merged by yt-dlp: that file has neither part's name.
    const merged = this.destinations.get(id);
    if (sources.length && merged && fs.existsSync(merged) && !sources.includes(merged) && await this._validateMediaFile(merged)) sources.push(merged);
    if (!sources.length || (sources.length === 1 && !/\.part$/i.test(sources[0]))) {
      // macOS: stopped with SIGINT, yt-dlp and FFmpeg close the MP4 themselves and move it to
      // its final name (Windows ends them at once and leaves a .part to remux, below).
      const written = await this._finishedLiveFile(task, id);
      if (written) {
        await this._settleLiveFrames(id, written);
        await this._stoppedLiveDone(id, task, written, 'Live finalisé');
        return;
      }
      this.sendLog(id, 'Finalisation impossible : aucun fragment de live exploitable.');
      this._finishTask(id, 'failed', 'LIVE_EMPTY');
      return;
    }
    // Only the last part can still be written to; earlier ones ended with their attempt.
    const source = sources[sources.length - 1];

    const stable = await this._waitForStableFile(source);
    if (!stable) {
      this.sendLog(id, 'Le fichier live continue d’être écrit ; finalisation annulée pour éviter un MP4 corrompu.');
      this._finishTask(id, 'failed', 'LIVE_STILL_RECORDING');
      return;
    }

    const sourceWithoutPart = sources[0].replace(/\.part$/i, '');
    const parsedDestination = path.parse(sourceWithoutPart);
    const destination = path.join(
      parsedDestination.dir,
      `${parsedDestination.name}${task.options?.relentlessMode && !task.userStopped ? '_full' : '_stopped'}-${Date.now()}${playableExt(parsedDestination.ext)}`
    );
    if (sources.length > 1) {
      this.sendToWindow('download-progress', { id, percent: 100, speed: 'Finalisation...', eta: 'Assemblage', size: '' });
      const joined = await this._joinLiveParts(id, sources, destination);
      if (!joined) {
        this._finishTask(id, 'failed', 'LIVE_FINALIZE_FAILED');
        return;
      }
      await this._stoppedLiveDone(id, task, destination, `Live finalisé (${sources.length} morceaux assemblés)`);
      return;
    }

    const ffmpegBin = this.getFfmpegBin();
    this.sendLog(id, 'Arrêt du live : remuxage du fichier partiel vers MP4...');
    this.sendToWindow('download-progress', { id, percent: 100, speed: 'Finalisation...', eta: 'Validation MP4', size: this._formatFileSize(fs.statSync(source).size) });

    let proc;
    try {
      // A live .part is often MPEG-TS data despite its extension. FFmpeg detects
      // the container from content and writes a separate MP4; the source is kept
      // until validation succeeds.
      proc = spawn(ffmpegBin, ['-y', '-i', source, ...LIVE_COPY, destination]);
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
      await this._stoppedLiveDone(id, task, destination, 'Live finalisé');
    });
  }

  /** The end of a stopped live: its file is announced, as sound alone when that was asked. */
  async _stoppedLiveDone(id, task, file, message) {
    const dest = task.options && task.options.format === 'audio' ? await this._liveToAudio(id, file) : file;
    this.destinations.set(id, dest);
    this.sendToWindow('download-destination', { id, dest });
    // The size shown is the kept file's: the last one read was the recording's, before the MP3 or the remux.
    try {
      this.sendToWindow('download-progress', { id, percent: 100, speed: '', eta: '', size: this._formatFileSize(fs.statSync(dest).size) });
    } catch (_) { /* the file's size stays as last read */ }
    this.sendLog(id, `${message} : ${dest}`);
    this._finishTask(id, 'completed');
  }

  /**
   * A live recorded as "audio only" and stopped by hand keeps its sound alone, as an MP3: what
   * yt-dlp does by itself when the live ends on its own. The video file is removed only once
   * the MP3 is valid; if the conversion fails the video stays, so nothing recorded is lost.
   */
  async _liveToAudio(id, source) {
    const parsed = path.parse(source);
    // Already the sound alone (yt-dlp finished its own conversion): nothing to do.
    if (/^\.(mp3|m4a|aac|opus|ogg|flac|wav)$/i.test(parsed.ext)) return source;
    const destination = path.join(parsed.dir, `${parsed.name}.mp3`);
    this.sendToWindow('download-progress', { id, percent: 100, speed: 'Finalisation...', eta: 'MP3', size: '' });
    if (!await this._runFfmpeg(id, ['-y', '-i', source, '-vn', '-c:a', 'libmp3lame', '-q:a', '5', destination]) || !await this._validateMediaFile(destination)) {
      try { fs.unlinkSync(destination); } catch (_) { /* never written */ }
      this.sendLog(id, 'La conversion en MP3 a échoué ; la vidéo du live est gardée.');
      return source;
    }
    try { fs.unlinkSync(source); } catch (_) { /* still in use: both files stay */ }
    return destination;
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
    // Only yt-dlp's own line, at the start of a line: text sent by a site (an error message it
    // echoes) must not be able to name a file, since the destination is what "delete" removes.
    const named = /^\[download\] Destination: (.+)$/m.exec(output);
    if (named) {
      const dest = named[1].trim();
      if (dest && this._insideOutputFolder(id, dest)) {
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
    // "of  614.43KiB", or "of ~   1.21GiB" (estimate) for fragmented streams.
    const sizeOfMatch = output.match(/of\s+~?\s*([^\s]+)/);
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
    // Only files this download wrote: one left untouched since before it was added (a file
    // of the same name yt-dlp found "already downloaded", say) belongs to the user.
    const record = this.taskStore && this.taskStore.get(id);
    const since = record && Number(record.createdAt);
    const ours = (file) => {
      if (!since) return true;
      try { return fs.statSync(file).mtimeMs >= since - 2000; } catch (_) { return false; }
    };
    for (const file of new Set(candidates)) {
      try { if (fs.existsSync(file) && fs.statSync(file).isFile() && ours(file)) fs.unlinkSync(file); } catch (error) {
        this.sendLog(id, `Suppression impossible : ${error.message}`);
      }
    }
    this.destinations.delete(id);
  }

  /** True when a path yt-dlp reports is in the folder this download writes to. */
  _insideOutputFolder(id, file) {
    const task = this.tasks.get(id);
    const folders = [task && task.options && task.options.outputFolder, task && task.options && task.options.baseFolder].filter(Boolean);
    if (!folders.length) return true;
    return folders.some((folder) => inside(file, folder));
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
    const win = this.getWindow();
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }

  sendLog(id, message) {
    const text = redact(message).trim();
    this.sendToWindow('log', { id, message: text });
    console.log(`[${id || 'SYSTEM'}] ${text}`);
  }

  checkForUpdates() {
    const msg = this.language === 'fr' 
      ? 'Système: Vérification des mises à jour de yt-dlp...' 
      : 'System: Checking for yt-dlp updates...';
    this.sendLog(null, msg);

    // macOS: yt-dlp's folder build cannot update itself; Aval does it (ytdlp-mac.js).
    if (os.platform() === 'darwin' && binaries.macFolderBuild()) {
      this._updateMacYtDlp().then((result) => {
        this.sendLog(null, `Update check terminé (${result.error ? 'erreur' : result.version})`);
      });
      return;
    }

    // Windows, Linux: Aval installs the new version itself, once its hash is found in a list
    // signed by yt-dlp ("yt-dlp -U" takes the hash from where it takes the file).
    const file = path.join(binaries.userBinDir(), binaries.ytDlpBinName());
    if (!fs.existsSync(file) || this.getYtDlpPath() !== file) {
      this.sendLog(null, 'Update check terminé (yt-dlp fourni avec Aval)');
      return;
    }
    ytDlpUpdate.update({
      file,
      name: binaries.ytDlpBinName(),
      fetchFn: this.fetchFn,
      isIdle: () => oldestRunStart() === null,
      log: (line) => this.sendLog(null, line),
    }).then((result) => {
      this.sendLog(null, `Update check terminé (${result.error ? 'erreur' : result.version})`);
    });
  }

  /** macOS: downloads a newer yt-dlp folder build, checked against yt-dlp's SHA-256 list. */
  _updateMacYtDlp() {
    return ytDlpMac.update({
      bundledBinDir: binaries.bundledBinDir(),
      userBinDir: binaries.userBinDir(),
      fetchFn: this.fetchFn,
      isIdle: () => oldestRunStart() === null,
      log: (line) => this.sendLog(null, line),
    });
  }

  /**
   * Reads (and removes) the live marker yt-dlp prints before downloading. A live sent as a video
   * on the free plan stops there: it starts again as a live, or is refused if one already records.
   */
  _readLiveMark(id, text) {
    if (!text.includes(LIVE_MARK)) return text;
    const task = this.tasks.get(id);
    if (task && !task.liveFound && text.includes(`${LIVE_MARK}True`)) {
      task.liveFound = this._planRefusal(id, { ...task.options, isLive: true }, { activeOnly: true }) || true;
      const proc = this.processes.get(id);
      if (proc) {
        if (os.platform() === 'win32') execFile(winTool('taskkill.exe'), ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
        else signalTree(proc, 'SIGINT');
      }
    }
    return text.split(/\r?\n/).filter(line => !line.startsWith(LIVE_MARK)).join('\n');
  }

  /** Reads (and removes) the file name yt-dlp announces for a live (FILE_MARK). */
  _readFileMark(id, text) {
    if (!text.includes(FILE_MARK)) return text;
    const task = this.tasks.get(id);
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      if (!task) continue;
      if (line.startsWith(LIVE_ID_MARK)) this._noteLiveId(id, task, line.slice(LIVE_ID_MARK.length).trim());
      if (!line.startsWith(FILE_MARK)) continue;
      // The name alone: it is looked for in the download's own folder, whatever the line says.
      const name = path.win32.basename(line.slice(FILE_MARK.length).trim());
      if (name) task.announced = [...new Set([...(task.announced || []), name])];
    }
    return lines.filter(line => !line.startsWith(FILE_MARK) && !line.startsWith(LIVE_ID_MARK)).join('\n');
  }

  /** Outside the scheduled hours, only the lives of watched channels may start, if the user allowed it. */
  startsWhileHeld(options) {
    return Boolean(options && options.isLive && options.automatic && this.getSettings().liveOutsideSchedule);
  }

  _processQueue() {
    let id;
    const mayStart = (one) => !this.held || this.startsWhileHeld(this.tasks.get(one)?.options);
    while ((id = this.queue.startNext(mayStart)) !== null) {
      const task = this.tasks.get(id);
      if (!task || task.state !== 'queued') {
        this.queue.release(id);
        continue;
      }
      // Checked again when the task really starts: a paused, restored or waiting task may come
      // from a time the plan allowed more (the trial, a licence since removed).
      const refusal = this._planRefusal(id, task.options, { activeOnly: true });
      if (refusal) {
        this.sendLog(id, this.language === 'fr' ? 'Non lancé : réservé à Aval Pro.' : 'Not started: part of Aval Pro.');
        this._finishTask(id, 'failed', refusal);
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

  /** Puts a task in the queue. A live goes before the files and videos: what it broadcasts now is lost by waiting. */
  _enqueue(id) {
    const live = this.tasks.get(id)?.options?.isLive;
    this.queue.enqueue(id, live ? (other) => !this.tasks.get(other)?.options?.isLive : undefined);
  }

  /** What the current plan allows (see plan.js). */
  planLimits() {
    return limitsFor(this.getLicenseStatus());
  }

  _maxConcurrent(settings = this.getSettings()) {
    return Math.min(settings.maxConcurrent, this.planLimits().maxConcurrent);
  }

  /** The plan changed (key activated, trial over): the queue follows. */
  applyPlan() {
    this.queue.setMaxConcurrent(this._maxConcurrent());
    this._processQueue();
  }

  /**
   * The plan's refusal for a download, or null. Checked here so no screen can go around it.
   * `activeOnly`: only lives being recorded count, not paused or waiting ones (when a task starts).
   */
  _planRefusal(id, options, { activeOnly = false } = {}) {
    const limits = this.planLimits();
    if (!limits.proFeatures && twitchReady.isTwitchReady(options)) return 'PLAN_PRO_ONLY';
    if (livesCounted(limits) && options.isLive) {
      // A watched channel is not held back by a live left on pause: only by those being recorded or waiting.
      const counts = (task) => (activeOnly ? task.state === 'running' || task.state === 'retrying' : !(options.watched && task.isPaused));
      const lives = [...this.tasks].filter(([other, task]) => other !== id && task.options?.isLive && counts(task)).length;
      if (lives >= limits.maxLives) return 'PLAN_LIVE_LIMIT';
    }
    return null;
  }

  /**
   * What the window asks for is checked before use: it only shows the interface, and must
   * not be able to name any folder or file of the disk. Returns an error code, or null.
   */
  _refusedOptions(id, options) {
    if (typeof id !== 'string' || !TASK_ID.test(id)) return 'INVALID_URL';
    if (options.cookieBrowser && !COOKIE_BROWSERS.includes(options.cookieBrowser)) return 'OPTION_NOT_ALLOWED';
    // A second address for the same file: a web address, like the first.
    if (options.fallbackUrl !== undefined && !(typeof options.fallbackUrl === 'string' && /^https?:\/\//i.test(options.fallbackUrl) && isDownloadLink(options.fallbackUrl))) return 'INVALID_URL';
    if (!this.paths) return null;
    for (const key of ['outputFolder', 'baseFolder']) {
      if (options[key] !== undefined && options[key] !== '' && !this.paths.folderAllowed(options[key])) return 'FOLDER_NOT_ALLOWED';
    }
    for (const key of ['cookieFilePath', 'torrentFile', 'reencodeSource']) {
      if (options[key] !== undefined && options[key] !== '' && !this.paths.fileAllowed(options[key])) return 'FILE_NOT_ALLOWED';
    }
    return null;
  }

  download(id, url, options) {
    // The link ends up on a command line: refuse what is not a link before anything else.
    options = options && typeof options === 'object' ? options : {};
    const rawStream = options.interceptMode === 'raw' && options.rawUrl !== undefined;
    if (typeof id !== 'string' || !isDownloadLink(url, { fromFile: typeof options.torrentFile === 'string' }) || (rawStream && !isDownloadLink(options.rawUrl))) {
      this.sendToWindow('download-error', { id, error: 'INVALID_URL' });
      return false;
    }
    const unsafe = this._refusedOptions(id, options);
    if (unsafe) {
      this.sendToWindow('download-error', { id: typeof id === 'string' ? id.slice(0, 64) : '', error: unsafe });
      return false;
    }
    const refusal = this.tasks.has(id) ? null : this._planRefusal(id, options);
    if (refusal) {
      this.sendToWindow('download-error', { id, error: refusal });
      return false;
    }
    if (options.language) this.language = options.language;
    // The same link with the same choices, still in the list: two engines would write one file.
    if (!this.tasks.has(id)) {
      let downloads = '';
      try { downloads = app.getPath('downloads'); } catch (_) { /* no Electron app (tests) */ }
      const twin = [...this.tasks].find(([other, task]) => other !== id && !task.finished && !(options.isLive && (task.isPaused || task.state === 'finalizing')) && sameDownload({ url, options }, task, downloads));
      if (twin) {
        this.sendLog(id, this.language === 'fr' ? 'Non lancé : ce lien est déjà dans la liste avec les mêmes réglages.' : 'Not started: this link is already in the list with the same settings.');
        this.sendToWindow('download-error', { id, error: 'ALREADY_IN_LIST' });
        return false;
      }
    }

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
        // The rule's folder comes from the settings, which the window can write too.
        const unsafeRule = this._refusedOptions(id, options);
        if (unsafeRule) {
          this.sendToWindow('download-error', { id, error: unsafeRule });
          return false;
        }
      }
    }
    const category = categoryFor({ engine: options.engine, format: options.format, fileName: options.fileName, url });
    const baseFolder = options.baseFolder || options.outputFolder || app.getPath('downloads');
    options = {
      ...options,
      // The default profile set in Settings (Twitch-ready is Pro) only applies when the plan allows it.
      outputProfile: options.outputProfile || (this.planLimits().proFeatures ? settings.outputProfile : 'best'),
      namesVersion: NAMES_VERSION,
      category,
      baseFolder,
      outputFolder: settings.organizeByCategory
        ? path.join(baseFolder, folderNameFor(category, settings.language))
        : baseFolder,
    };
    this.sendToWindow('download-meta', { id, category, outputFolder: options.outputFolder, outputProfile: options.outputProfile });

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

    this._enqueue(id);
    this.sendLog(id, this.language === 'fr' ? 'Mis en file d\'attente...' : 'Queued...');
    this.sendToWindow('download-progress', { id, percent: 0, speed: this.language === 'fr' ? 'En attente' : 'Queued', eta: '', size: '' });
    this._processQueue();
    return true;
  }

  _executeYtDlp(id, url, options) {
    const downloadsDir = options.outputFolder || app.getPath('downloads');
    
    const currentTask = this.tasks.get(id);
    let workDir = downloadsDir;
    // Recording again (after a cut or a pause) writes another file: the ones before it are kept.
    if (options.isLive && currentTask) {
      this._rememberLivePart(currentTask);
      currentTask.livePartPath = null;
    }

    const twitchMode = twitchReady.isTwitchReady(options) && !currentTask?.isTikTokPhoto;
    if (twitchMode && currentTask) {
      // Re-encoding a file from the history, or a preparation stopped by a pause: nothing to download.
      const ready = options.reencodeSource || (currentTask.twitchSource && fs.existsSync(currentTask.twitchSource) && currentTask.twitchSource);
      if (ready) {
        this._prepareForTwitch(currentTask, ready);
        return;
      }
      currentTask.twitchNoFormat = false;
      currentTask.twitch403 = false;
    }
    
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
      // --print implies --quiet: without this, yt-dlp prints no progress and the task stays at 0%.
      '--progress',
      // Multithreading natif (IDM-like)
      ...(targetUrl.includes('youtube') || targetUrl.includes('youtu.be') || options.isLive ? [] : ['--concurrent-fragments', '16']),
      '-o', twitchMode ? twitchReady.OUTPUT_TEMPLATE : outputTemplate(options),
      ...hiddenNameGuard(),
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
    // Kept off the command line (other accounts can read it): see private-config.js.
    const hiddenArgs = [];
    if (useBrowserSession && options.customCookies) {
      hiddenArgs.push('--add-header', `Cookie: ${options.customCookies}`);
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

    // YouTube: no forced player client. yt-dlp picks the ones that still serve formats;
    // forcing "android" now leaves only images ("Requested format is not available").

    if (options.useCookies) {
      if (options.cookieBrowser === 'file' && options.cookieFilePath) {
         args.push('--cookies', useCookieFile(options.cookieFilePath));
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
       args.push(...streamPreference(targetUrl));
       args.push(...networkArguments(this.getSettings()));

    // The free plan stops at 1080p; 0 means the plan sets no limit.
    const planHeight = this.planLimits().maxHeight;
    const capped = (height) => (planHeight ? Math.min(height, planHeight) : height);
    // Last choice when nothing matches: any format, but never above the plan (an unknown height passes).
    const anyFile = planHeight ? `/best[height<=?${planHeight}]` : '/best';
    // After that: a site that serves picture and sound apart without saying their size (Coub).
    // The sized choices pass over them and "best" wants both in one file: the download failed
    // with "Requested format is not available".
    const pictureAlone = planHeight ? `/bestvideo[height<=?${planHeight}]` : '/bestvideo';
    const lastResort = `${anyFile}${pictureAlone}+bestaudio`;

    // The free plan records one live at a time. A live sent as a video (Type set to "Video", a
    // stream link from the extension) is told apart by yt-dlp just before it downloads.
    if (livesCounted(this.planLimits()) && !options.isLive) args.push('--print', `before_dl:${LIVE_MARK}%(is_live)s`);
    if (options.isLive) args.push('--print', `before_dl:${LIVE_ID_MARK}%(id)s`, '--print', `before_dl:${FILE_MARK}%(filename)s`);

    if (twitchMode) {
      // A missing fragment must stop the download, not leave a hole in the video.
      args.push('--abort-on-unavailable-fragments', '--print', twitchReady.INFO_TEMPLATE);
    }
    if (twitchMode && !useRawStream) {
      args.push(...twitchReady.formatArguments({ maxHeight: this._twitchMaxHeight(), reencode: options.reencode === true }));
    } else if (useRawStream && planHeight) {
      // A stream link from the extension: yt-dlp would take its best variant, whatever its size.
      args.push('-f', `bv*[height<=?${planHeight}]+ba/b[height<=?${planHeight}]`);
    } else if (!useRawStream) {
      if (options.format === 'audio') {
        args.push('-x', '--audio-format', 'mp3');
      } else if (options.format === 'eco') {
        args.push('-f', `bestvideo[height<=480]+bestaudio/best[height<=480]${lastResort}`);
      } else if (options.format === 'master') {
        args.push('-f', planHeight ? `bestvideo[height<=${planHeight}]+bestaudio/best[height<=${planHeight}]${lastResort}` : 'bestvideo+bestaudio/best');
      } else if (options.format === 'video_all' || options.format === 'video_only') {
        // 'max' is the original picture: no limit but the plan's.
        const res = options.resolution === 'max' ? planHeight : capped(parseInt(options.resolution, 10) || 1080);
        const fit = res ? `[height<=${res}]` : '';

        args.push('--merge-output-format', 'mp4', '--remux-video', 'mp4');
        
        // best${fit} before plain best: a site that only serves video and sound together (a plain
        // HLS playlist...) has no "bestvideo", and the chosen resolution must still apply there.
        if (options.format === 'video_only') {
           args.push('-f', `bestvideo[ext=mp4]${fit}/bestvideo${fit}/best${fit}${anyFile}${pictureAlone}`);
        } else {
           args.push('-f', `bestvideo[ext=mp4]${fit}+bestaudio[ext=m4a]/bestvideo${fit}+bestaudio/best${fit}${lastResort}`);
        }
      } else {
        // default optimized
        const maxRes = capped(1080);
        args.push('-f', `bestvideo[height<=${maxRes}]+bestaudio/best[height<=${maxRes}]${lastResort}`);
      }
    }

    const ytDlpPath = this.getYtDlpPath();
    const unpackedFfmpeg = this.getFfmpegBin();
    
    if (os.platform() !== 'win32') {
      try { fs.chmodSync(unpackedFfmpeg, '755'); } catch(e) {}
    }

    // The proxy (it may hold a password) joins the cookies in the private file: neither shows
    // in the list of processes nor in the log.
    const { open, secret } = splitSecrets(args);
    this.sendLog(id, `Process: ${ytDlpPath} ${this._redactArgs(open).join(' ')}${hiddenArgs.length ? ' [+ cookies]' : ''}${secret.length ? ' [+ proxy]' : ''}`);

    let hidden = { args: [], dispose: () => {} };
    try {
      hidden = privateArgs([...hiddenArgs, ...secret]);
      // Its own process group on macOS/Linux: stopping it also stops the ffmpeg it runs.
      const proc = trackRun(spawn(ytDlpPath, ...ytDlpProcess(ytDlpPath, [...hidden.args, ...open], ownGroup())));
      proc.on('close', hidden.dispose);
      proc.on('error', hidden.dispose);
      this.processes.set(id, proc);
      this._noteRecorder(id, proc, hidden.args[1]);
      if (options.isLive) this._startLiveMonitor(id, workDir);
      
      proc.on('error', (err) => {
        this.sendLog(id, `Erreur Processus: ${err.message}`);
        this._finishTask(id, 'failed', err.code === 'ENOENT' ? 'YT-DLP_MISSING' : `SYSTEM_ERROR|${err.message}`);
      });

      proc.stdout.on('data', (data) => {
        const text = this._readFileMark(id, this._readLiveMark(id, data.toString()));
        const read = twitchMode ? this._readTwitchInfo(id, text, workDir) : text;
        if (!read.trim()) return;

        // The finished file's path, also when it comes with other lines (see ytdlp-output.js).
        const { moved, rest: output } = movedPath(read);
        if (moved) {
          this.destinations.set(id, moved);
          this.sendToWindow('download-destination', { id, dest: moved });
        }
        if (!output.trim()) return;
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
        
        if (twitchMode && this._noteTwitchError(this.tasks.get(id) || {}, errOut)) return;

        // A long live meets passing errors (a piece refused, then received at the next try): only yt-dlp's
        // own last word counts, on a line that starts with "ERROR:".
        const spoken = options.isLive ? errOut.split(/\r?\n/).filter(line => /^\s*ERROR:/.test(line)).join('\n') : errOut;
        if (!spoken) return;
        // A recording that can go on says why it failed only once it is over (see manager-live.js).
        if (options.isLive && options.relentlessMode) {
          const task = this.tasks.get(id);
          const code = liveErrorCode(spoken, options);
          if (task && code) { task.hasFatalError = true; task.fatalErrorCode = code; }
          return;
        }

        // Smart Error Mapping
        if (errOut.includes('subscriber-only') || errOut.includes('You must be logged into an account that has access to this subscriber')) {
           const task = this.tasks.get(id);
           if (task) { task.hasFatalError = true; task.fatalErrorCode = 'SUB_ONLY'; }
          this.sendToWindow('download-error', { id, error: 'SUB_ONLY' });
        } else if (BOT_CHECK.test(errOut)) {
          // The site's "confirm you're not a bot" check: said as it is, with its remedy (sign in
          // from the app), instead of an unexplained failure.
          const task = this.tasks.get(id);
          if (task) { task.hasFatalError = true; task.fatalErrorCode = 'BOT_CHECK'; }
          this.sendToWindow('download-error', { id, error: 'BOT_CHECK' });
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
        // Closing the app: the recording is left as it is, to be finished at the next start.
        if (!task || task.finished || this.shuttingDown) return;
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

        if (options.isLive && options.relentlessMode && !task.isCancelled) {
          this._liveEnded(id, task, code);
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

        // Sent as a video but it is a live: recorded as a live if the plan allows one more.
        if (task.liveFound) {
          const refusal = task.liveFound === true ? null : task.liveFound;
          task.liveFound = null;
          if (refusal) {
            this._finishTask(id, 'failed', refusal);
            return;
          }
          task.options = { ...task.options, isLive: true };
          if (this.taskStore) this.taskStore.update(id, { options: task.options });
          this.sendLog(id, this.language === 'fr' ? 'C\'est un live : enregistrement en direct.' : 'This is a live: recording it live.');
          this._executeYtDlp(id, task.url, task.options);
          return;
        }

        if (code !== 0) {
          const twitchError = twitchMode ? await this._twitchFailure(task) : null;
          this._finishTask(id, 'failed', twitchError || `CRASH|${code === null ? 'SIGNALLED' : code}`);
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
        if (twitchMode) {
          await this._prepareForTwitch(task, finalDest);
          return;
        }
        // The live ended normally after one or more drops: one file, not several.
        const earlier = options.isLive ? this._liveParts(task).filter(part => part !== finalDest) : [];
        if (earlier.length) {
          const parsed = path.parse(finalDest);
          const joinedDest = path.join(parsed.dir, `${parsed.name}_full${playableExt(parsed.ext)}`);
          if (await this._joinLiveParts(id, [...earlier, finalDest], joinedDest)) {
            this.destinations.set(id, joinedDest);
            this.sendToWindow('download-destination', { id, dest: joinedDest });
          }
        } else if (options.isLive && playableExt(path.extname(finalDest)) !== path.extname(finalDest)) {
          await this._liveToMp4(id, finalDest);
        }
        this._finishTask(id, 'completed');
      });

    } catch (e) {
      hidden.dispose();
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
       execFile(winTool('taskkill.exe'), ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
       signalTree(proc, 'SIGINT');
    }
  }

  stopLive(id) {
    const task = this.tasks.get(id);
    // Still waiting for its turn: nothing was recorded.
    if (!task || !task.options?.isLive || task.state === 'queued') return this.cancel(id);
    // Already being finished: a second click must not end the FFmpeg that writes the final file.
    if (task.concluding || task.finalizationStarted) return;
    task.userStopped = true;
    if (!this.processes.has(id)) {
      this._concludeLive(id, task);
      return;
    }
    task.isFinalizingLive = true;
    task.state = 'finalizing';
    this.sendLog(id, 'Arrêt demandé : le live sera finalisé en MP4.');
    this._endLiveProcess(id, task);
  }

  /** Ends the yt-dlp of a live with the FFmpeg it runs. */
  _endLiveProcess(id, task) {
    const proc = this.processes.get(id);
    if (!proc) return;
    if (os.platform() === 'win32') execFile(winTool('taskkill.exe'), ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else {
      signalTree(proc, 'SIGINT');
      // FFmpeg stuck on a dead connection can miss it: see insistOnStop.
      if (task.stopFollowUp) task.stopFollowUp();
      task.stopFollowUp = insistOnStop(proc, {
        isClosed: () => this.processes.get(id) !== proc,
        activity: () => ownFilesState(task.liveWorkDir || task.options.outputFolder || app.getPath('downloads'), task.announced),
      });
    }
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
        try { spawnSync(winTool('taskkill.exe'), ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }); } catch (_) {}
      } else {
        signalTree(proc, 'SIGTERM');
      }
    }
    // Lives between two tries have no process, only a timer.
    for (const task of this.tasks.values()) if (task.retryTimer) clearTimeout(task.retryTimer);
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
      for (const gid of task.metalinkGids || [task.gid]) {
        this.aria2.pause(gid).catch((error) => this.sendLog(id, `aria2 pause : ${error.message}`));
      }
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
      execFile(winTool('taskkill.exe'), ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {
        this.sendLog(id, 'Téléchargement suspendu. Le fichier partiel est conservé.');
      });
    } else {
      signalTree(proc, 'SIGINT');
    }
  }

  resume(id) {
    const task = this.tasks.get(id);
    if (!task || !task.isPaused) return;
    if (this.endingLeftRecorders) {
      // Its recorder of before a forced close may still be writing: two must never share a file.
      this.endingLeftRecorders.then(() => this.resume(id));
      return;
    }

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
    task.interrupted = false;
    task.state = 'queued';
    if (this.taskStore) this.taskStore.update(task.id, { status: 'pending', interrupted: undefined });
    this.sendToWindow('download-state', { id: task.id, status: 'pending' });
    this._enqueue(task.id);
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
      if (record.status === 'paused') this._restoreRecord(record);
    }
  }

  /** One saved download back in the list, paused. */
  _restoreRecord(record) {
    this.tasks.set(record.id, {
      id: record.id,
      state: 'paused',
      isPaused: true,
      isCancelled: false,
      // Cut by the app closing, not paused by the user.
      interrupted: Boolean(record.interrupted),
      parts: [],
      url: record.url,
      liveId: record.liveId,
      options: { ...record.options },
      isTikTokPhoto: false,
      twitchSource: record.twitchSource,
      twitchDuration: record.twitchDuration
    });
    if (record.destination) this.destinations.set(record.id, record.destination);
    // Only files of this download's own folder: the record is a plain file on the disk.
    if (Array.isArray(record.liveParts)) this.tasks.get(record.id).parts = record.liveParts.filter(part => typeof part === 'string' && this._insideOutputFolder(record.id, part));
  }

  /**
   * The process a download runs in is kept with its record, with the folder of its private
   * options: after a forced close, the next start finds what is left of them (left-recorders.js).
   */
  _noteRecorder(id, proc, privateFile) {
    if (!this.taskStore || !proc || !proc.pid || !this.taskStore.get(id)) return;
    this.taskStore.update(id, { recorderPid: proc.pid, recorderConf: privateFile ? path.dirname(privateFile) : undefined });
    proc.once('close', () => {
      if (this.taskStore.get(id)?.recorderPid === proc.pid) this.taskStore.update(id, { recorderPid: undefined, recorderConf: undefined });
    });
  }

  getTasks() {
    return this.taskStore ? this.taskStore.all() : [];
  }

  clearHistory() {
    if (this.taskStore) this.taskStore.clearHistory();
  }

  /** Applies settings that affect running state (queue size, log language). */
  applySettings(settings) {
    this.queue.setMaxConcurrent(this._maxConcurrent(settings));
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



  /** Remembers the file of the current live attempt, before a new attempt starts another. */
  /**
   * A live that ended by itself in a format few players open (FLV) becomes an MP4, without
   * re-encoding. The original is removed only once the MP4 is a valid video.
   */
  async _liveToMp4(id, source) {
    const parsed = path.parse(source);
    const destination = path.join(parsed.dir, `${parsed.name}.mp4`);
    if (fs.existsSync(destination)) return;
    if (!await this._runFfmpeg(id, ['-y', '-i', source, ...LIVE_COPY, destination]) || !await this._validateMediaFile(destination)) {
      try { fs.unlinkSync(destination); } catch (_) { /* never written */ }
      return;
    }
    try { fs.unlinkSync(source); } catch (_) { /* still in use: both files stay */ }
    this.destinations.set(id, destination);
    this.sendToWindow('download-destination', { id, dest: destination });
  }

  /**
   * What FFprobe prints for a file, as text; empty when it cannot be asked. `stop` is shown the
   * new whole lines as they come and may end it early. Never a line still being received: half
   * a number reads as another number.
   */
  _probe(args, stop) {
    return new Promise((resolve) => {
      let proc;
      try {
        proc = spawn(this.getFfprobeBin(), ['-v', 'error', ...args], { windowsHide: true });
      } catch (_) {
        resolve('');
        return;
      }
      let output = '';
      let stopped = false;
      let pending = '';
      proc.stdout.on('data', (data) => {
        if (stopped) return;
        output += data.toString();
        if (!stop) return;
        const lines = (pending + data.toString()).split(/\r?\n/);
        pending = lines.pop();
        if (lines.length && stop(lines.join('\n'))) {
          stopped = true;
          try { proc.kill(); } catch (_) { /* already ended */ }
        }
      });
      proc.on('error', () => resolve(''));
      proc.on('close', () => resolve(output));
    });
  }

  /**
   * Whether a recorded live claims more than it holds: its header announces over ten seconds
   * more than its longest track (what a stray frame leaves in an MP4 closed by yt-dlp), or a
   * frame is shown more than ten seconds after its turn.
   */
  async _liveTimesOff(file) {
    const numbers = (await this._probe(['-show_entries', 'format=duration:stream=duration', '-of', 'default=nw=1', file]))
      .split(/\r?\n/).map(line => line.match(/^duration=([\d.]+)$/)).filter(Boolean).map(match => Number(match[1]));
    // FFprobe prints the tracks first, the whole file last.
    if (numbers.length > 1 && numbers[numbers.length - 1] - Math.max(...numbers.slice(0, -1)) > 10) return true;
    const stray = (text) => text.split(/\r?\n/).some((line) => {
      const [pts, dts] = line.split(',').map(Number);
      return pts - dts > 10;
    });
    let found = false;
    await this._probe(['-select_streams', 'v:0', '-show_entries', 'packet=pts_time,dts_time', '-of', 'csv=p=0', file],
      (lines) => (found = stray(lines)));
    return found;
  }

  /**
   * A live file that yt-dlp closed by itself (stopped on macOS or Linux, or ended on its own)
   * was not copied by Aval: what a stray frame left is still in it. It is then copied once, and
   * replaced only when the copy is a valid video that claims its real length.
   */
  async _settleLiveFrames(id, file) {
    if (!/\.mp4$/i.test(file) || !await this._liveTimesOff(file)) return;
    const parsed = path.parse(file);
    const settled = path.join(parsed.dir, `${parsed.name}.settled.mp4`);
    if (await this._runFfmpeg(id, ['-y', '-i', file, ...LIVE_COPY, settled]) && await this._validateMediaFile(settled) && !await this._liveTimesOff(settled)) {
      try {
        fs.renameSync(settled, file);
        return;
      } catch (_) { /* the original is in use: it stays as it is */ }
    }
    try { fs.unlinkSync(settled); } catch (_) { /* never written */ }
  }

  _rememberLivePart(task) {
    const part = task.livePartPath;
    if (!task.parts) task.parts = [];
    if (part && !task.parts.includes(part)) task.parts.push(part);
  }

  /** The live file yt-dlp itself completed when it was stopped, if it is a valid video. */
  async _finishedLiveFile(task, id) {
    const candidates = [this.destinations.get(id), ...[...(task.parts || []), task.livePartPath]
      .filter(Boolean).map(part => part.replace(/\.part$/i, ''))];
    for (const file of [...new Set(candidates.filter(Boolean))]) {
      try {
        if (fs.statSync(file).size > 0 && await this._validateMediaFile(file)) return file;
      } catch (_) { /* not there */ }
    }
    return null;
  }

  /**
   * The recorded parts of a live that still exist and hold data, oldest first. A part that yt-dlp
   * closed by itself has lost its ".part": it is found under its final name.
   */
  _liveParts(task) {
    const holdsData = (file) => { try { return fs.statSync(file).size > 0; } catch (_) { return false; } };
    const parts = [...(task.parts || []), task.livePartPath].filter(Boolean)
      .map(part => [part, part.replace(/\.part$/i, '')].find(holdsData));
    return [...new Set(parts.filter(Boolean))];
  }

  _runFfmpeg(id, args) {
    return new Promise((resolve) => {
      let proc;
      try {
        proc = spawn(this.getFfmpegBin(), args, { windowsHide: true });
      } catch (error) {
        this.sendLog(id, `FFmpeg impossible : ${error.message}`);
        resolve(false);
        return;
      }
      this.processes.set(id, proc);
      proc.on('error', (error) => { this.sendLog(id, `Erreur FFmpeg : ${error.message}`); });
      proc.on('close', (code) => {
        if (this.processes.get(id) === proc) this.processes.delete(id);
        resolve(code === 0);
      });
    });
  }

  /**
   * Joins the parts of a live interrupted by drops into one MP4. Each part is remuxed
   * first (a live .part is often MPEG-TS), then they are concatenated without
   * re-encoding. The parts are deleted only once the joined file passes FFprobe.
   */
  async _joinLiveParts(id, sources, destination) {
    this.sendLog(id, `Assemblage de ${sources.length} morceaux du live...`);
    const segments = [];
    const cleanup = () => { for (const segment of segments) { try { fs.unlinkSync(segment); } catch (_) {} } };
    for (const [index, source] of sources.entries()) {
      const segment = `${source.replace(/\.part$/i, '')}.join${index}.mp4`;
      segments.push(segment);
      if (!await this._runFfmpeg(id, ['-y', '-i', source, ...LIVE_COPY, segment])) {
        this.sendLog(id, `Morceau ${index + 1} illisible ; les fichiers d'origine sont conservés.`);
        cleanup();
        return false;
      }
    }
    if (!this.tempDir || !fs.existsSync(this.tempDir)) this.tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-temp-'));
    const list = path.join(this.tempDir, `concat_${id}.txt`);
    fs.writeFileSync(list, segments.map(file => `file '${file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const ok = await this._runFfmpeg(id, ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', destination]);
    try { fs.unlinkSync(list); } catch (_) {}
    // The private folder goes with its list (it is made again when next needed).
    try { fs.rmdirSync(this.tempDir); this.tempDir = null; } catch (_) { /* another list is still in it */ }
    cleanup();
    if (!ok || !await this._validateMediaFile(destination)) {
      try { fs.unlinkSync(destination); } catch (_) {}
      this.sendLog(id, "L'assemblage a échoué ; les morceaux d'origine sont conservés.");
      return false;
    }
    for (const source of sources) { try { fs.unlinkSync(source); } catch (_) {} }
    return true;
  }

  /**
   * Removes a download from the list. Unfinished downloads take their partial files with them;
   * a finished download keeps its file unless deleteFiles is asked for explicitly.
   */
  remove(id, { deleteFiles = false } = {}) {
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
    if ((record?.status === 'completed' || record?.keepFile) && deleteFiles !== true) {
      this.sendLog(id, this.language === 'fr' ? 'Retiré de l’historique ; le fichier est conservé.' : 'Removed from history; the file is kept.');
      return;
    }
    this.sendLog(id, this.language === 'fr' ? 'Suppression du téléchargement et de ses fichiers...' : 'Deleting the download and its files...');
    // After a restart the destination is only known from the stored record.
    if (record?.destination && !this.destinations.has(id)) this.destinations.set(id, record.destination);
    this._deleteTaskFiles(id, null);
  }
}

// The manager is split by concern; these classes only hold methods.
for (const Mixin of [Aria2Tasks, TikTokPhotoTasks, MediaTools, TwitchTasks, LiveTasks]) {
  for (const name of Object.getOwnPropertyNames(Mixin.prototype)) {
    if (name !== 'constructor') Object.defineProperty(YtDlpManager.prototype, name, Object.getOwnPropertyDescriptor(Mixin.prototype, name));
  }
}

module.exports = YtDlpManager;
