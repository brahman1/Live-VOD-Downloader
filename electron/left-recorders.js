'use strict';

// After a forced close (a crash, a power cut, the process killed), the yt-dlp and FFmpeg that
// Aval had started can outlive it: on macOS and Linux they run in a process group of their own
// (process-tree.js), on Windows a child is not ended with its parent. They kept writing the
// file while the next start saw "still being written", gave the recording up as failed and
// could neither show nor stop it. So each download remembers the process it started, and the
// next start ends what is left of it before it touches the file.

const { execFile } = require('child_process');
const { winTool } = require('./system-tools');
const { insistOnStop } = require('./process-tree');

/** Longest wait for the programs to end by themselves once asked; they are then ended for good. */
const LONGEST_WAIT_MS = 15 * 60 * 1000;

/**
 * Every process this user can see: its number, its parent's, its group's (macOS, Linux) and
 * its command line. An empty list when the system cannot be asked: nothing is then touched.
 */
function listProcesses({ platform = process.platform, run = execFile } = {}) {
  return new Promise((resolve) => {
    if (platform === 'win32') {
      const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;'
        + 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress';
      run(winTool('WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 30000 }, (error, stdout) => {
          if (error) { resolve([]); return; }
          try {
            const parsed = JSON.parse(String(stdout));
            resolve((Array.isArray(parsed) ? parsed : [parsed]).map(item => ({
              pid: Number(item.ProcessId), ppid: Number(item.ParentProcessId), pgid: null, command: String(item.CommandLine || ''),
            })).filter(item => Number.isInteger(item.pid) && item.pid > 0));
          } catch (_) { resolve([]); }
        });
      return;
    }
    // -ww: the whole command line, however long (a live's file name sits at its end).
    run('ps', ['-Awwo', 'pid=,ppid=,pgid=,command='], { maxBuffer: 64 * 1024 * 1024, timeout: 30000 }, (error, stdout) => {
      if (error) { resolve([]); return; }
      resolve(String(stdout).split('\n').map((line) => {
        const found = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
        return found ? { pid: Number(found[1]), ppid: Number(found[2]), pgid: Number(found[3]), command: found[4] } : null;
      }).filter(Boolean));
    });
  });
}

/**
 * The processes a download left behind, among those running now.
 *
 * A process number is reused by the system over time, so the number alone proves nothing: a
 * process counts only if its command line names one of Aval's own programs (`programs`: its
 * yt-dlp, its FFmpeg). Naming one of the download's files (`files`) is never enough by
 * itself: a video player showing the recording does too.
 *
 * macOS, Linux: the group yt-dlp was started in, as long as one member is Aval's.
 * Windows: yt-dlp and what it started, each one Aval's; plus Aval's FFmpeg writing one of the
 * files (an FFmpeg whose yt-dlp already ended is no longer anyone's child).
 *
 * @param {{pid:number, ppid:number, pgid:number|null, command:string}[]} processes
 * @param {{ pid?: number, programs?: string[], files?: string[] }} left
 * @returns {{ pids: number[], group: number|null }} `group`: the process group to signal as one
 */
function leftBehind(processes, { pid, programs = [], files = [] } = {}, { platform = process.platform, self = process.pid } = {}) {
  // Windows: neither the case nor the direction of the slashes tells two paths apart.
  const fold = (value) => (platform === 'win32' ? String(value).toLowerCase().replace(/\//g, '\\') : String(value));
  const marks = (list) => list.filter(item => typeof item === 'string' && item.length > 3).map(fold);
  const programMarks = marks(programs);
  const fileMarks = marks(files);
  const names = (process, list) => list.some(mark => fold(process.command).includes(mark));
  const isOurs = (process) => names(process, programMarks);
  const writesFile = (process) => isOurs(process) && names(process, fileMarks);
  const others = processes.filter(process => process.pid !== self);
  const known = Number.isInteger(pid) && pid > 1;

  if (platform !== 'win32') {
    const group = known ? others.filter(process => process.pgid === pid) : [];
    if (group.some(isOurs)) return { pids: group.map(process => process.pid), group: pid };
    // No number kept (a recording begun by an older version): Aval's FFmpeg writing the file.
    return { pids: others.filter(writesFile).map(process => process.pid), group: null };
  }

  const found = new Set();
  const take = (parent) => {
    for (const process of others) {
      if (process.ppid !== parent || found.has(process.pid) || !isOurs(process)) continue;
      found.add(process.pid);
      take(process.pid);
    }
  };
  if (known) {
    const first = others.find(process => process.pid === pid);
    if (first && isOurs(first)) found.add(pid);
    // Its children are looked for even when it has ended: they keep its number as their parent's.
    take(pid);
  }
  for (const process of others) if (writesFile(process)) found.add(process.pid);
  return { pids: [...found], group: null };
}

/** True while a process with this number exists. */
function isRunning(pid, kill = process.kill.bind(process)) {
  try { kill(pid, 0); return true; } catch (error) { return error && error.code === 'EPERM'; }
}

/**
 * Ends the processes left behind and resolves once none of them runs.
 *
 * macOS, Linux: asked with SIGINT, like a normal stop, so that yt-dlp and FFmpeg close the
 * file themselves; the request is followed up while nothing is written any more (see
 * insistOnStop). Windows: ended at once, as a normal stop does there; the partial file stays.
 *
 * @param {{ pids: number[], group: number|null }} left
 * @param {object} options
 * @param {() => string} options.activity a signature of the download's files
 * @returns {Promise<boolean>} false when a process is still there at the end
 */
function stopLeftBehind({ pids, group }, { activity = () => '', platform = process.platform, kill = process.kill.bind(process), run = execFile,
  lookEveryMs = 500, longestWaitMs = LONGEST_WAIT_MS, patienceMs = 8000 } = {}) {
  return new Promise((resolve) => {
    const anyLeft = () => pids.some(pid => isRunning(pid, kill));
    if (!pids.length || !anyLeft()) { resolve(true); return; }
    const signal = (name) => {
      if (group) { try { kill(-group, name); return; } catch (_) { /* the group is gone: each one below */ } }
      for (const pid of pids) { try { kill(pid, name); } catch (_) { /* already ended */ } }
    };
    let callOff = () => {};
    if (platform === 'win32') {
      for (const pid of pids) run(winTool('taskkill.exe'), ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      signal('SIGINT');
      callOff = insistOnStop({ pid: group || pids[0] }, { isClosed: () => !anyLeft(), activity, patienceMs, signal: (_, name) => signal(name) });
    }
    // Windows ends them at once: there is nothing to wait for beyond a moment.
    const longest = platform === 'win32' ? Math.min(longestWaitMs, 30000) : longestWaitMs;
    const started = Date.now();
    let forced = false;
    const timer = setInterval(() => {
      if (!anyLeft()) { clearInterval(timer); callOff(); resolve(true); return; }
      const waited = Date.now() - started;
      if (!forced && waited > longest) {
        forced = true;
        if (platform !== 'win32') signal('SIGKILL');
      } else if (waited > longest + 10000) {
        clearInterval(timer); callOff(); resolve(false);
      }
    }, lookEveryMs);
  });
}

module.exports = { listProcesses, leftBehind, stopLeftBehind, isRunning, LONGEST_WAIT_MS };
