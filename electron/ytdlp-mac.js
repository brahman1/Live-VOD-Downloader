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
//
// Two checks keep a tampered yt-dlp out:
// - SHA2-256SUMS comes from the same release as the zip, so it proves nothing by itself: its
//   signature (SHA2-256SUMS.sig) must be from yt-dlp's own signing key, which is embedded here;
// - what was installed is remembered (a digest of every file, in a file only the user can read)
//   and a downloaded folder is run only while it still matches. This catches a damaged folder or
//   one dropped there; a program already running as the user could rewrite both.
// Windows and Linux are not concerned: they keep yt-dlp's own "-U".

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { verifyDetached } = require('./openpgp-verify');

const DIR_NAME = 'yt-dlp_macos_dir';           // the bundled folder (Resources/bin)
const UPDATE_PREFIX = 'yt-dlp_macos-';         // the downloaded ones (userData/bin)
const EXE = 'yt-dlp_macos';
const VERSION_FILE = 'AVAL-VERSION';
const RELEASES = 'https://github.com/yt-dlp/yt-dlp/releases';
const ZIP = 'yt-dlp_macos.zip';
const VERSION_PATTERN = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;
const SUMS = 'SHA2-256SUMS';
const INSTALLED_FILE = '.yt-dlp-installed.json';    // { version: digest of its folder }
const MAX_SUMS_BYTES = 256 * 1024;

// yt-dlp's release signing key (RSA 4096, public.key in its repository), fingerprint
// AC0C BBE6 848D 6A87 3464 AF4E 57CF 6593 3B5A 7581. `created` is only there so a test can
// compute that fingerprint again.
const YTDLP_SIGNING_KEY = {
  n:
    '9Kxfc4xjwLdLYZbeQtXm83HAFV-zW9b_nqkI5PlhGXUxE1QoN1gDOZ4AK5R3Zv32as1IDvqQGKwetBinoO331A3_ktFxShGXXkS2' +
    'HgGqqioUom1WpQ47zgTs7bt1utOxyxE0AKgO8Ez7iLdlqpqS-tDSHMq9uy8apoHTd5jb2doizvmz9Jykfwvj4BPR-MrcsA2tdszM' +
    'ej5mQp1Tjjrul2RBZnVMcXUPXxQ6nfS3ASmNiwznEmKNbGmNGFomVh7c1aGbtZDs450uRY6v8gRySyJgx-' +
    '6TcR5u7Pz52rq6ZkBbQxa7pLftpYQ56SlJhq_yP9yB6h_1_vZz6EuLoqkOR6W5QfASvuFn6WohIO-' +
    'S577jj32SDymMl2v9AO0KIzMIDqw_PKM0_lQpCpJCfoo12e4BzY5nAWlHSiu3wyBDmCOty8nOkFpBkE4oBX30lF1hwwjvWlzYT93' +
    'o6hVoBjLQlLK25HCZFrlmO6uQEcv9OR20jNyuA1PXqrZ8ZoldVkPJ17iPSYCUEb4eT05J8uS7cas3Jqr1jvU4xwW67NeATxDvX3F' +
    '8Si_whQW81w0r7wIAK3aqpTKJ3EP8onE5Xy-qsyfBChYqlteEDE3QJ-' +
    'krrmU6HVwk4iJ8KE-1o47hTyinb3x9Rj-G56nc058y8QkgyBLX8nz7CF_vRiOyZJP82Y0',
  e: 'AQAB',
  created: 1677455406,
};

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

/**
 * One digest for a whole folder: every file's path, kind, run permission and content, and where
 * each link points. Links are never followed.
 */
function folderDigest(dir) {
  const lines = [];
  const walk = (relative) => {
    for (const entry of fs.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      const full = path.join(dir, name);
      if (entry.isSymbolicLink()) lines.push(`l ${name} ${fs.readlinkSync(full)}`);
      else if (entry.isDirectory()) { lines.push(`d ${name}`); walk(name); }
      else if (entry.isFile()) {
        const runs = fs.statSync(full).mode & 0o111 ? 'x' : '-';
        lines.push(`f ${name} ${runs} ${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`);
      } else throw new Error(`unexpected entry ${name}`);
    }
  };
  walk('');
  return crypto.createHash('sha256').update(lines.sort().join('\n')).digest('hex');
}

