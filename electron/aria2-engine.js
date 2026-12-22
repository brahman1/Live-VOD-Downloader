'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const net = require('net');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CONNECTIONS_PER_DOWNLOAD = 16;
const STATUS_KEYS = [
  'gid', 'status', 'totalLength', 'completedLength', 'downloadSpeed', 'connections',
  'numPieces', 'pieceLength', 'bitfield', 'errorCode', 'errorMessage', 'files', 'dir',
  'followedBy', 'bittorrent', 'numSeeders',
];
const FINAL_STATUSES = new Set(['complete', 'error', 'removed']);
// aria2 only speaks HTTP(S)/FTP proxies. A SOCKS proxy cannot be honoured, and
// silently bypassing the user's proxy would leak their real address.
const SUPPORTED_PROXY = /^https?:\/\//i;

// Linux: the bundled aria2c is one static file built on Alpine, which looks for the trusted
// certificates where Alpine keeps them. Each distribution keeps them elsewhere, so the one
// this computer has is passed explicitly (without it every HTTPS download fails).
const LINUX_CA_BUNDLES = [
  '/etc/ssl/certs/ca-certificates.crt', // Debian, Ubuntu, Mint, Arch, Gentoo
  '/etc/pki/tls/certs/ca-bundle.crt', // Fedora, RHEL
  '/etc/ssl/ca-bundle.pem', // openSUSE
  '/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem', // newer Fedora layout
  '/etc/ssl/cert.pem', // Alpine, Void
];

/** The `--ca-certificate` option aria2 needs on this system, if any. */
function caCertificateArgs(platform = process.platform, exists = fs.existsSync) {
  if (platform !== 'linux') return [];
  const bundle = LINUX_CA_BUNDLES.find(file => exists(file));
  return bundle ? [`--ca-certificate=${bundle}`] : [];
}

class Aria2Error extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
function formatBytes(bytes) {
  let value = Number(bytes) || 0;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 2)}${UNITS[unit]}`;
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`;
}

/**
 * Turns aria2's piece bitfield (hex, most significant bit = piece 0) into a
 * fixed number of buckets holding the completed fraction (0..1) of each slice
 * of the file. This is what the IDM-like segment bar draws.
 */
function bitfieldToBuckets(hex, numPieces, buckets = 48) {
  const pieces = Number(numPieces) || 0;
  if (!hex || pieces <= 0) return [];
  const count = Math.min(buckets, pieces);
  const has = (index) => {
    const nibble = Number.parseInt(hex[index >> 2], 16);
    return Number.isFinite(nibble) && ((nibble >> (3 - (index & 3))) & 1) === 1;
  };
  const out = [];
  for (let b = 0; b < count; b++) {
    const start = Math.floor((b * pieces) / count);
    const end = Math.floor(((b + 1) * pieces) / count);
    let done = 0;
    for (let i = start; i < end; i++) if (has(i)) done++;
    out.push(Math.round((done / Math.max(1, end - start)) * 100) / 100);
  }
  return out;
}

/** Maps an aria2 status object to the progress fields the app already uses. */
function downloadOptions({ dir, out, headers = [], connections = CONNECTIONS_PER_DOWNLOAD, checksum, pause, plainFile, fresh } = {}) {
  const options = {
    split: String(connections),
    'max-connection-per-server': String(connections),
  };
  if (dir) options.dir = dir;
  if (out) options.out = out;
  if (headers.length) options.header = headers;
  // aria2 verifies the file after download and fails with code 32 on mismatch.
  if (checksum) options.checksum = checksum;
  // Added paused: a local .torrent waits for the user's choice of files.
  if (pause) options.pause = 'true';
  // A plain file stays a plain file: aria2 would otherwise switch to BitTorrent when the
  // server answers with a torrent's content type, reaching peers around the user's proxy.
  if (plainFile) {
    options['follow-torrent'] = 'false';
    options['follow-metalink'] = 'false';
  }
  // A new download never writes into a file that is already there: without --continue,
  // aria2 renames the new one (a partial download keeps its .aria2 file and still resumes).
  if (fresh) options.continue = 'false';
  return options;
}

