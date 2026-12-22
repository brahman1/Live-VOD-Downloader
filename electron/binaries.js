'use strict';

const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ytDlpMac = require('./ytdlp-mac');
const ytDlpUpdate = require('./ytdlp-update');

// Where the external tools live. Packaged builds ship them in resources/bin;
// yt-dlp and ffmpeg are copied to userData/bin so yt-dlp can update itself. macOS: yt-dlp is its
// folder build, run where it is and updated by Aval into userData/bin (see ytdlp-mac.js).

const isWindows = () => os.platform() === 'win32';
const exe = (name) => (isWindows() ? `${name}.exe` : name);
const unpacked = (p) => p.replace('app.asar', 'app.asar.unpacked');

function ytDlpBinName(platform = os.platform(), arch = os.arch()) {
  if (platform === 'win32') return 'yt-dlp.exe';
  if (platform === 'darwin') return 'yt-dlp_macos';
  // Linux: yt-dlp's standalone builds. The plain "yt-dlp" file needs Python on the computer.
  if (platform === 'linux') return arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  return 'yt-dlp';
}

const userBinDir = () => path.join(app.getPath('userData'), 'bin');
const bundledBinDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(__dirname, '../bin'));
const staticFfmpeg = () => unpacked(require('ffmpeg-static'));
const staticFfprobe = () => unpacked(require('ffprobe-static').path);

// Linux: ffmpeg and ffprobe come with their own libraries (ffmpeg/lib next to ffmpeg/bin, found
// through their RPATH), so they are used where they are: a copy without its libraries would not
// start. ffmpeg-static's Linux build is not used (it crashes on MPEG-TS, see download-bins.js).
const linuxFfmpegHome = () => (app.isPackaged ? path.join(process.resourcesPath, 'ffmpeg') : path.join(__dirname, '../bin/ffmpeg-linux-x64'));
function linuxFfmpeg(tool) {
  if (os.platform() !== 'linux') return null;
  const file = path.join(linuxFfmpegHome(), 'bin', tool);
  return fs.existsSync(file) ? file : null;
}

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// The copies in userData/bin are in a folder the account can write to: one that is not, byte for
// byte, the program shipped with Aval is replaced by it before it is used.
function copyIfChanged(source, target) {
  try {
    if (!fs.existsSync(source)) return;
    if (!fs.existsSync(target) || fs.statSync(source).size !== fs.statSync(target).size || sha256Of(source) !== sha256Of(target)) {
      fs.copyFileSync(source, target);
    }
  } catch (_) { /* keep the existing copy */ }
}

// Checked once per run of the app, and again after each update Aval makes (see ytdlp-update.js).
let ytDlpChecked = false;
let ytDlpRefused = false;

/** Copies yt-dlp (once) and ffmpeg/ffprobe (when changed) into userData/bin. */
function ensureBinariesReady() {
  const dir = userBinDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* exists */ }
  const ytDlp = path.join(dir, ytDlpBinName());
  const ffmpeg = path.join(dir, exe('ffmpeg'));
  const ffprobe = path.join(dir, exe('ffprobe'));

  const bundledYtDlp = path.join(bundledBinDir(), ytDlpBinName());
  if (macFolderBuild()) {
    // macOS runs yt-dlp's folder build where it is (see ytdlp-mac.js): the single-file copy
    // earlier versions made here is no longer used.
    try { if (fs.lstatSync(ytDlp).isFile()) fs.rmSync(ytDlp, { force: true }); } catch (_) { /* none */ }
  } else if (!ytDlpChecked) {
    ytDlpChecked = true;
    // The shipped yt-dlp, or a release signed by yt-dlp that Aval installed: nothing else runs.
    const state = ytDlpUpdate.ensureTrusted(ytDlp, { name: ytDlpBinName(), bundledFile: bundledYtDlp, log: (line) => console.warn(`[Engines] ${line}`) });
    ytDlpRefused = state === 'refused';
  }
  if (!linuxFfmpeg('ffmpeg')) {
    try { copyIfChanged(staticFfmpeg(), ffmpeg); } catch (_) { /* ffmpeg-static missing */ }
    try { copyIfChanged(staticFfprobe(), ffprobe); } catch (_) { /* ffprobe-static missing */ }
  }

  if (!isWindows()) {
    for (const file of [ytDlp, ffmpeg, ffprobe]) {
      try { if (fs.existsSync(file)) fs.chmodSync(file, 0o755); } catch (_) { /* read-only */ }
    }
  }
  return dir;
}

/** macOS: the newest yt-dlp folder build (bundled or downloaded by Aval), else null. */
function macFolderBuild() {
  if (os.platform() !== 'darwin') return null;
  return ytDlpMac.current(bundledBinDir(), userBinDir());
}

function ytDlpPath() {
  const mac = macFolderBuild();
  if (mac) return mac.exe;
  const userCopy = path.join(userBinDir(), ytDlpBinName());
  if (!ytDlpRefused && fs.existsSync(userCopy)) return userCopy;
  const bundled = path.join(bundledBinDir(), ytDlpBinName());
  if (!isWindows()) {
    try { fs.chmodSync(bundled, 0o755); } catch (_) { /* read-only */ }
  }
  return bundled;
}

function ffmpegBin() {
  const linux = linuxFfmpeg('ffmpeg');
  if (linux) return linux;
  const userCopy = path.join(userBinDir(), exe('ffmpeg'));
  return fs.existsSync(userCopy) ? userCopy : staticFfmpeg();
}

/** The folder with both ffmpeg and ffprobe, for yt-dlp's --ffmpeg-location. */
function ffmpegDir() {
  const linux = linuxFfmpeg('ffmpeg');
  if (linux) return path.dirname(linux);
  const userCopy = path.join(userBinDir(), exe('ffmpeg'));
  if (fs.existsSync(userCopy)) return userBinDir();
  try {
    return path.dirname(staticFfmpeg());
  } catch (_) {
    return userBinDir();
  }
}

function ffprobeBin() {
  const linux = linuxFfmpeg('ffprobe');
  if (linux) return linux;
  const userCopy = path.join(userBinDir(), exe('ffprobe'));
  return fs.existsSync(userCopy) ? userCopy : staticFfprobe();
}

/** Bundled aria2c (every release ships one), else the one on PATH (Homebrew, apt...). */
function aria2Path() {
  // Linux packages ship it as bin/aria2c; in the source folder it is bin/aria2c-linux-x64
  // (bin/aria2c is the macOS build there).
  const name = os.platform() === 'linux' && !app.isPackaged ? 'aria2c-linux-x64' : exe('aria2c');
  const bundled = path.join(bundledBinDir(), name);
  return fs.existsSync(bundled) ? bundled : exe('aria2c');
}

module.exports = { ensureBinariesReady, ytDlpPath, macFolderBuild, userBinDir, bundledBinDir, ffmpegBin, ffmpegDir, ffprobeBin, aria2Path, ytDlpBinName };
