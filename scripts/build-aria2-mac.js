'use strict';

// aria2c for macOS. aria2 publishes no macOS build, and a Homebrew copy depends on libraries
// that a Mac without Homebrew does not have. This builds it from the official source, pinned
// by version and SHA-256 (a different archive is rejected), with only what macOS itself
// provides: Apple's TLS (Security.framework), zlib and libxml2. The result is one universal
// file (Apple Silicon + Intel) in bin/aria2c, shipped in the app like aria2c.exe on Windows.
//
// Needs the Xcode command line tools (clang, make). Takes a few minutes; run once:
//   node scripts/build-aria2-mac.js

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ARIA2 = {
  version: '1.37.0',
  url: 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0.tar.xz',
  // Same value as Homebrew's aria2 formula.
  sha256: '60a420ad7085eb616cb6e2bdf0a7206d68ff3d37fb5a956dc44242eb2f79b66b',
};
const ARCHES = { arm64: 'aarch64-apple-darwin', x86_64: 'x86_64-apple-darwin' };
// Oldest macOS the app supports (Electron 45 needs macOS 12).
const MACOS_MIN = '12.0';
const BIN = path.join(__dirname, '..', 'bin', 'aria2c');

const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', ...options });
const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function buildOne(source, work, arch, sdk) {
  const dir = path.join(work, arch);
  fs.mkdirSync(dir);
  run('tar', ['-xf', source, '-C', dir]);
  const src = path.join(dir, `aria2-${ARIA2.version}`);
  // Only the system's tools: no Homebrew or Anaconda library may slip into the build.
  const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: os.homedir(), MACOSX_DEPLOYMENT_TARGET: MACOS_MIN };
  const host = ARCHES[arch];
  run('./configure', [
    `--host=${host}`, `--build=${ARCHES[os.arch() === 'arm64' ? 'arm64' : 'x86_64']}`,
    `CC=clang -arch ${arch}`, `CXX=clang++ -arch ${arch}`,
    '--with-appletls', '--without-openssl', '--without-gnutls', '--without-libnettle', '--without-libgmp',
    '--without-libgcrypt', '--without-libssh2', '--without-libcares', '--without-libexpat', '--without-sqlite3',
    '--with-libxml2', `LIBXML2_CFLAGS=-I${sdk}/usr/include/libxml2`, 'LIBXML2_LIBS=-lxml2',
    'ZLIB_CFLAGS=', 'ZLIB_LIBS=-lz', '--disable-nls',
  ], { cwd: src, env, stdio: ['ignore', 'ignore', 'inherit'] });
  run('make', [`-j${os.cpus().length}`], { cwd: src, env, stdio: ['ignore', 'ignore', 'inherit'] });
  return path.join(src, 'src', 'aria2c');
}

async function buildAria2Mac({ force = false } = {}) {
  if (process.platform !== 'darwin') throw new Error('aria2c for macOS is built on a Mac');
  if (!force && fs.existsSync(BIN)) {
    console.log('aria2c (macOS) already exists. Skipping.');
    return BIN;
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aria2-mac-'));
  try {
    const source = path.join(work, `aria2-${ARIA2.version}.tar.xz`);
    console.log(`Downloading aria2 ${ARIA2.version} source...`);
    run('curl', ['-fsSL', '--retry', '3', '-o', source, ARIA2.url]);
    const actual = sha256Of(source);
    if (actual !== ARIA2.sha256) throw new Error(`aria2 source SHA-256 mismatch (expected ${ARIA2.sha256}, got ${actual})`);
    const sdk = execFileSync('xcrun', ['--show-sdk-path'], { encoding: 'utf8' }).trim();
    const builds = Object.keys(ARCHES).map((arch) => {
      console.log(`Building aria2c for ${arch}...`);
      return buildOne(source, work, arch, sdk);
    });
    fs.mkdirSync(path.dirname(BIN), { recursive: true });
    run('lipo', ['-create', ...builds, '-output', BIN]);
    fs.chmodSync(BIN, 0o755);
    console.log(`Done: bin/aria2c ${ARIA2.version} (universal)`);
    return BIN;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  buildAria2Mac({ force: process.argv.includes('--force') }).catch((error) => {
    console.error(`[CRITICAL] aria2c for macOS could not be built: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { buildAria2Mac, ARIA2 };
