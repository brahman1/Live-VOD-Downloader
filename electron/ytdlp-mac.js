'use strict';

// macOS: yt-dlp is its folder build ("onedir"), a program next to its libraries. The single-file
// build unpacked about 60 MB into a new temporary folder at every start, and the Mac's malware
// scan (XProtect) checked them every time: about 10 s per start, 40 s while channels were being
// checked. The folder build is checked once, then starts in a fraction of a second.
//
// That build cannot update itself ("yt-dlp -U" refuses), so Aval does it: it downloads yt-dlp's
// yt-dlp_macos.zip, checks it against the release's SHA2-256SUMS, unpacks it into
// userData/bin/yt-dlp_macos-<version>/ and uses the newest version it has. Older folders are
// removed only while no yt-dlp runs: a download may still be using one.
// Windows and Linux are not concerned: they keep yt-dlp's own "-U".

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const DIR_NAME = 'yt-dlp_macos_dir';           // the bundled folder (Resources/bin)
const UPDATE_PREFIX = 'yt-dlp_macos-';         // the downloaded ones (userData/bin)
const EXE = 'yt-dlp_macos';
const VERSION_FILE = 'AVAL-VERSION';
const RELEASES = 'https://github.com/yt-dlp/yt-dlp/releases';
const ZIP = 'yt-dlp_macos.zip';
const VERSION_PATTERN = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;

/** -1, 0 or 1 for yt-dlp versions such as 2026.12.12 and 2026.12.12.1. */
function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

function readVersion(dir) {
  try {
    const version = fs.readFileSync(path.join(dir, VERSION_FILE), 'utf8').trim();
    return VERSION_PATTERN.test(version) ? version : null;
  } catch (_) {
    return null;
  }
}

/** Every usable yt-dlp folder: the bundled one and those Aval downloaded, newest first. */
function candidates(bundledBinDir, userBinDir) {
  const found = [];
  const add = (dir, bundled) => {
    const version = readVersion(dir);
    if (version && fs.existsSync(path.join(dir, EXE))) found.push({ dir, exe: path.join(dir, EXE), version, bundled });
  };
  add(path.join(bundledBinDir, DIR_NAME), true);
  let names = [];
  try { names = fs.readdirSync(userBinDir); } catch (_) { /* no folder yet */ }
  for (const name of names) {
    if (name.startsWith(UPDATE_PREFIX)) add(path.join(userBinDir, name), false);
  }
  // Newest first; on a tie the bundled one, signed with the app.
  return found.sort((x, y) => compareVersions(y.version, x.version) || (y.bundled - x.bundled));
}

/** The yt-dlp to run, or null when there is none (then the caller uses its old path). */
function current(bundledBinDir, userBinDir) {
  return candidates(bundledBinDir, userBinDir)[0] || null;
}

/** Removes downloaded folders other than the one in use. Only call it while no yt-dlp runs. */
function pruneOld(bundledBinDir, userBinDir) {
  const inUse = current(bundledBinDir, userBinDir);
  let names = [];
  try { names = fs.readdirSync(userBinDir); } catch (_) { return 0; }
  let removed = 0;
  for (const name of names) {
    const dir = path.join(userBinDir, name);
    const stale = name.startsWith(UPDATE_PREFIX) || name.startsWith('.yt-dlp-update-');
    if (!stale || (inUse && dir === inUse.dir)) continue;
    try {
      if (fs.lstatSync(dir).isSymbolicLink()) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      removed += 1;
    } catch (_) { /* in use or read-only: next time */ }
  }
  return removed;
}

