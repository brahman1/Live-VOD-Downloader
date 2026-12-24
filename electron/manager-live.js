'use strict';

// What happens when a live recording ends without being asked to: the live is over, or the
// connection dropped, the computer slept, the site hiccuped. The two look alike (FFmpeg often
// ends "normally" when the network goes), so the channel is asked before anything is concluded.
// While the live is still on, the recording goes on in a new file; all of them are joined at the end.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { queuedLiveCheck } = require('./live-check');
const { ownFilesState } = require('./live-part');
const { listProcesses, leftBehind, stopLeftBehind } = require('./left-recorders');
const { networkArguments } = require('./settings');

const LIVE_TIMES = {
  /** Nothing new in the file for this long: the connection is dead even if FFmpeg still waits. */
  stalled: 90 * 1000,
  /** The same before the first data: reading a page can take yt-dlp a while. */
  startStalled: 180 * 1000,
  /** After a drop, before asking the site; doubled each time, up to `longestWait`. */
  firstWait: 5 * 1000,
  longestWait: 60 * 1000,
  /** After a normal end: sites still say "live" for a moment once a live is over. */
  afterEnd: 30 * 1000,
  /** Between the two "offline" answers it takes to believe the live is over. */
  confirm: 15 * 1000,
  /** A recording that ran this long before dropping starts a new count of tries. */
  steady: 60 * 1000,
  /** How long a cut is waited out; the file is then finished with what was recorded. */
  giveUp: 30 * 60 * 1000,
};
/** Tries of a recording that never received anything. */
const EMPTY_TRIES = 5;
/** Errors that another try will not solve, even in the middle of a live. */
const FINAL_ERRORS = new Set(['SUB_ONLY', 'BOT_CHECK', 'FFMPEG_MISSING', 'DISK_FULL']);
/** The site could not be asked: wait rather than start yt-dlp for nothing. */
const UNREACHABLE = new Set(['NETWORK', 'RATE_LIMITED', 'UNKNOWN']);

class LiveTasks {
  /** What the channel is doing now (see live-check.js); replaced in tests. */
  _checkLive(url) {
    return queuedLiveCheck(this.getYtDlpPath(), url, networkArguments({ ...this.getSettings(), speedLimitKBps: 0 }));
  }

  /** Why the plan would refuse one more live now, or null. Lives left on pause hold no place. */
  liveRefusal(options = {}) {
    return this._planRefusal('', { ...options, isLive: true, watched: true });
  }

  /** The files of a live are kept with its record: they are found again after a restart. */
  _saveLiveParts(task) {
    if (!this.taskStore) return;
    const parts = [...new Set([...(task.parts || []), task.livePartPath].filter(Boolean))];
    this.taskStore.update(task.id, { liveParts: parts, liveId: task.liveId });
  }

  /** The live's own identifier, printed by yt-dlp before it downloads. */
  _noteLiveId(id, task, liveId) {
    // A resumed recording may find another live than the one it began with: never one file for two.
    if (task.liveId && liveId && task.liveId !== liveId && this._liveParts(task).length) this._finishApart(id, task);
    if (liveId) task.liveId = liveId;
  }

  /** Finishes what was recorded so far as a video of its own, and leaves the task its new live. */
  _finishApart(id, task) {
    const apart = `live-${crypto.randomBytes(6).toString('hex')}`;
    const options = { ...task.options };
    const title = this.taskStore ? (this.taskStore.get(id) || {}).title : undefined;
    this.tasks.set(apart, { id: apart, state: 'finalizing', isFinalizingLive: true, apart: true, isCancelled: false, url: task.url, options, liveId: task.liveId, parts: this._liveParts(task) });
    task.parts = [];
    task.livePartPath = null;
    if (this.taskStore) this.taskStore.create({ id: apart, url: task.url, options, title });
    this._saveLiveParts(this.tasks.get(apart));
    this._saveLiveParts(task);
    this.sendToWindow('download-added', { id: apart, url: task.url, options, title });
    this._finalizeLivePart(apart, this.tasks.get(apart));
  }

  /** Called every two seconds while recording: ends a yt-dlp that no longer receives anything. */
  _watchLiveFlow(id, task, workDir, now = Date.now()) {
    const state = ownFilesState(workDir, task.announced);
    if (state !== task.liveFilesState) {
      task.liveFilesState = state;
      task.liveActivityAt = now;
    }
    if (!task.options.relentlessMode || task.liveStalled || task.isFinalizingLive || task.isPaused) return;
    if (now - task.liveActivityAt < (task.liveLastSize ? LIVE_TIMES.stalled : LIVE_TIMES.startStalled)) return;
    task.liveStalled = true;
    this.sendLog(id, this.language === 'fr' ? 'Plus rien n’arrive du live : reconnexion.' : 'Nothing comes from the live any more: reconnecting.');
    this._endLiveProcess(id, task);
  }