/** Where a download lands: the folder for a multi-file torrent, else its first file. */
function destinationOf(status) {
  const files = Array.isArray(status.files) ? status.files : [];
  const name = status.bittorrent && status.bittorrent.info && status.bittorrent.info.name;
  if (name && status.dir && files.length > 1) return path.join(status.dir, name);
  return (files[0] && files[0].path) || '';
}

function toProgress(status) {
  const total = Number(status.totalLength) || 0;
  const done = Number(status.completedLength) || 0;
  const speed = Number(status.downloadSpeed) || 0;
  return {
    percent: total > 0 ? Math.min(100, Math.round((done / total) * 1000) / 10) : 0,
    speed: `${formatBytes(speed)}/s`,
    eta: speed > 0 && total > done ? formatEta((total - done) / speed) : '',
    size: total > 0 ? formatBytes(total) : formatBytes(done),
    connections: Number(status.connections) || 0,
    segments: bitfieldToBuckets(status.bitfield, status.numPieces),
    destination: destinationOf(status),
    seeders: Number(status.numSeeders) || 0,
    isTorrent: Boolean(status.bittorrent),
  };
}

/** Global aria2 options derived from the app settings. */
function globalOptionsFromSettings(settings) {
  const options = {
    'max-overall-download-limit': settings.speedLimitKBps > 0 ? `${settings.speedLimitKBps}K` : '0',
    'all-proxy': '',
  };
  if (settings.proxy) {
    if (!SUPPORTED_PROXY.test(settings.proxy)) {
      throw new Aria2Error('ARIA2_PROXY_UNSUPPORTED', 'aria2 supports HTTP(S) proxies only');
    }
    options['all-proxy'] = settings.proxy;
  }
  return options;
}

/**
 * Runs one aria2c process in RPC mode and tracks the downloads it was given.
 * Emits `status` (aria2 status object) for every tracked download on each poll
 * and `exit` when the process stops.
 */
/** A new folder only this user can open (mkdtemp makes it 0700), for aria2's settings file. */
function privateConfDir(dataDir) {
  const base = dataDir || os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'aria2-rpc-'));
}

class Aria2Engine extends EventEmitter {
  constructor({ binPath, dataDir = '', spawnFn = spawn, fetchFn = globalThis.fetch, pollMs = 1000, log = () => {} }) {
    super();
    this.binPath = binPath;
    this.dataDir = dataDir;
    this.spawnFn = spawnFn;
    this.fetchFn = fetchFn;
    this.pollMs = pollMs;
    this.log = log;
    this.proc = null;
    this.startPromise = null;
    this.tracked = new Set();
    this.pollTimer = null;
    this.seq = 0;
  }

  isRunning() {
    return Boolean(this.proc) && this.ready === true;
  }

  start(globalOptions = {}) {
    if (!this.startPromise) {
      this.startPromise = this._start(globalOptions).catch((error) => {
        this.startPromise = null;
        throw error;
      });
    }
    return this.startPromise;
  }

