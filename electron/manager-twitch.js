'use strict';

const { ytDlpProcess } = require('./js-runtime');
const { trackRun } = require('./yt-dlp-runs');
const { useCookieFile } = require('./cookie-vault');
const { ownGroup, signalTree } = require('./process-tree');
const { spawn, execFile } = require('child_process');
const { winTool } = require('./system-tools');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { StringDecoder } = require('string_decoder');
const rules = require('./twitch-ready');
const { getPlatform } = require('./platform-adapters');
const { networkArguments } = require('./settings');
const { hideSecrets } = require('./private-config');

// Messages ffmpeg can print without failing, although Twitch would receive a broken stream.
const CHAIN_ERRORS = /missing PTS|Timestamps are unset|non monotonically|Invalid data found|Error (?:muxing|submitting|while)/i;
const GB = 1024 ** 3;

/** Stops a preparation that was cancelled, paused or closed with the app. */
class Interrupted extends Error {}
class TwitchError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const removeFile = (file) => { try { if (file) fs.unlinkSync(file); } catch (_) { /* already gone */ } };

/** Antivirus software may hold a fresh file for a moment on Windows. */
async function renameWhenFree(from, to) {
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(from, to); return; } catch (error) {
      if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  }
}

/**
 * "Ready for Twitch" downloads (methods of YtDlpManager): disk check, one ffmpeg
 * pass, FFprobe control of the whole file, and re-encoding when asked for. The
 * result is called .part until the control has passed, and the downloaded
 * original is removed only after that.
 */
class TwitchTasks {
  /** Free bytes on the disk of `dir`, or null when it cannot be read. */
  _freeBytes(dir) {
    try {
      const { bavail, bsize } = fs.statfsSync(dir);
      return bavail * bsize;
    } catch (_) {
      return null;
    }
  }

  /** Returns an error code when `needed` bytes do not fit on the disk of `dir`. */
  _diskError(dir, needed) {
    const free = this._freeBytes(dir);
    if (free === null || !(needed > 0) || free >= needed) return null;
    return `TWITCH_DISK_SPACE|${(needed / GB).toFixed(1)}|${(free / GB).toFixed(1)}`;
  }

  _twitchMaxHeight() {
    return rules.LIMITS.height;
  }

  /** yt-dlp's first lines in this mode: announced duration and size. Returns the rest of the output. */
  _readTwitchInfo(id, output, workDir) {
    const { info, rest } = rules.takeInfo(output);
    const task = this.tasks.get(id);
    if (!info || !task) return rest;
    task.twitchDuration = info.duration;
    if (this.taskStore) this.taskStore.update(id, { twitchDuration: info.duration });
    // Data already on disk from an earlier attempt does not need new space.
    let existing = 0;
    const stem = path.parse(info.fileName).name;
    try {
      for (const name of stem ? fs.readdirSync(workDir) : []) {
        if (name.startsWith(stem)) existing += fs.statSync(path.join(workDir, name)).size;
      }
    } catch (_) { /* folder not created yet */ }
    // Twice the size: the download and its prepared copy live side by side until the control has passed.
    const error = this._diskError(workDir, info.size * 2 - existing);
    if (error) {
      task.hasFatalError = true;
      task.fatalErrorCode = error;
      this.sendLog(id, 'Espace disque insuffisant pour préparer ce fichier ; téléchargement arrêté.');
      this._killTree(this.processes.get(id));
    }
    return rest;
  }

  _killTree(proc) {
    if (!proc?.pid) return;
    if (os.platform() === 'win32') execFile(winTool('taskkill.exe'), ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else signalTree(proc, 'SIGINT');
  }

  /** Errors that mean something else in this mode. Returns true when the line is dealt with. */
  _noteTwitchError(task, text) {
    if (/Requested format is not available/i.test(text)) {
      task.twitchNoFormat = true;
      return true;
    }
    // yt-dlp retries by itself: a 403 is only an error if the process ends on it.
    if (/HTTP Error 403|403: Forbidden/i.test(text) && getPlatform(task.url) === 'youtube') {
      task.twitch403 = true;
      return true;
    }
    return false;
  }

  /** The error code of a yt-dlp run that failed in this mode, or null to keep the usual one. */
  async _twitchFailure(task) {
    if (task.twitchNoFormat) {
      const families = await this._listCodecs(task);
      return families.length ? `TWITCH_NO_H264|${families.join(', ')}` : null;
    }
    if (task.twitch403) return `YTDLP_403|${await this.ytDlpVersion()}`;
    return null;
  }

  _capture(bin, args, timeout) {
    return new Promise((resolve) => {
      const run = hideSecrets(args);
      trackRun(execFile(bin, ...ytDlpProcess(bin, run.args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }),
        (error, stdout, stderr) => {
          run.dispose();
          resolve({ ok: !error, stdout: String(stdout || ''), stderr: String(stderr || '') });
        }));
    });
  }

