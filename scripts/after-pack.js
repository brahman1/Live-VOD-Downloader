'use strict';

// electron-builder afterPack hook: runs once the app is laid out, before it is signed.
// macOS: ffmpeg-static only downloaded the ffmpeg of the Mac that ran `npm install`, so an
// Intel build made on Apple Silicon would ship an ffmpeg that cannot run. The right one for
// the target is put in place (pinned by SHA-256), and ffprobe keeps only that architecture.
// Windows and Linux builds are left untouched.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

// The ffmpeg-static release that package.json depends on (its "binary-release-tag").
const FFMPEG_RELEASE = 'b6.1.1';
const FFMPEG_SHA256 = {
  arm64: 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584',
  x64: 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
};
const CACHE = path.join(__dirname, '..', 'node_modules', '.cache', 'aval-mac-bin');
const ARCH_NAMES = { 1: 'x64', 3: 'arm64', 4: 'universal' };

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** The ffmpeg for one architecture, downloaded once and checked every time. */
function ffmpegFor(arch) {
  const expected = FFMPEG_SHA256[arch];
  if (!expected) throw new Error(`No ffmpeg pinned for macOS ${arch}`);
  const file = path.join(CACHE, `ffmpeg-darwin-${arch}-${FFMPEG_RELEASE}`);
  if (!fs.existsSync(file) || sha256Of(file) !== expected) {
    fs.mkdirSync(CACHE, { recursive: true });
    const gz = `${file}.gz`;
    const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE}/ffmpeg-darwin-${arch}.gz`;
    console.log(`  • downloading ffmpeg ${FFMPEG_RELEASE} for macOS ${arch}`);
    execFileSync('curl', ['-fsSL', '--retry', '3', '-o', gz, url], { stdio: 'inherit' });
    fs.writeFileSync(file, zlib.gunzipSync(fs.readFileSync(gz)));
    fs.rmSync(gz, { force: true });
    const actual = sha256Of(file);
    if (actual !== expected) {
      fs.rmSync(file, { force: true });
      throw new Error(`ffmpeg ${arch} SHA-256 mismatch (expected ${expected}, got ${actual})`);
    }
  }
  return file;
}

function prepareMac(appPath, arch) {
  if (arch === 'universal') throw new Error('Universal macOS builds are not supported: build arm64 and x64 apart');
  const unpacked = path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules');

  const ffmpeg = path.join(unpacked, 'ffmpeg-static', 'ffmpeg');
  fs.copyFileSync(ffmpegFor(arch), ffmpeg);
  fs.chmodSync(ffmpeg, 0o755);

  // ffprobe-static ships every system's binary: keep this Mac's.
  const probes = path.join(unpacked, 'ffprobe-static', 'bin');
  for (const system of fs.existsSync(probes) ? fs.readdirSync(probes) : []) {
    if (system !== 'darwin') fs.rmSync(path.join(probes, system), { recursive: true, force: true });
  }
  const darwin = path.join(probes, 'darwin');
  for (const other of fs.existsSync(darwin) ? fs.readdirSync(darwin) : []) {
    if (other !== arch) fs.rmSync(path.join(darwin, other), { recursive: true, force: true });
  }

  // The tools must be there and runnable, or downloads fail on the user's Mac, not here.
  const bin = path.join(appPath, 'Contents', 'Resources', 'bin');
  for (const tool of [path.join(bin, 'yt-dlp_macos'), path.join(bin, 'aria2c'), ffmpeg, path.join(darwin, arch, 'ffprobe')]) {
    if (!fs.existsSync(tool)) throw new Error(`Missing in the macOS build: ${path.relative(appPath, tool)}`);
    fs.chmodSync(tool, 0o755);
    const archs = execFileSync('lipo', ['-archs', tool], { encoding: 'utf8' }).trim().split(/\s+/);
    if (!archs.includes(arch === 'x64' ? 'x86_64' : 'arm64')) throw new Error(`${path.basename(tool)} has no ${arch} code (${archs.join(', ')})`);
  }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const arch = ARCH_NAMES[context.arch] || String(context.arch);
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  prepareMac(appPath, arch);
};

exports.prepareMac = prepareMac;
exports.FFMPEG_SHA256 = FFMPEG_SHA256;