function readInstalled(userBinDir) {
  try {
    const known = JSON.parse(fs.readFileSync(path.join(userBinDir, INSTALLED_FILE), 'utf8'));
    return known && typeof known === 'object' && !Array.isArray(known) ? known : {};
  } catch (_) {
    return {};
  }
}

/** Remembers a folder Aval just installed (its version file must be there). */
function remember(userBinDir, dir) {
  const version = readVersion(dir);
  if (!version) throw new Error('no version to remember');
  const known = readInstalled(userBinDir);
  // Only the versions still on disk are kept.
  for (const other of Object.keys(known)) {
    if (!fs.existsSync(path.join(userBinDir, `${UPDATE_PREFIX}${other}`))) delete known[other];
  }
  known[version] = folderDigest(dir);
  const file = path.join(userBinDir, INSTALLED_FILE);
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, JSON.stringify(known), { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
  checked.delete(dir);
}

// Hashing a folder (about 80 MB) takes a moment: it is done once per run and per folder, then
// again only if the program file itself changed (a cheap look before every start).
const checked = new Map();
const programStamp = (dir) => {
  const stat = fs.lstatSync(path.join(dir, EXE));
  return stat.isFile() ? `${stat.ino}:${stat.size}:${stat.mtimeMs}` : null;
};

/** True while a downloaded folder is still what Aval installed. */
function isInstalled(userBinDir, dir) {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false;
    const stamp = programStamp(dir);
    if (!stamp) return false;
    const before = checked.get(dir);
    if (before && before.stamp === stamp) return before.ok;
    const expected = readInstalled(userBinDir)[readVersion(dir)];
    const ok = typeof expected === 'string' && /^[0-9a-f]{64}$/.test(expected) && folderDigest(dir) === expected;
    checked.set(dir, { stamp, ok });
    return ok;
  } catch (_) {
    return false;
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
    if (!name.startsWith(UPDATE_PREFIX)) continue;
    const dir = path.join(userBinDir, name);
    // A real folder, named after its version, and still what Aval installed.
    if (name === `${UPDATE_PREFIX}${readVersion(dir)}` && isInstalled(userBinDir, dir)) add(dir, false);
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

async function smallFile(fetchFn, url, name) {
  const res = await fetchFn(url, { headers: { 'User-Agent': 'Aval-App' } });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_SUMS_BYTES) throw new Error(`${name}: unexpected size`);
  return bytes;
}

/** The SHA-256 yt-dlp publishes for its macOS zip in that release, once its signature is checked. */
async function expectedHash(fetchFn, version, signingKey = YTDLP_SIGNING_KEY) {
  const base = `${RELEASES}/download/${version}/${SUMS}`;
  const [sums, signature] = await Promise.all([smallFile(fetchFn, base, SUMS), smallFile(fetchFn, `${base}.sig`, `${SUMS}.sig`)]);
  if (!verifyDetached(sums, signature, signingKey)) throw new Error(`${SUMS} is not signed by yt-dlp`);
  const line = sums.toString('utf8').split('\n').find((l) => l.trim().split(/\s+/)[1] === ZIP);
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
function update({ bundledBinDir, userBinDir, fetchFn = globalThis.fetch, isIdle = () => false, log = () => {}, unzip, runExe = run, signingKey = YTDLP_SIGNING_KEY } = {}) {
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
      const hash = await expectedHash(fetchFn, latest, signingKey);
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
        remember(userBinDir, target);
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

module.exports = { DIR_NAME, UPDATE_PREFIX, EXE, VERSION_FILE, INSTALLED_FILE, YTDLP_SIGNING_KEY, folderDigest, remember, isInstalled, compareVersions, readVersion, candidates, current, pruneOld, latestVersion, expectedHash, update };
