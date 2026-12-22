'use strict';

// Windows and Linux: yt-dlp runs from userData/bin, a folder the account can write to, and is
// replaced there by newer versions. Two things keep that file the real yt-dlp:
//
// - Aval updates it itself (not "yt-dlp -U"): it takes the release's SHA2-256SUMS, checks its
//   OpenPGP signature against yt-dlp's key written below, and only then trusts the SHA-256 in it.
//   yt-dlp's own update checks the file against a hash that comes from the same place as the file.
// - Before yt-dlp is used, at every start of the app, the file is checked: it is either the one
//   shipped with Aval, or one whose hash is in a SHA2-256SUMS signed by yt-dlp and kept next to
//   it. Anything else is removed and the shipped one is used again.
//
// macOS has its own way (ytdlp-mac.js): yt-dlp is a folder there.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { verifyDetached, packets } = require('./openpgp-verify');

// yt-dlp's release signing key (public.key in its repository): RSA 4096, created 1677455406,
// fingerprint AC0C BBE6 848D 6A87 3464 AF4E 57CF 6593 3B5A 7581.
const YTDLP_SIGNING_KEY = {
  n: [
    '9Kxfc4xjwLdLYZbeQtXm83HAFV-zW9b_nqkI5PlhGXUxE1QoN1gDOZ4AK5R3Zv32as1IDvqQGKwetBinoO331A3_ktFxShGXXkS2',
    'HgGqqioUom1WpQ47zgTs7bt1utOxyxE0AKgO8Ez7iLdlqpqS-tDSHMq9uy8apoHTd5jb2doizvmz9Jykfwvj4BPR-MrcsA2tdszM',
    'ej5mQp1Tjjrul2RBZnVMcXUPXxQ6nfS3ASmNiwznEmKNbGmNGFomVh7c1aGbtZDs450uRY6v8gRySyJgx-6TcR5u7Pz52rq6ZkBb',
    'Qxa7pLftpYQ56SlJhq_yP9yB6h_1_vZz6EuLoqkOR6W5QfASvuFn6WohIO-S577jj32SDymMl2v9AO0KIzMIDqw_PKM0_lQpCpJC',
    'foo12e4BzY5nAWlHSiu3wyBDmCOty8nOkFpBkE4oBX30lF1hwwjvWlzYT93o6hVoBjLQlLK25HCZFrlmO6uQEcv9OR20jNyuA1PX',
    'qrZ8ZoldVkPJ17iPSYCUEb4eT05J8uS7cas3Jqr1jvU4xwW67NeATxDvX3F8Si_whQW81w0r7wIAK3aqpTKJ3EP8onE5Xy-qsyfB',
    'ChYqlteEDE3QJ-krrmU6HVwk4iJ8KE-1o47hTyinb3x9Rj-G56nc058y8QkgyBLX8nz7CF_vRiOyZJP82Y0',
  ].join(''),
  e: 'AQAB',
};

// The yt-dlp shipped with Aval (scripts/download-bins.js reads the version from here), and when
// its SHA2-256SUMS was signed: a signed list older than that is an old release put back.
const PINNED = { version: '2026.12.12', signedAt: 1797120954 };

const RELEASES = 'https://github.com/yt-dlp/yt-dlp/releases';
const SUMS = 'SHA2-256SUMS';
const VERSION_PATTERN = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;
const MAX_LIST = 256 * 1024;
const MAX_PROGRAM = 300 * 1024 * 1024;
const HEADERS = { 'User-Agent': 'Aval-App' };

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

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sidecars = (file) => ({ sums: `${file}.${SUMS}`, sig: `${file}.${SUMS}.sig`, version: `${file}.version` });

/** When a signature says it was made (seconds), read from the part the signature covers; 0 if absent. */
function signedAt(signature) {
  try {
    for (const { tag, body } of packets(signature)) {
      if (tag !== 2 || body[0] !== 4) continue;
      const end = 6 + body.readUInt16BE(4);
      let at = 6;
      while (at < end) {
        let length = body[at++];
        if (length >= 192 && length < 255) length = ((length - 192) << 8) + body[at++] + 192;
        else if (length === 255) { length = body.readUInt32BE(at); at += 4; }
        if (length < 1 || at + length > end) break;
        if ((body[at] & 0x7f) === 2 && length === 5) return body.readUInt32BE(at + 1);
        at += length;
      }
    }
  } catch (_) { /* not a signature */ }
  return 0;
}