/** The latest release's version, from the redirect of the "latest" page (no API quota). */
async function latestVersion(fetchFn) {
  const res = await fetchFn(`${RELEASES}/latest`, { method: 'HEAD', redirect: 'manual', headers: { 'User-Agent': 'Aval-App' } });
  const location = (res.headers && res.headers.get && res.headers.get('location')) || '';
  const tag = decodeURIComponent((location.match(/\/releases\/tag\/([^/?#]+)/) || [])[1] || '');
  if (!VERSION_PATTERN.test(tag)) throw new Error('the latest yt-dlp version could not be read');
  return tag;
}

/** The SHA-256 yt-dlp publishes for its macOS zip in that release. */
async function expectedHash(fetchFn, version) {
  const res = await fetchFn(`${RELEASES}/download/${version}/SHA2-256SUMS`, { headers: { 'User-Agent': 'Aval-App' } });
  if (!res.ok) throw new Error(`SHA2-256SUMS: HTTP ${res.status}`);
  const line = (await res.text()).split('\n').find((l) => l.trim().endsWith(`  ${ZIP}`) || l.trim().split(/\s+/)[1] === ZIP);
  const hash = line && line.trim().split(/\s+/)[0].toLowerCase();
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`no SHA-256 for ${ZIP} in ${version}`);
  return hash;
}

async function downloadTo(fetchFn, url, file) {
  const res = await fetchFn(url, { headers: { 'User-Agent': 'Aval-App' } });
  if (!res.ok || !res.body) throw new Error(`${ZIP}: HTTP ${res.status}`);
  const hash = crypto.createHash('sha256');
  const source = Readable.fromWeb(res.body);
  source.on('data', (chunk) => hash.update(chunk));
  await pipeline(source, fs.createWriteStream(file));
  return hash.digest('hex');
}

function run(file, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, encoding: 'utf8' }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
  });
}

let pending = null;

/**
 * Brings yt-dlp up to date. Never throws: returns { updated, version, error? }.
 * isIdle() says no yt-dlp runs, so older folders can go.
 */
function update({ bundledBinDir, userBinDir, fetchFn = globalThis.fetch, isIdle = () => false, log = () => {}, unzip, runExe = run } = {}) {
  if (pending) return pending;
  pending = (async () => {
    const before = current(bundledBinDir, userBinDir);
    const version = before ? before.version : null;
    try {
      if (isIdle()) pruneOld(bundledBinDir, userBinDir);
      const latest = await latestVersion(fetchFn);
      if (version && compareVersions(latest, version) <= 0) {
        log(`yt-dlp ${version} is up to date`);
        return { updated: false, version };
      }
      log(`yt-dlp: downloading ${latest}${version ? ` (installed: ${version})` : ''}`);
      const hash = await expectedHash(fetchFn, latest);
      fs.mkdirSync(userBinDir, { recursive: true });
      const work = fs.mkdtempSync(path.join(userBinDir, '.yt-dlp-update-'));
      try {
        const zip = path.join(work, ZIP);
        const actual = await downloadTo(fetchFn, `${RELEASES}/download/${latest}/${ZIP}`, zip);
        if (actual !== hash) throw new Error(`${ZIP} SHA-256 mismatch (expected ${hash}, got ${actual})`);
        const unpacked = path.join(work, 'x');
        fs.mkdirSync(unpacked);
        await (unzip || ((z, d) => run('/usr/bin/ditto', ['-x', '-k', z, d], 300000)))(zip, unpacked);
        // Its first start is the slow one (the Mac checks the new files): it happens here, not in a download.
        const reported = (await runExe(path.join(unpacked, EXE), ['--ignore-config', '--version'], 180000)).split(/\s/)[0];
        if (reported !== latest) throw new Error(`the new yt-dlp reports ${reported}, not ${latest}`);
        fs.writeFileSync(path.join(unpacked, VERSION_FILE), `${latest}\n`);
        const target = path.join(userBinDir, `${UPDATE_PREFIX}${latest}`);
        fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(unpacked, target);
      } finally {
        fs.rmSync(work, { recursive: true, force: true });
      }
      if (isIdle()) pruneOld(bundledBinDir, userBinDir);
      log(`yt-dlp updated to ${latest}`);
      return { updated: true, version: latest };
    } catch (error) {
      log(`yt-dlp update failed: ${error.message}`);
      return { updated: false, version, error: error.message };
    }
  })().finally(() => { pending = null; });
  return pending;
}

module.exports = { DIR_NAME, UPDATE_PREFIX, EXE, VERSION_FILE, compareVersions, readVersion, candidates, current, pruneOld, latestVersion, expectedHash, update };