  /** yt-dlp has ended by itself during a live: over, or cut? */
  _liveEnded(id, task, code) {
    const { livePartPath } = task;
    this._rememberLivePart(task);
    const finished = this.destinations.get(id);
    if (code === 0 && finished && fs.existsSync(finished) && !task.parts.includes(finished)) task.parts.push(finished);
    const received = Boolean(livePartPath || (code === 0 && finished));
    task.parts = this._liveParts(task);
    task.livePartPath = null;
    task.liveStalled = false;
    this._saveLiveParts(task);

    const error = task.fatalErrorCode;
    task.hasFatalError = false;
    task.fatalErrorCode = null;
    const hasData = this._liveParts(task).length > 0;
    if (FINAL_ERRORS.has(error) || (error && !hasData)) return this._concludeLive(id, task, error);

    const steady = received && Date.now() - task.liveStartedAt >= LIVE_TIMES.steady;
    if (!task.cut || steady) task.cut = { since: Date.now(), wait: LIVE_TIMES.firstWait, offline: 0, ends: 0, tries: 0 };
    const { cut } = task;
    if (!hasData) {
      cut.tries += 1;
      if (cut.tries > EMPTY_TRIES) return this._concludeLive(id, task, `CRASH|${code === null ? 'SIGNALLED' : code}`);
    }
    if (code === 0) {
      cut.ends += 1;
      // Started again after a normal end, and ended again at once: the site is late, the live is over.
      if (cut.ends > 1 && !steady) return this._concludeLive(id, task);
    }
    if (error === 'OFFLINE') cut.offline += 1;
    return this._askAgain(id, task, code === 0 ? LIVE_TIMES.afterEnd : error === 'OFFLINE' ? LIVE_TIMES.confirm : cut.wait);
  }

  /** After a cut: waits, asks the channel, then records again or finishes the file. */
  _askAgain(id, task, wait) {
    // The place in the queue is kept: another download must not take it from a live that is still on.
    task.state = 'retrying';
    const turn = {};
    task.liveTurn = turn;
    const seconds = Math.round(wait / 1000);
    this.sendLog(id, this.language === 'fr' ? `Live interrompu ou terminé : vérification dans ${seconds} s.` : `Live cut or over: checking in ${seconds} s.`);
    this.sendToWindow('download-progress', { id, percent: 100, speed: this.language === 'fr' ? 'Vérification du live...' : 'Checking the live...', eta: '', size: '' });
    task.retryTimer = setTimeout(async () => {
      task.retryTimer = null;
      const { cut } = task;
      const over = () => this.tasks.get(id) !== task || task.finished || task.state !== 'retrying' || task.liveTurn !== turn || this.shuttingDown;
      if (over()) return;
      const hasData = this._liveParts(task).length > 0;
      let answer = { state: 'live' };
      if (hasData) {
        try { answer = await this._checkLive(task.url); } catch (_) { answer = { state: 'unknown', code: 'UNKNOWN' }; }
        // Stopped, paused or removed during the check.
        if (over()) return;
      }
      if (answer.state === 'offline' || answer.code === 'NOT_FOUND') {
        cut.offline += 1;
        if (cut.offline >= 2) this._concludeLive(id, task);
        else this._askAgain(id, task, LIVE_TIMES.confirm);
        return;
      }
      cut.offline = 0;
      // The channel already started another live: this one is finished, the next gets its own recording.
      if (answer.liveId && task.liveId && answer.liveId !== task.liveId) { this._concludeLive(id, task); return; }
      if (hasData && Date.now() - cut.since >= LIVE_TIMES.giveUp) { this._concludeLive(id, task); return; }
      cut.wait = Math.min(LIVE_TIMES.longestWait, cut.wait * 2);
      if (answer.state === 'unknown' && UNREACHABLE.has(answer.code)) { this._askAgain(id, task, cut.wait); return; }
      task.state = 'running';
      this._executeYtDlp(id, task.url, task.options);
    }, wait);
  }

  /** The live is over: its file, or its files joined into one, is the result. */
  async _concludeLive(id, task, error) {
    if (task.concluding || task.finalizationStarted) return;
    task.concluding = true;
    if (task.retryTimer) { clearTimeout(task.retryTimer); task.retryTimer = null; }
    task.state = 'finalizing';
    task.isFinalizingLive = true;
    const parts = this._liveParts(task);
    if (!parts.length) {
      this._finishTask(id, 'failed', error || 'LIVE_EMPTY');
      return;
    }
    const [file] = parts;
    if (parts.length === 1 && !/\.part$/i.test(file) && await this._validateMediaFile(file)) {
      if (task.finished) return;
      task.finalizationStarted = true;
      this.destinations.set(id, file);
      this.sendToWindow('download-destination', { id, dest: file });
      if (/\.flv$/i.test(file)) await this._liveToMp4(id, file);
      await this._settleLiveFrames(id, this.destinations.get(id) || file);
      // The size shown is the kept file's: the last one read may date from before a forced
      // close, while the recorder left running went on writing.
      try {
        this.sendToWindow('download-progress', { id, percent: 100, speed: '', eta: '', size: this._formatFileSize(fs.statSync(this.destinations.get(id) || file).size) });
      } catch (_) { /* the size stays as last read */ }
      this._finishTask(id, 'completed');
      return;
    }
    await this._finalizeLivePart(id, task, task.options.outputFolder || path.dirname(file));
  }

