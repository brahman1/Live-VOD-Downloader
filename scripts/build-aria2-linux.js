'use strict';

// aria2c for Linux. aria2 publishes no Linux build, and the one a distribution ships depends
// on that distribution's libraries. This builds one static file from the official source,
// pinned by version and SHA-256 (a different archive is rejected), in an Alpine container:
// it then runs on any x86_64 Linux (Ubuntu, Debian, Fedora, Arch...) without anything else.
// The certificates each system trusts are passed at run time (see aria2-engine.js).
//
// Needs Docker (any system). Takes a few minutes; run once:
//   node scripts/build-aria2-linux.js

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ARIA2 = {
  version: '1.37.0',
  url: 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0.tar.xz',
  // Same archive as the macOS build (and Homebrew's aria2 formula).
  sha256: '60a420ad7085eb616cb6e2bdf0a7206d68ff3d37fb5a956dc44242eb2f79b66b',
};
// OpenSSL is built here too: Alpine's static one loads its "legacy" part (which aria2 asks for)
// as a separate module, which a single static file cannot do. Built with no-module, it is inside.
const OPENSSL = {
  version: '3.0.16',
  url: 'https://github.com/openssl/openssl/releases/download/openssl-3.0.16/openssl-3.0.16.tar.gz',
  // As published next to the archive (openssl-3.0.16.tar.gz.sha256).
  sha256: '57e03c50feab5d31b152af2b764f10379aecd8ee92f16c985983ce4a99f7ef86',
};
const IMAGE = 'alpine:3.20';
const BIN = path.join(__dirname, '..', 'bin', 'aria2c-linux-x64');

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// Everything aria2 needs for HTTP(S), FTP, torrents (OpenSSL), DNS (c-ares) and metalinks (expat),
// linked in statically.
const BUILD = [
  'set -e',
  'apk add --no-cache build-base perl pkgconf linux-headers zlib-dev zlib-static c-ares-dev c-ares-static expat-dev expat-static >/dev/null',
  'cd /work',
  `tar -xf openssl-${OPENSSL.version}.tar.gz`,
  `cd openssl-${OPENSSL.version}`,
  './Configure linux-x86_64 no-shared no-module no-tests --prefix=/opt/ssl --libdir=lib --openssldir=/etc/ssl >/dev/null',
  'make -j"$(nproc)" >/dev/null',
  'make install_sw >/dev/null',
  'cd /work',
  `tar -xf aria2-${ARIA2.version}.tar.xz`,
  `cd aria2-${ARIA2.version}`,
  'PKG_CONFIG_PATH=/opt/ssl/lib/pkgconfig ./configure ARIA2_STATIC=yes --with-openssl --without-gnutls --with-libcares --with-libexpat --without-libxml2'
    + ' --without-sqlite3 --without-libssh2 --disable-nls --with-ca-bundle=/etc/ssl/certs/ca-certificates.crt >/dev/null',
  'make -j"$(nproc)" >/dev/null',
  'strip src/aria2c',
  'cp src/aria2c /work/aria2c',
].join(' && ');

async function buildAria2Linux({ force = false } = {}) {
  if (!force && fs.existsSync(BIN)) {
    console.log('aria2c (Linux) already exists. Skipping.');
    return BIN;
  }
  try {
    execFileSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'ignore' });
  } catch {
    throw new Error('Docker is needed to build aria2c for Linux (and must be running).');
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aria2-linux-'));
  try {
    const source = path.join(work, `aria2-${ARIA2.version}.tar.xz`);
    console.log(`Downloading aria2 ${ARIA2.version} source...`);
    execFileSync('curl', ['-L', '--fail', '--silent', '--show-error', '-o', source, ARIA2.url], { stdio: 'inherit' });
    const actual = sha256Of(source);
    if (actual !== ARIA2.sha256) throw new Error(`aria2 source SHA-256 mismatch (expected ${ARIA2.sha256}, got ${actual})`);
    const ssl = path.join(work, `openssl-${OPENSSL.version}.tar.gz`);
    console.log(`Downloading OpenSSL ${OPENSSL.version} source...`);
    execFileSync('curl', ['-L', '--fail', '--silent', '--show-error', '-o', ssl, OPENSSL.url], { stdio: 'inherit' });
    const sslActual = sha256Of(ssl);
    if (sslActual !== OPENSSL.sha256) throw new Error(`OpenSSL source SHA-256 mismatch (expected ${OPENSSL.sha256}, got ${sslActual})`);

    console.log('Building a static aria2c in Docker (a few minutes)...');
    execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${work}:/work`, IMAGE, 'sh', '-c', BUILD], { stdio: 'inherit' });

    const built = path.join(work, 'aria2c');
    // A static file: it must not ask for any shared library.
    const head = fs.readFileSync(built).subarray(0, 4).toString('latin1');
    if (head !== '\x7fELF') throw new Error('The build did not produce a Linux program');
    fs.mkdirSync(path.dirname(BIN), { recursive: true });
    fs.copyFileSync(built, BIN);
    fs.chmodSync(BIN, 0o755);
    console.log(`Done: ${path.relative(process.cwd(), BIN)} (aria2 ${ARIA2.version}, static)`);
    return BIN;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { buildAria2Linux, ARIA2, OPENSSL, BIN };

if (require.main === module) {
  buildAria2Linux({ force: process.argv.includes('--force') }).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
