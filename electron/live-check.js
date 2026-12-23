'use strict';

// Asks yt-dlp whether a channel is live. Three answers, never two: "live", "offline" (the site
// says so) and "unknown" (no network, site down, sign-in asked...). Taking "unknown" for
// "offline" would end the recording of a live that is still on.

const { spawn, execFile } = require('child_process');
const { ytDlpProcess } = require('./js-runtime');
const { trackRun } = require('./yt-dlp-runs');
const { hideSecrets } = require('./private-config');
const { isDownloadLink } = require('./url-router');
const { classifyYtDlpError } = require('./ytdlp-errors');
const { ownGroup, signalTree } = require('./process-tree');
const { winTool } = require('./system-tools');

const LIVE_CHECK_TIMEOUT_MS = 30000;
// At most this many live checks run yt-dlp at once. Every yt-dlp start unpacks itself into a temporary
// folder (_MEI…) and removes it only when it ends normally: a hundred watched channels checked
// together slowed the unpacking past the timeout above, and each check stopped there left its folder.
const LIVE_CHECK_PARALLEL = 4;

const parse = (url) => { try { return new URL(String(url).trim()); } catch (_) { return null; } };
const YOUTUBE_CHANNEL = /^\/(@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/(?:featured|videos|streams|shorts|live|playlists|community|about))?\/?$/i;

/**
 * The address where a channel's live is found. A YouTube channel's own page lists its videos:
 * yt-dlp went through all of them, never found the live, and would have downloaded them all.
 */
function liveAddress(url) {
  const address = parse(url);
  if (!address || !/^(www\.|m\.)?youtube\.com$/i.test(address.hostname)) return url;
  const channel = YOUTUBE_CHANNEL.exec(address.pathname);
  return channel ? `https://www.youtube.com/${channel[1]}/live` : url;
}

/** The same text for every way of writing one channel's address. */
function channelKey(url) {
  const address = parse(liveAddress(url));
  if (!address) return String(url || '');
  const host = address.hostname.toLowerCase().replace(/^(www|m)\./, '');
  return `${host}${address.pathname.toLowerCase().replace(/\/+$/, '')}${address.search}`;
}

/** Runs the given async jobs at most `max` at a time, in the order they were queued. */
function createLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || queue.length === 0) return;
    active += 1;
    const { job, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(job)
      .then(resolve, reject)
      .finally(() => { active -= 1; next(); });
  };
  return (job) => new Promise((resolve, reject) => {
    queue.push({ job, resolve, reject });
    next();
  });
}

const liveCheckSlot = createLimiter(LIVE_CHECK_PARALLEL);

/** Ends a check that takes too long, with the programs it started: yt-dlp.exe runs in two processes. */
function endCheck(proc) {
  if (!proc.pid) { try { proc.kill(); } catch (_) { /* gone */ } return; }
  if (process.platform === 'win32') execFile(winTool('taskkill.exe'), ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else signalTree(proc, 'SIGKILL');
}

/** What yt-dlp's answer means. `liveId` tells one live of a channel from the next. */
function readAnswer(stdout, stderr) {
  const line = stdout.split(/\r?\n/).find(text => /^(True|False|NA|None)\|/.test(text));
  if (line) {
    const [isLive, , ...id] = line.trim().split('|');
    if (isLive === 'True') return { state: 'live', liveId: id.join('|') };
    return { state: 'offline' };
  }
  const { code } = classifyYtDlpError(stderr);
  return code === 'OFFLINE' ? { state: 'offline' } : { state: 'unknown', code };
}

/** @returns {Promise<{state: 'live'|'offline'|'unknown', liveId?: string, code?: string}>} */
function checkLive(ytDlpPath, url, extraArgs = [], spawnFn = spawn) {
  if (!isDownloadLink(url)) return Promise.resolve({ state: 'unknown', code: 'UNSUPPORTED_URL' });
  return new Promise((resolve) => {
    let timer = null;
    let proc;
    let run = { dispose: () => {} };
    const finish = (answer) => { clearTimeout(timer); resolve(answer); };
    try {
      // The proxy among the extra arguments may hold a password: not on the command line.
      // A live whose formats the site keeps back (YouTube's robot check) is still a live.
      run = hideSecrets([liveAddress(url), '--simulate', '--no-playlist', '--playlist-items', '1', '--ignore-no-formats-error',
        '--print', '%(is_live)s|%(live_status)s|%(id)s', '--quiet', '--no-warnings', '--socket-timeout', '15', ...extraArgs]);
      proc = trackRun(spawnFn(ytDlpPath, ...ytDlpProcess(ytDlpPath, run.args, ownGroup({ windowsHide: true }))));
    } catch (_) {
      run.dispose();
      resolve({ state: 'unknown', code: 'UNKNOWN' });
      return;
    }
    let stdout = '';
    let stderr = '';
    timer = setTimeout(() => {
      endCheck(proc);
      finish({ state: 'unknown', code: 'NETWORK' });
    }, LIVE_CHECK_TIMEOUT_MS);
    proc.stdout.on('data', (data) => { stdout += data.toString(); });
    if (proc.stderr) proc.stderr.on('data', (data) => { stderr = (stderr + data.toString()).slice(-4000); });
    proc.on('error', () => { run.dispose(); finish({ state: 'unknown', code: 'UNKNOWN' }); });
    proc.on('close', () => { run.dispose(); finish(readAnswer(stdout, stderr)); });
  });
}

/** checkLive, waiting for a free slot first: the timeout only starts once yt-dlp is started. */
function queuedLiveCheck(ytDlpPath, url, extraArgs = [], spawnFn = spawn) {
  return liveCheckSlot(() => checkLive(ytDlpPath, url, extraArgs, spawnFn));
}

module.exports = { checkLive, queuedLiveCheck, createLimiter, liveAddress, channelKey, LIVE_CHECK_PARALLEL, LIVE_CHECK_TIMEOUT_MS };