  /**
   * After a restart. First, what a forced close left running is ended: until then the files
   * are still written and nothing can be done with them. Then the recordings the app was
   * making by itself when it closed are finished with what they had. If the live is still on,
   * the watch starts a new one.
   * @returns {Promise<void>} settled once every recording cut short has been taken care of
   */
  recoverLives() {
    this._takeBackStuckLives();
    const report = (error) => { this.sendLog(null, `Left recorders: ${error.message}`); };
    this.endingLeftRecorders = this._endLeftRecorders().catch(report).then(() => {
      this.endingLeftRecorders = null;
      this._finishCutLives();
    }).catch(report);
    return this.endingLeftRecorders;
  }

  /**
   * A recording given up as "still being written" by an earlier start (its recorder had
   * outlived a forced close) is taken back: once nothing writes it, its file is finished.
   */
  _takeBackStuckLives() {
    if (!this.taskStore) return;
    for (const record of this.taskStore.all()) {
      if (record.status !== 'error' || record.errorMsg !== 'LIVE_STILL_RECORDING' || this.tasks.has(record.id)) continue;
      if (!record.options || !record.options.watched || !Array.isArray(record.liveParts) || !record.liveParts.length) continue;
      this._restoreRecord(this.taskStore.update(record.id, { status: 'paused', interrupted: true, errorMsg: undefined, finishedAt: undefined }));
    }
  }

  /**
   * Ends the yt-dlp and FFmpeg that a forced close left running for the downloads it cut, and
   * removes the folder of their private options (cookies, proxy), which nothing else removes.
   */
  async _endLeftRecorders() {
    if (!this.taskStore) return;
    const cut = [...this.tasks].filter(([id, task]) => task.interrupted && this.taskStore.get(id));
    if (!cut.length) return;
    const processes = await (this._listProcesses ? this._listProcesses() : listProcesses());
    const programs = this.getOwnToolPaths();
    await Promise.all(cut.map(async ([id, task]) => {
      const record = this.taskStore.get(id);
      const files = [...new Set((task.parts || []).map(part => part.replace(/\.part$/i, '')))];
      const left = leftBehind(processes, { pid: record.recorderPid, programs, files });
      if (left.pids.length) {
        this.sendLog(id, this.language === 'fr'
          ? 'Un enregistreur était resté en marche après une fermeture forcée : arrêt en cours.'
          : 'A recorder was still running after a forced close: stopping it.');
        const folder = files.length ? path.dirname(files[0]) : null;
        const names = files.map(file => path.basename(file));
        const ended = await stopLeftBehind(left, { activity: () => (folder ? ownFilesState(folder, names) : '') });
        if (!ended) this.sendLog(id, this.language === 'fr' ? 'L’enregistreur n’a pas pu être arrêté.' : 'The recorder could not be stopped.');
      }
      const conf = record.recorderConf;
      if (typeof conf === 'string' && /^aval-run-[^\\/]+$/.test(path.basename(conf)) && path.resolve(path.dirname(conf)) === path.resolve(os.tmpdir())) {
        try { fs.rmSync(conf, { recursive: true, force: true }); } catch (_) { /* in use or gone */ }
      }
      if (record.recorderPid || conf) this.taskStore.update(id, { recorderPid: undefined, recorderConf: undefined });
    }));
  }

  /** The recordings the app was making by itself when it closed: their files are finished. */
  _finishCutLives() {
    for (const [id, task] of [...this.tasks]) {
      const record = this.taskStore && this.taskStore.get(id);
      if (!record || !task.interrupted || !task.isPaused || !task.options.watched) continue;
      if (this._liveParts(task).length) {
        task.isPaused = false;
        this.taskStore.update(id, { status: 'downloading', interrupted: undefined });
        this.sendToWindow('download-state', { id, status: 'downloading' });
        this._concludeLive(id, task);
      } else if (!record.size && !record.destination) {
        // It was still waiting for its turn: there is nothing to keep, and that live is behind us.
        this.tasks.delete(id);
        this.taskStore.remove(id);
      }
    }
  }
}

module.exports = LiveTasks;
module.exports.LIVE_TIMES = LIVE_TIMES;