/**
 * The hashes of a SHA2-256SUMS that yt-dlp signed, by file name; null when it is not signed by
 * yt-dlp, or is older than the release shipped with Aval.
 */
function signedHashes(sums, signature, { key = YTDLP_SIGNING_KEY, notBefore = PINNED.signedAt } = {}) {
  if (!Buffer.isBuffer(sums) || !Buffer.isBuffer(signature) || !verifyDetached(sums, signature, key)) return null;
  if (signedAt(signature) < notBefore) return null;
  const hashes = new Map();
  for (const line of sums.toString('utf8').split('\n')) {
    const [hash, name] = line.trim().split(/\s+/);
    if (name && /^[0-9a-f]{64}$/i.test(hash || '')) hashes.set(name.replace(/^\*/, ''), hash.toLowerCase());
  }
  return hashes;
}

/** Whether the installed file is a yt-dlp to run: 'shipped', 'signed', or null. */
function trustOf(file, { name = path.basename(file), bundledFile, key, notBefore } = {}) {
  let hash;
  try { hash = sha256Of(file); } catch (_) { return null; }
  try { if (bundledFile && sha256Of(bundledFile) === hash) return 'shipped'; } catch (_) { /* no shipped copy */ }
  try {
    const { sums, sig } = sidecars(file);
    const hashes = signedHashes(fs.readFileSync(sums), fs.readFileSync(sig), { key, notBefore });
    if (hashes && hashes.get(name) === hash) return 'signed';
  } catch (_) { /* no signed list next to it */ }
  return null;
}

const removeAll = (...files) => { for (const file of files) { try { fs.rmSync(file, { force: true }); } catch (_) { /* in use */ } } };

/**
 * Makes sure the yt-dlp in userData/bin is a real one before it is used: a file that is neither
 * the shipped one nor a signed release is replaced by the shipped one.
 * @returns {'shipped'|'signed'|'replaced'|'refused'|'unchecked'} 'refused': it could be neither
 *   removed nor replaced, and must not be run.
 */
function ensureTrusted(file, { name = path.basename(file), bundledFile, key, notBefore, log = () => {} } = {}) {
  const extra = sidecars(file);
  // Nothing to compare it with or to put in its place (a run from the source folder).
  if (!bundledFile || !fs.existsSync(bundledFile)) return 'unchecked';
  if (fs.existsSync(file)) {
    const trust = trustOf(file, { name, bundledFile, key, notBefore });
    if (trust === 'signed') return trust;
    removeAll(extra.sums, extra.sig, extra.version);
    if (trust === 'shipped') return trust;
    log(`${name} is neither the one shipped with Aval nor a release signed by yt-dlp: replaced by the shipped one`);
    // A running program cannot be deleted on Windows, but it can be moved aside.
    try { fs.rmSync(file, { force: true }); } catch (_) { try { fs.renameSync(file, `${file}.refused-${Date.now()}`); } catch (__) { /* stays */ } }
  }
  if (fs.existsSync(file)) return 'refused';
  try {
    fs.copyFileSync(bundledFile, file);
    return 'replaced';
  } catch (_) {
    return 'refused'; // no copy: the shipped one is run where it is
  }
}

/** The version installed: the one written with a signed update, else the shipped one. */
function installedVersion(file) {
  try {
    const version = fs.readFileSync(sidecars(file).version, 'utf8').trim();
    if (VERSION_PATTERN.test(version) && compareVersions(version, PINNED.version) > 0) return version;
  } catch (_) { /* shipped */ }
  return PINNED.version;
}

/** The latest release's version, from the redirect of the "latest" page (no API quota). */
async function latestVersion(fetchFn) {
  const res = await fetchFn(`${RELEASES}/latest`, { method: 'HEAD', redirect: 'manual', headers: HEADERS });
  const location = (res.headers && res.headers.get && res.headers.get('location')) || '';
  const tag = decodeURIComponent((location.match(/\/releases\/tag\/([^/?#]+)/) || [])[1] || '');
  if (!VERSION_PATTERN.test(tag)) throw new Error('the latest yt-dlp version could not be read');
  return tag;
}

async function fetchSmall(fetchFn, url) {
  const res = await fetchFn(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${url.split('/').pop()}: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_LIST) throw new Error(`${url.split('/').pop()} is too large`);
  return data;
}

async function downloadTo(fetchFn, url, file) {
  const res = await fetchFn(url, { headers: HEADERS });
  if (!res.ok || !res.body) throw new Error(`${url.split('/').pop()}: HTTP ${res.status}`);
  const hash = crypto.createHash('sha256');
  let size = 0;
  const source = Readable.fromWeb(res.body);
  source.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_PROGRAM) source.destroy(new Error('the download is too large'));
    hash.update(chunk);
  });
  await pipeline(source, fs.createWriteStream(file, { mode: 0o755 }));
  return hash.digest('hex');
}

function run(file, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, encoding: 'utf8', windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
  });
}