  async ytDlpVersion() {
    const { stdout } = await this._capture(this.getYtDlpPath(), ['--version'], 30000);
    return stdout.trim().split(/\s/)[0] || '?';
  }

  /** Updates yt-dlp on the user's click (error 403). */
  async updateYtDlp() {
    if (os.platform() === 'darwin' && this._updateMacYtDlp && require('./binaries').macFolderBuild()) {
      const before = await this.ytDlpVersion();
      const result = await this._updateMacYtDlp();
      const version = await this.ytDlpVersion();
      return { success: !result.error && version !== '?', version, updated: version !== before };
    }
    const before = await this.ytDlpVersion();
    const { ok, stdout, stderr } = await this._capture(this.getYtDlpPath(), ['-U'], 180000);
    this.sendLog(null, `${stdout}\n${stderr}`.trim());
    const version = await this.ytDlpVersion();
    return { success: ok && version !== '?', version, updated: version !== before };
  }

  /** What the site offers, to explain why nothing was downloaded. */
  async _listCodecs(task) {
    const { options } = task;
    const args = [task.url, '--no-playlist', '--skip-download', '--no-warnings', '--print', '%(formats.:.vcodec)j',
      ...networkArguments({ ...this.getSettings(), speedLimitKBps: 0 })];
    if (options.useCookies) {
      if (options.cookieBrowser === 'file' && options.cookieFilePath) args.push('--cookies', useCookieFile(options.cookieFilePath));
      else args.push('--cookies-from-browser', options.cookieBrowser || 'chrome');
    }
    const { stdout } = await this._capture(this.getYtDlpPath(), args, 60000);
    try { return rules.codecFamilies(JSON.parse(stdout.trim().split(/\r?\n/).pop())); } catch (_) { return []; }
  }

  /** Runs a tool that cancel and pause can stop. Resolves with its exit code and last error lines. */
  _runTwitchTool(task, bin, args, onOutput = () => {}) {
    return new Promise((resolve) => {
      let errors = '';
      let settled = false;
      const done = (code) => {
        if (settled) return;
        settled = true;
        if (this.processes.get(task.id) === proc) this.processes.delete(task.id);
        resolve({ code, errors });
      };
      const proc = trackRun(spawn(bin, ...ytDlpProcess(bin, args, ownGroup({ windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }))));
      this.processes.set(task.id, proc);
      this._noteRecorder(task.id, proc);
      proc.stdout.on('data', onOutput);
      proc.stderr.on('data', (data) => { errors = (errors + data).slice(-4000); });
      proc.on('error', (error) => { errors += error.message; done(-1); });
      proc.on('close', done);
    });
  }

