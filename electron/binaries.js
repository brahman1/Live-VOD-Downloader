'use strict';

const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Where the external tools live. Packaged builds ship them in resources/bin;
// yt-dlp and ffmpeg are copied to userData/bin so yt-dlp can update itself.

const isWindows = () => os.platform() === 'win32';
const exe = (name) => (isWindows() ? `${name}.exe` : name);
const unpacked = (p) => p.replace('app.asar', 'app.asar.unpacked');

function ytDlpBinName() {
  if (isWindows()) return 'yt-dlp.exe';
  if (os.platform() === 'darwin') return 'yt-dlp_macos';
  return 'yt-dlp';
}

const userBinDir = () => path.join(app.getPath('userData'), 'bin');
const bundledBinDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(__dirname, '../bin'));
const staticFfmpeg = () => unpacked(require('ffmpeg-static'));
const staticFfprobe = () => unpacked(require('ffprobe-static').path);

function copyIfChanged(source, target) {
  try {
    if (!fs.existsSync(source)) return;
    const targetSize = fs.existsSync(target) ? fs.statSync(target).size : 0;
    if (fs.statSync(source).size !== targetSize) fs.copyFileSync(source, target);
  } catch (_) { /* keep the existing copy */ }
}

/** Copies yt-dlp (once) and ffmpeg/ffprobe (when changed) into userData/bin. */
function ensureBinariesReady() {
  const dir = userBinDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* exists */ }
  const ytDlp = path.join(dir, ytDlpBinName());
  const ffmpeg = path.join(dir, exe('ffmpeg'));
  const ffprobe = path.join(dir, exe('ffprobe'));

  const bundledYtDlp = path.join(bundledBinDir(), ytDlpBinName());
  if (!fs.existsSync(ytDlp) && fs.existsSync(bundledYtDlp)) {
    try { fs.copyFileSync(bundledYtDlp, ytDlp); } catch (_) { /* fall back to the bundled one */ }
  }
  try { copyIfChanged(staticFfmpeg(), ffmpeg); } catch (_) { /* ffmpeg-static missing */ }
  try { copyIfChanged(staticFfprobe(), ffprobe); } catch (_) { /* ffprobe-static missing */ }

  if (!isWindows()) {
    for (const file of [ytDlp, ffmpeg, ffprobe]) {
      try { if (fs.existsSync(file)) fs.chmodSync(file, 0o755); } catch (_) { /* read-only */ }
    }
  }
  return dir;
}

function ytDlpPath() {
  const userCopy = path.join(userBinDir(), ytDlpBinName());
  if (fs.existsSync(userCopy)) return userCopy;
  const bundled = path.join(bundledBinDir(), ytDlpBinName());
  if (!isWindows()) {
    try { fs.chmodSync(bundled, 0o755); } catch (_) { /* read-only */ }
  }
  return bundled;
}

function ffmpegBin() {
  const userCopy = path.join(userBinDir(), exe('ffmpeg'));
  return fs.existsSync(userCopy) ? userCopy : staticFfmpeg();
}

function ffmpegDir() {
  const userCopy = path.join(userBinDir(), exe('ffmpeg'));
  if (fs.existsSync(userCopy)) return userBinDir();
  try {
    return path.dirname(staticFfmpeg());
  } catch (_) {
    return userBinDir();
  }
}

function ffprobeBin() {
  const userCopy = path.join(userBinDir(), exe('ffprobe'));
  return fs.existsSync(userCopy) ? userCopy : staticFfprobe();
}

/** Bundled aria2c (Windows build), else the one on PATH (Homebrew, apt...). */
function aria2Path() {
  const bundled = path.join(bundledBinDir(), exe('aria2c'));
  return fs.existsSync(bundled) ? bundled : exe('aria2c');
}

module.exports = { ensureBinariesReady, ytDlpPath, ffmpegBin, ffmpegDir, ffprobeBin, aria2Path };
