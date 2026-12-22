'use strict';

// electron-builder afterPack hook: runs once the app is laid out, before it is signed.
// macOS: ffmpeg-static only downloaded the ffmpeg of the Mac that ran `npm install`, so an
// Intel build made on Apple Silicon would ship an ffmpeg that cannot run; and ffprobe-static's
// "arm64" ffprobe is an Intel program (it needs Rosetta). Both are replaced by the target's own,
// from the same ffmpeg-static release, pinned by SHA-256; ffprobe keeps only that architecture.
// Linux: ffmpeg and ffprobe come from bin/ffmpeg-linux-x64, with their libraries, in
// resources/ffmpeg (ffmpeg-static's own crash on MPEG-TS: see download-bins.js). Every tool must
// be there, be a Linux program and start.
// Windows builds are left untouched.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

// The ffmpeg-static release that package.json depends on (its "binary-release-tag").
const FFMPEG_RELEASE = 'b6.1.1';
const TOOL_SHA256 = {
  ffmpeg: {
    arm64: 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584',
    x64: 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
  },
  ffprobe: {
    arm64: 'bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64',
    x64: 'fa3add0ce901f7241abe0dfc0155d958fc834aca3f8ce61f87cc712ae669c1e0',
  },
};
const CACHE = path.join(__dirname, '..', 'node_modules', '.cache', 'aval-mac-bin');
const ARCH_NAMES = { 1: 'x64', 3: 'arm64', 4: 'universal' };
const SAFARI_APPEX = path.join(__dirname, '..', 'dist-safari', 'AvalSafari.appex');
const SAFARI_ENTITLEMENTS = path.join(__dirname, '..', 'safari', 'entitlements.plist');

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** ffmpeg or ffprobe for one architecture, downloaded once and checked every time. */
function toolFor(tool, arch) {
  const expected = (TOOL_SHA256[tool] || {})[arch];
  if (!expected) throw new Error(`No ${tool} pinned for macOS ${arch}`);
  const file = path.join(CACHE, `${tool}-darwin-${arch}-${FFMPEG_RELEASE}`);
  if (!fs.existsSync(file) || sha256Of(file) !== expected) {
    fs.mkdirSync(CACHE, { recursive: true });
    const gz = `${file}.gz`;
    const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE}/${tool}-darwin-${arch}.gz`;
    console.log(`  • downloading ${tool} ${FFMPEG_RELEASE} for macOS ${arch}`);
    execFileSync('curl', ['-fsSL', '--retry', '3', '-o', gz, url], { stdio: 'inherit' });
    fs.writeFileSync(file, zlib.gunzipSync(fs.readFileSync(gz)));
    fs.rmSync(gz, { force: true });
    const actual = sha256Of(file);
    if (actual !== expected) {
      fs.rmSync(file, { force: true });
      throw new Error(`${tool} ${arch} SHA-256 mismatch (expected ${expected}, got ${actual})`);
    }
  }
  return file;
}

function prepareMac(appPath, arch) {
  if (arch === 'universal') throw new Error('Universal macOS builds are not supported: build arm64 and x64 apart');
  const unpacked = path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules');

  const ffmpeg = path.join(unpacked, 'ffmpeg-static', 'ffmpeg');
  fs.copyFileSync(toolFor('ffmpeg', arch), ffmpeg);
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
  const ffprobe = path.join(darwin, arch, 'ffprobe');
  fs.mkdirSync(path.dirname(ffprobe), { recursive: true });
  fs.copyFileSync(toolFor('ffprobe', arch), ffprobe);

  // The tools must be there and runnable, or downloads fail on the user's Mac, not here.
  const bin = path.join(appPath, 'Contents', 'Resources', 'bin');
  // yt-dlp is its folder build: the program next to the libraries it loads (_internal).
  if (!fs.existsSync(path.join(bin, 'yt-dlp_macos_dir', '_internal'))) throw new Error('Missing in the macOS build: yt-dlp_macos_dir/_internal');
  for (const tool of [path.join(bin, 'yt-dlp_macos_dir', 'yt-dlp_macos'), path.join(bin, 'aria2c'), ffmpeg, ffprobe]) {
    if (!fs.existsSync(tool)) throw new Error(`Missing in the macOS build: ${path.relative(appPath, tool)}`);
    fs.chmodSync(tool, 0o755);
    const archs = execFileSync('lipo', ['-archs', tool], { encoding: 'utf8' }).trim().split(/\s+/);
    if (!archs.includes(arch === 'x64' ? 'x86_64' : 'arm64')) throw new Error(`${path.basename(tool)} has no ${arch} code (${archs.join(', ')})`);
  }
}

/** True for a Linux (ELF) program: a Windows or macOS file in its place would never start. */
function isElf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    return head.toString('latin1') === '\x7fELF';
  } finally {
    fs.closeSync(fd);
  }
}

/** Linux: yt-dlp, aria2c, ffmpeg and ffprobe for this architecture, runnable. */
function prepareLinux(appOutDir, arch, { run = execFileSync } = {}) {
  if (arch !== 'x64') throw new Error(`Linux ${arch} builds are not supported yet: the bundled aria2c is x86_64`);
  const resources = path.join(appOutDir, 'resources');
  const tools = [
    path.join(resources, 'bin', 'yt-dlp_linux'),
    path.join(resources, 'bin', 'aria2c'),
    path.join(resources, 'ffmpeg', 'bin', 'ffmpeg'),
    path.join(resources, 'ffmpeg', 'bin', 'ffprobe'),
  ];
  for (const tool of tools) {
    const name = path.relative(appOutDir, tool);
    if (!fs.existsSync(tool)) throw new Error(`Missing in the Linux build: ${name}`);
    // ffmpeg-static downloads the ffmpeg of the system that ran npm install: build on Linux.
    if (!isElf(tool)) throw new Error(`${name} is not a Linux program (run the build on Linux)`);
    fs.chmodSync(tool, 0o755);
  }
  // ffmpeg and ffprobe must find their libraries in ffmpeg/lib: they are started once here.
  for (const tool of tools.slice(2)) {
    try {
      run(tool, ['-hide_banner', '-version'], { stdio: 'ignore' });
    } catch (error) {
      throw new Error(`${path.relative(appOutDir, tool)} does not start: ${error.message}`);
    }
  }
}

// Electron's template asks for things Aval never uses: the camera, the microphone, Bluetooth and
// sound recording, and plain-http access for Apple's network classes (Chromium does not need it).
const UNUSED_PLIST_KEYS = ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription', 'NSAppTransportSecurity.NSAllowsArbitraryLoads'];

function trimInfoPlist(appPath) {
  const plist = path.join(appPath, 'Contents', 'Info.plist');
  for (const key of UNUSED_PLIST_KEYS) {
    try { execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist], { stdio: 'ignore' }); } catch { continue; /* not there */ }
    execFileSync('/usr/bin/plutil', ['-remove', key, plist]);
  }
}

/**
 * The identity electron-builder will sign the app with: the same one signs the Safari extension
 * (an app extension must be signed before its app). Ad hoc ('-') for an unsigned test build.
 */
function signingIdentity(env = process.env) {
  if (env.CSC_IDENTITY_AUTO_DISCOVERY === 'false') return '-';
  if (env.CSC_NAME) return env.CSC_NAME.startsWith('Developer ID Application:') ? env.CSC_NAME : `Developer ID Application: ${env.CSC_NAME}`;
  const identities = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  const found = /"(Developer ID Application: [^"]+\(85S9R3PNJT\))"/.exec(identities);
  return found ? found[1] : '-';
}

/** Safari: AvalSafari.appex (scripts/build-safari.js) in Contents/PlugIns, signed for the sandbox. */
function addSafariExtension(appPath, { appex = SAFARI_APPEX, identity = signingIdentity() } = {}) {
  if (!fs.existsSync(path.join(appex, 'Contents', 'Info.plist'))) {
    throw new Error('Missing dist-safari/AvalSafari.appex: run `node scripts/build-safari.js` (the build:mac-* scripts do).');
  }
  const target = path.join(appPath, 'Contents', 'PlugIns', 'AvalSafari.appex');
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  execFileSync('/usr/bin/ditto', [appex, target]);
  const adHoc = identity === '-';
  execFileSync('/usr/bin/codesign', ['--force', '--sign', identity, '--options', 'runtime',
    adHoc ? '--timestamp=none' : '--timestamp', '--entitlements', SAFARI_ENTITLEMENTS, target], { stdio: 'inherit' });
  console.log(`  • Safari extension signed (${adHoc ? 'ad hoc: Safari loads it only with unsigned extensions allowed' : identity})`);
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName === 'linux') return prepareLinux(context.appOutDir, ARCH_NAMES[context.arch] || String(context.arch));
  if (context.electronPlatformName !== 'darwin') return;
  const arch = ARCH_NAMES[context.arch] || String(context.arch);
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  prepareMac(appPath, arch);
  trimInfoPlist(appPath);
  addSafariExtension(appPath);
};

exports.prepareMac = prepareMac;
exports.prepareLinux = prepareLinux;
exports.trimInfoPlist = trimInfoPlist;
exports.addSafariExtension = addSafariExtension;
exports.signingIdentity = signingIdentity;
exports.TOOL_SHA256 = TOOL_SHA256;