  async _start(globalOptions) {
    const port = await freePort();
    this.secret = crypto.randomBytes(16).toString('hex');
    this.url = `http://127.0.0.1:${port}/jsonrpc`;
    // The secret goes in a file only this user can read: on Mac and Linux any account can
    // read a process's command line, and the secret lets a caller make aria2 write files.
    // Naming the file also keeps aria2 from reading a ~/.aria2/aria2.conf.
    const confDir = privateConfDir(this.dataDir);
    const confPath = path.join(confDir, 'aria2.conf');
    fs.writeFileSync(confPath, `rpc-secret=${this.secret}\n`, { mode: 0o600, flag: 'wx' });
    const forgetConf = () => { try { fs.rmSync(confDir, { recursive: true, force: true }); } catch { /* gone */ } };
    const args = [
      `--conf-path=${confPath}`,
      '--enable-rpc',
      '--rpc-listen-all=false',
      `--rpc-listen-port=${port}`,
      '--continue=true',
      '--auto-file-renaming=true',
      '--allow-overwrite=false',
      // A torrent (or checksummed file) already on disk is verified and completed instead of
      // failing with "file exists, but a control file does not".
      '--check-integrity=true',
      `--max-connection-per-server=${CONNECTIONS_PER_DOWNLOAD}`,
      `--split=${CONNECTIONS_PER_DOWNLOAD}`,
      '--min-split-size=1M',
      // The app's own queue decides what runs; aria2 never holds work back.
      '--max-concurrent-downloads=16',
      '--file-allocation=none',
      '--max-tries=5',
      '--retry-wait=3',
      '--auto-save-interval=5',
      '--disk-cache=32M',
      '--summary-interval=0',
      '--console-log-level=warn',
      `--stop-with-process=${process.pid}`,
      // Torrents and metalinks: fetch the description in memory, download what it
      // lists, and stop sharing as soon as the files are complete (no seeding).
      '--follow-torrent=mem',
      '--follow-metalink=mem',
      '--seed-time=0',
      '--bt-save-metadata=false',
      // The files a torrent (or metalink) lists are added paused, so the user can pick them.
      '--pause-metadata=true',
      ...caCertificateArgs(),
    ];
    if (this.dataDir) {
      args.push(`--dht-file-path=${path.join(this.dataDir, 'aria2-dht.dat')}`);
      args.push(`--dht-file-path6=${path.join(this.dataDir, 'aria2-dht6.dat')}`);
    }
    for (const [key, value] of Object.entries(globalOptions)) {
      if (value !== '' && value !== undefined) args.push(`--${key}=${value}`);
    }

    await new Promise((resolve, reject) => {
      let settled = false;
      const proc = this.spawnFn(this.binPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.proc = proc;
      proc.on('error', (error) => {
        this.proc = null;
        if (!settled) {
          settled = true;
          reject(new Aria2Error(error.code === 'ENOENT' ? 'ARIA2_MISSING' : 'ARIA2_START_FAILED', error.message));
        }
      });
      proc.on('exit', (code) => {
        this.proc = null;
        this.ready = false;
        this.startPromise = null;
        this._stopPolling();
        this.emit('exit', code);
      });
      proc.stderr?.on('data', (data) => this.log(`[aria2] ${data.toString().trim()}`));
      proc.stdout?.on('data', (data) => this.log(`[aria2] ${data.toString().trim()}`));
      this._waitReady().then(() => {
        forgetConf();
        if (!settled) { settled = true; resolve(); }
      }, (error) => {
        forgetConf();
        if (!settled) { settled = true; reject(error); }
      });
    });
    this.ready = true;
    this._startPolling();
  }

  async _waitReady(attempts = 50, delayMs = 100) {
    let lastError;
    for (let i = 0; i < attempts; i++) {
      if (!this.proc) throw lastError || new Aria2Error('ARIA2_START_FAILED', 'aria2c exited during startup');
      try {
        await this.call('aria2.getVersion');
        return;
      } catch (error) {
        lastError = error;
        await new Promise(r => setTimeout(r, delayMs));
      }
    }
    throw new Aria2Error('ARIA2_START_FAILED', `aria2c RPC not reachable: ${lastError?.message || 'timeout'}`);
  }

  call(method, ...params) {
    return this._rpc(method, [`token:${this.secret}`, ...params]);
  }

  /** Raw JSON-RPC call. system.multicall must not get a token: each inner call carries its own. */
  async _rpc(method, params) {
    const response = await this.fetchFn(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: String(++this.seq), method, params }),
    });
    const payload = await response.json();
    if (payload.error) throw new Aria2Error(`ARIA2_RPC_${payload.error.code}`, payload.error.message);
    return payload.result;
  }

  /** Adds a download and returns its gid. */
  async add(uri, opts = {}) {
    const gid = await this.call('aria2.addUri', [uri], downloadOptions(opts));
    this.tracked.add(gid);
    return gid;
  }

  /** Adds a local .torrent or .metalink/.meta4 file and returns its (first) gid. */
  async addTorrent(filePath, opts = {}) {
    const content = (await fs.promises.readFile(filePath)).toString('base64');
    const isMetalink = /\.(metalink|meta4)$/i.test(filePath);
    const result = isMetalink
      ? await this.call('aria2.addMetalink', content, downloadOptions(opts))
      : await this.call('aria2.addTorrent', content, [], downloadOptions(opts));
    // addMetalink returns one gid per file; a multi-file metalink is followed through its first file.
    const gids = Array.isArray(result) ? result : [result];
    for (const gid of gids) this.tracked.add(gid);
    return gids[0];
  }

  /** The files of a download: [{ index, path, length, selected }]. */
  async getFiles(gid) {
    const files = await this.call('aria2.getFiles', gid);
    return files.map(file => ({
      index: Number(file.index),
      path: file.path || (file.uris && file.uris[0] && file.uris[0].uri) || '',
      length: Number(file.length) || 0,
      selected: file.selected === 'true',
    }));
  }

  /** Downloads only these files (1-based aria2 indexes) of a torrent. */
  selectFiles(gid, indexes) {
    return this.call('aria2.changeOption', gid, { 'select-file': indexes.join(',') });
  }

  /** Moves a paused download that has not started writing (a torrent waiting for its file choice). */
  async changeDir(gid, dir) {
    return this.call('aria2.changeOption', gid, { dir });
  }

  async tellStatus(gid, keys) {
    return this.call('aria2.tellStatus', gid, keys);
  }

  /** Follows a download aria2 started by itself (torrent after its metadata). */
  track(gid) {
    this.tracked.add(gid);
  }

  pause(gid) {
    return this.call('aria2.forcePause', gid);
  }

  unpause(gid) {
    return this.call('aria2.unpause', gid);
  }

  /** Stops a download (partial file and .aria2 control file stay on disk). */
  async remove(gid) {
    this.tracked.delete(gid);
    if (!this.isRunning()) return;
    try { await this.call('aria2.forceRemove', gid); } catch (_) { /* already finished */ }
    // Wait until aria2 has released the file before callers touch it.
    for (let i = 0; i < 20; i++) {
      try {
        const { status } = await this.call('aria2.tellStatus', gid, ['status']);
        if (FINAL_STATUSES.has(status)) break;
      } catch (_) {
        break;
      }
      await new Promise(r => setTimeout(r, 100));
    }
    try { await this.call('aria2.removeDownloadResult', gid); } catch (_) { /* not in results */ }
  }

  has(gid) {
    return this.tracked.has(gid);
  }

  setGlobalOptions(options) {
    if (!this.isRunning()) return Promise.resolve();
    return this.call('aria2.changeGlobalOption', options);
  }

  _startPolling() {
    this._stopPolling();
    this.pollTimer = setInterval(() => { this.poll().catch(() => {}); }, this.pollMs);
  }

  _stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  /** Fetches the status of every tracked download in one RPC round trip. */
  async poll() {
    if (!this.isRunning() || this.tracked.size === 0 || this.polling) return;
    this.polling = true;
    try {
      const gids = [...this.tracked];
      const calls = gids.map(gid => ({ methodName: 'aria2.tellStatus', params: [`token:${this.secret}`, gid, STATUS_KEYS] }));
      const results = await this._rpc('system.multicall', [calls]);
      results.forEach((entry, index) => {
        const gid = gids[index];
        if (!Array.isArray(entry)) {
          // aria2 forgot this gid (e.g. result purged): stop tracking it.
          this.tracked.delete(gid);
          return;
        }
        const status = entry[0];
        if (FINAL_STATUSES.has(status.status)) this.tracked.delete(gid);
        this.emit('status', status);
      });
    } finally {
      this.polling = false;
    }
  }

  /** Synchronous stop for app shutdown; aria2 keeps .aria2 files for resume. */
  stop() {
    this._stopPolling();
    if (this.proc) {
      try { this.proc.kill(); } catch (_) { /* already gone */ }
    }
    this.proc = null;
    this.ready = false;
    this.startPromise = null;
  }
}

module.exports = {
  Aria2Engine,
  destinationOf,
  Aria2Error,
  bitfieldToBuckets,
  toProgress,
  formatBytes,
  formatEta,
  globalOptionsFromSettings,
  CONNECTIONS_PER_DOWNLOAD,
  caCertificateArgs,
};