/** Removes what earlier updates left (a replaced program still running could not be deleted). */
function pruneOld(file) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return; }
  for (const name of names) {
    if (name.startsWith(`${base}.old-`) || name.startsWith(`${base}.refused-`) || name.startsWith('.yt-dlp-update-')) {
      try { fs.rmSync(path.join(dir, name), { recursive: true, force: true }); } catch (_) { /* still running: next time */ }
    }
  }
}

let pending = null;

/**
 * Brings the yt-dlp in userData/bin up to date. Never throws: returns { updated, version, error? }.
 * @param {object} options
 * @param {string} options.file the installed yt-dlp (userData/bin/yt-dlp.exe)
 * @param {string} [options.name] its name in yt-dlp's releases (yt-dlp.exe, yt-dlp_linux...)
 * @param {() => boolean} [options.isIdle] true when no yt-dlp runs (leftovers can go)
 */
function update({ file, name = path.basename(file), fetchFn = globalThis.fetch, isIdle = () => false, log = () => {}, runExe = run, key, notBefore } = {}) {
  if (pending) return pending;
  pending = (async () => {
    const version = installedVersion(file);
    try {
      if (isIdle()) pruneOld(file);
      const latest = await latestVersion(fetchFn);
      if (compareVersions(latest, version) <= 0) {
        log(`yt-dlp ${version} is up to date`);
        return { updated: false, version };
      }
      log(`yt-dlp: downloading ${latest} (installed: ${version})`);
      const base = `${RELEASES}/download/${latest}`;
      const sums = await fetchSmall(fetchFn, `${base}/${SUMS}`);
      const signature = await fetchSmall(fetchFn, `${base}/${SUMS}.sig`);
      const hashes = signedHashes(sums, signature, { key, notBefore });
      if (!hashes) throw new Error(`${SUMS} is not signed by yt-dlp`);
      const expected = hashes.get(name);
      if (!expected) throw new Error(`no SHA-256 for ${name} in ${latest}`);

      const work = fs.mkdtempSync(path.join(path.dirname(file), '.yt-dlp-update-'));
      try {
        const fresh = path.join(work, name);
        const actual = await downloadTo(fetchFn, `${base}/${name}`, fresh);
        if (actual !== expected) throw new Error(`${name} SHA-256 mismatch (expected ${expected}, got ${actual})`);
        // It is yt-dlp's own file now, so it can be run: an older release offered as "latest" stops here.
        const reported = (await runExe(fresh, ['--ignore-config', '--version'], 180000)).split(/\s/)[0];
        if (reported !== latest) throw new Error(`the new yt-dlp reports ${reported}, not ${latest}`);

        const extra = sidecars(file);
        // The file in place may be running: it is moved aside (deleted later), never overwritten.
        try { if (fs.existsSync(file)) fs.renameSync(file, `${file}.old-${Date.now()}`); } catch (_) { /* replaced below */ }
        fs.renameSync(fresh, file);
        fs.writeFileSync(extra.sums, sums);
        fs.writeFileSync(extra.sig, signature);
        fs.writeFileSync(extra.version, `${latest}\n`);
      } finally {
        fs.rmSync(work, { recursive: true, force: true });
      }
      if (isIdle()) pruneOld(file);
      log(`yt-dlp updated to ${latest}`);
      return { updated: true, version: latest };
    } catch (error) {
      log(`yt-dlp update failed: ${error.message}`);
      return { updated: false, version, error: error.message };
    }
  })().finally(() => { pending = null; });
  return pending;
}

module.exports = { YTDLP_SIGNING_KEY, PINNED, compareVersions, signedAt, signedHashes, trustOf, ensureTrusted, installedVersion, latestVersion, update, pruneOld };