  async _probeFile(task, file) {
    let json = '';
    const { code } = await this._runTwitchTool(task, this.getFfprobeBin(),
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], (data) => { json += data; });
    if (code !== 0) return null;
    try { return rules.readProbe(JSON.parse(json)); } catch (_) { return null; }
  }

  async _scanKeyframes(task, file, onSeconds) {
    const scan = new rules.KeyframeScan();
    const decoder = new StringDecoder('utf8');
    let pending = '';
    const { code } = await this._runTwitchTool(task, this.getFfprobeBin(),
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,size,flags', '-of', 'csv=p=0', file],
      (data) => {
        const lines = (pending + decoder.write(data)).split('\n');
        pending = lines.pop();
        for (const line of lines) scan.line(line);
        onSeconds(scan.end);
      });
    if (pending) scan.line(pending);
    return code === 0 ? scan.result() : null;
  }

  /**
   * Sends the file through MP4 -> MPEG-TS -> FLV like a broadcast would, without writing anything.
   * Answers once both programs have ended, whichever stops first and for whatever reason.
   */
  _testChain(task, file, onBytes) {
    return new Promise((resolve) => {
      const bin = this.getFfmpegBin();
      const base = ['-hide_banner', '-v', 'warning', '-nostats'];
      const toTs = spawn(bin, [...base, '-i', file, '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-f', 'mpegts', 'pipe:1'],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const toFlv = spawn(bin, [...base, '-f', 'mpegts', '-i', 'pipe:0', '-c', 'copy', '-flvflags', 'no_duration_filesize', '-f', 'flv', 'pipe:1'],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
      this.processes.set(task.id, toFlv);
      const ended = new Set();
      let failed = false;
      let sentAll = false;
      let problem = '';
      let tail = '';
      const watch = (data) => {
        tail = (tail + data).slice(-2000);
        if (!problem) problem = tail.split(/\r?\n/).find(line => CHAIN_ERRORS.test(line)) || '';
      };
      const end = (proc, code) => {
        // A program that could not start says "error", then "close": it ends once.
        if (ended.has(proc)) return;
        ended.add(proc);
        if (code !== 0) failed = true;
        if (proc === toFlv) {
          // Stopped before the end of the file, even without an error: the rest was never tested.
          if (!sentAll) failed = true;
          // Nobody reads the first program any more. What it already wrote must still be taken,
          // or its pipe stays open and its end is never announced.
          toTs.stdout.unpipe(toFlv.stdin);
          toTs.stdout.resume();
        }
        // Neither writes a file: nothing is lost by ending the other at once.
        if (failed) for (const other of [toTs, toFlv]) if (!ended.has(other) && other.pid) other.kill('SIGKILL');
        if (ended.size < 2) return;
        if (this.processes.get(task.id) === toFlv) this.processes.delete(task.id);
        const ok = !failed && !problem;
        const message = problem || tail.trim().split(/\r?\n/).pop() || '';
        resolve({ ok, error: ok ? '' : message.replace(/^\[[^\]]*\]\s*/, '').slice(0, 200) });
      };
      for (const proc of [toTs, toFlv]) {
        // Without a process number it never ran; otherwise (a signal refused) "close" still comes.
        proc.on('error', () => { if (!proc.pid) end(proc, -1); });
        proc.on('close', (code) => end(proc, code));
        proc.stderr.on('data', watch);
      }
      // When the second process stops first, the pipe breaks: its exit code tells why.
      toFlv.stdin.on('error', () => {});
      let bytes = 0;
      toTs.stdout.on('data', (data) => { bytes += data.length; onBytes(bytes); });
      toTs.stdout.on('end', () => { sentAll = true; });
      toTs.stdout.pipe(toFlv.stdin);
    });
  }

  /** Compares the decoded pictures of the first seconds, before and after the preparation. */
  async _sameFrames(task, source, target) {
    const hashes = [];
    for (const file of [source, target]) {
      let text = '';
      const { code } = await this._runTwitchTool(task, this.getFfmpegBin(),
        ['-hide_banner', '-v', 'error', '-i', file, '-map', '0:v:0', '-t', '5', '-f', 'framemd5', '-'], (data) => { text += data; });
      if (code !== 0) return false;
      // Last column only: the timestamps before it may be written in another time base.
      hashes.push(text.split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => line.split(',').pop().trim()));
    }
    return hashes[0].length > 0 && hashes[0].join() === hashes[1].join();
  }

  async _pickEncoder(task, source, probe, kbps, maxHeight, check) {
    for (const encoder of rules.ENCODERS) {
      const { code } = await this._runTwitchTool(task, this.getFfmpegBin(),
        rules.encoderTestArguments(source, encoder, probe.video, kbps, maxHeight));
      check();
      this.sendLog(task.id, `Essai de l'encodeur ${encoder.name} : ${code === 0 ? 'fonctionne' : 'indisponible'}.`);
      if (code === 0) return encoder;
    }
    throw new TwitchError('TWITCH_NO_ENCODER');
  }

  _twitchProgress(task, label, done, total, speed = 0, size = '') {
    const now = Date.now();
    const percent = total > 0 ? Math.min(99.9, Math.round((done / total) * 1000) / 10) : 0;
    if (done > 0 && now - (task.twitchProgressAt || 0) < 400) return;
    task.twitchProgressAt = now;
    let eta = '';
    if (speed > 0 && total > done) {
      const left = Math.round((total - done) / speed);
      eta = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60]
        .map(n => String(n).padStart(2, '0')).join(':').replace(/^00:/, '');
    }
    this.sendToWindow('download-progress', { id: task.id, percent, speed: speed > 0 ? `${label} · ${speed.toFixed(1)}x` : label, eta, size });
  }

  /**
   * Turns `source` into a file Twitch accepts, then controls it. Called once yt-dlp has
   * finished, when a paused preparation resumes, or to re-encode an existing file.
   */
  async _prepareForTwitch(task, source) {
    const { id, options } = task;
    const run = Symbol('run');
    task.twitchRun = run;
    task.state = 'preparing';
    const fr = this.language === 'fr';
    const reencode = options.reencode === true || typeof options.reencodeSource === 'string';
    /** A file picked in the history belongs to the user: it is never moved nor deleted. */
    const ownsSource = !options.reencodeSource;
    const check = () => {
      // Pausing, resuming or cancelling all change the state, even when no tool was running.
      if (task.twitchRun !== run || task.state !== 'preparing' || task.finished || this.shuttingDown) throw new Interrupted();
    };
    let work = '';

    try {
      if (!source || !fs.existsSync(source)) throw new TwitchError('TWITCH_SOURCE_MISSING');
      task.twitchSource = source;
      if (ownsSource) {
        task.parts = [source];
        if (this.taskStore) this.taskStore.update(id, { twitchSource: source });
      }
      const probe = await this._probeFile(task, source);
      check();
      const announced = options.reencodeSource ? probe?.duration || 0 : task.twitchDuration || 0;
      const sourceSize = fs.statSync(source).size;

      let report = null;
      let target = '';
      const picture = probe && rules.judge({ probe }).checks[0];
      // Nothing to prepare without sound and a usable picture: say why, and never re-encode on our own.
      if (!probe?.video || !probe.audio || (!reencode && picture.level === 'fail')) {
        if (!probe) throw new TwitchError('INVALID_MEDIA_OUTPUT');
        report = rules.judge({ probe, announced });
      } else {
        target = rules.targetFor(source, { reencoded: reencode, exists: file => fs.existsSync(file) });
        work = `${target}.part`;
        task.parts = ownsSource ? [source, work] : [work];
        const kbps = rules.clampBitrate(this.getSettings().twitchBitrateKbps);
        const estimate = reencode ? probe.video.duration * (kbps + 160) * 125 : sourceSize * 1.02;
        const diskError = this._diskError(path.dirname(target), estimate);
        if (diskError) throw new TwitchError(diskError);

        const total = probe.video.duration || probe.duration;
        let encoder = null;
        let args;
        if (reencode) {
          this._twitchProgress(task, fr ? 'Essai des encodeurs' : 'Testing encoders', 0, total);
          encoder = await this._pickEncoder(task, source, probe, kbps, this._twitchMaxHeight(), check);
          args = rules.reencodeArguments(source, work, probe, encoder, kbps, this._twitchMaxHeight());
        } else {
          args = rules.prepareArguments(source, work, probe.audio);
        }
        const label = reencode ? (fr ? `Réencodage (${encoder.name})` : `Re-encoding (${encoder.name})`)
          : rules.audioIsReady(probe.audio) ? (fr ? 'Nettoyage du fichier' : 'Cleaning the file')
            : (fr ? 'Conversion du son' : 'Converting the sound');
        this.sendLog(id, `${label} : ${path.basename(target)}`);
        this._twitchProgress(task, label, 0, total);
        let last = { seconds: 0, speed: 0 };
        const { code, errors } = await this._runTwitchTool(task, this.getFfmpegBin(), args, (data) => {
          last = rules.readProgress(String(data)) || last;
          this._twitchProgress(task, label, last.seconds, total, last.speed);
        });
        check();
        if (code !== 0) {
          this.sendLog(id, `FFmpeg : ${errors.trim().slice(-600)}`);
          throw new TwitchError(/No space left|ENOSPC|not enough space/i.test(errors) ? 'DISK_FULL' : 'TWITCH_PREPARE_FAILED');
        }
        report = await this._controlForTwitch(task, { source, work, announced, reencoded: reencode, encoder: encoder?.name, check });
      }
      check();

      if (report.state === 'incompatible') {
        // The prepared copy is useless; the download itself is kept, under a name that says what it is.
        removeFile(work);
        let kept = source;
        if (ownsSource) {
          const { dir, name, ext } = path.parse(source);
          const base = path.join(dir, name.replace(/\.source$/i, ''));
          const short = report.checks.some(c => c.id === 'duration' && c.level === 'fail');
          kept = `${base}${short ? '_incomplete' : '_original'}${ext}`;
          for (let n = 2; fs.existsSync(kept); n++) kept = `${base}${short ? '_incomplete' : '_original'}_${n}${ext}`;
          await renameWhenFree(source, kept);
        }
        this._publishTwitchReport(task, report, kept, { keepFile: true });
        const reasons = report.checks.filter(c => c.level === 'fail').map(c => c.id).join(',');
        this._finishTask(id, 'failed', `TWITCH_INCOMPATIBLE|${reasons}`);
        return;
      }

      await renameWhenFree(work, target);
      // A re-encoded picture that still needs a look is not worth losing the original for.
      if (ownsSource && (!reencode || report.state === 'ready')) removeFile(source);
      this._publishTwitchReport(task, report, target, {});
      this.sendLog(id, `Prêt pour Twitch : ${report.state} — ${target}`);
      this._finishTask(id, 'completed');
    } catch (error) {
      // A newer run of the same task owns the working file now.
      if (task.twitchRun !== run || this.shuttingDown) return;
      removeFile(work);
      if (error instanceof Interrupted) {
        if (task.finished) return;
        if (task.isCancelled) { this._finishTask(id, 'cancelled'); return; }
        if (!task.isPaused) return; // Already back in the queue.
        // Paused: the download is whole, only the preparation starts again on resume.
        this._releaseSlot(task);
        if (task.resumeRequested) {
          task.resumeRequested = false;
          this._requeue(task);
        }
        this._processQueue();
        return;
      }
      const code = error.code === 'ENOSPC' ? 'DISK_FULL' : error instanceof TwitchError ? error.code : 'TWITCH_PREPARE_FAILED';
      this.sendLog(id, `Préparation pour Twitch impossible : ${error.message}`);
      // The downloaded original stays on disk: nothing was validated.
      if (this.taskStore && this.taskStore.get(id)) this.taskStore.update(id, { keepFile: true });
      this._finishTask(id, 'failed', code);
    }
  }

  async _controlForTwitch(task, { source, work, announced, reencoded, encoder, check }) {
    const label = this.language === 'fr' ? 'Contrôle du fichier' : 'Checking the file';
    const size = fs.statSync(work).size;
    // Reading the index is quick, the broadcast test reads everything: 0-20 %, then 20-100 %.
    const probe = await this._probeFile(task, work);
    check();
    if (!probe) throw new TwitchError('TWITCH_PREPARE_FAILED');
    const total = probe.video?.duration || 0;
    this._twitchProgress(task, label, 0, 100);
    const scan = await this._scanKeyframes(task, work, seconds => this._twitchProgress(task, label, total ? (seconds / total) * 20 : 1, 100));
    check();
    if (!scan) throw new TwitchError('TWITCH_PREPARE_FAILED');
    const framesIdentical = reencoded ? null : await this._sameFrames(task, source, work);
    check();
    const chain = await this._testChain(task, work, bytes => this._twitchProgress(task, label, 20 + Math.min(1, bytes / (size * 1.05)) * 79, 100));
    check();
    return rules.judge({ probe, scan, announced, chain, framesIdentical, reencoded, encoder });
  }

  _publishTwitchReport(task, report, destination, extra) {
    const { id } = task;
    const size = this._formatFileSize(fs.statSync(destination).size);
    this.destinations.set(id, destination);
    if (this.taskStore) this.taskStore.update(id, { destination, twitchReport: report, size, ...extra });
    this.sendToWindow('download-destination', { id, dest: destination });
    this.sendToWindow('twitch-report', { id, report, size });
  }
}

module.exports = TwitchTasks;
