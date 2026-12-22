const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const https = require('https');

const BINS_DIR = path.join(__dirname, '../bin');
if (!fs.existsSync(BINS_DIR)) {
  fs.mkdirSync(BINS_DIR, { recursive: true });
}

// macOS gets yt-dlp's folder build instead (see ensureYtDlpMacos below).
// Pinned version and SHA-256 (yt-dlp's own SHA2-256SUMS): a different file is rejected, never
// shipped. The installed app keeps yt-dlp up to date itself (electron/ytdlp-update.js, which also
// holds the version: the app refuses a release older than the one it ships).
const YTDLP_VERSION = require('../electron/ytdlp-update').PINNED.version;
const FILES = [
  { name: 'yt-dlp.exe', sha256: '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6',
    url: `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp.exe` },
  // Linux: the standalone build (the plain "yt-dlp" file needs Python on the computer).
  { name: 'yt-dlp_linux', sha256: '57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a',
    url: `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp_linux` },
];

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    console.log(`Downloading ${path.basename(dest)}...`);
    const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36';
    
    // Method 1: Try curl with HTTP/1.1 and IPv4 to avoid HTTP2 socket hangup bugs on macOS
    try {
      execSync(`curl -4 --http1.1 -L --retry 5 --retry-delay 2 -A "${userAgent}" -f -s -S -o "${dest}" "${url}"`, { stdio: 'inherit' });
      if (!dest.endsWith('.exe')) {
        try { fs.chmodSync(dest, '755'); } catch (e) {}
      }
      console.log(`Done: ${path.basename(dest)}`);
      return resolve();
    } catch (e) {
      console.warn(`curl failed, trying standard curl: ${e.message}`);
    }

    // Method 2: Standard curl fallback
    try {
      execSync(`curl -L --retry 3 -A "${userAgent}" -f -s -S -o "${dest}" "${url}"`, { stdio: 'inherit' });
      if (!dest.endsWith('.exe')) {
        try { fs.chmodSync(dest, '755'); } catch (e) {}
      }
      console.log(`Done: ${path.basename(dest)}`);
      return resolve();
    } catch (e) {
      console.warn(`standard curl failed, trying node https fallback...`);
    }

    // Method 3: Fallback to Node.js https
    const file = fs.createWriteStream(dest);
    
    function fetch(reqUrl, redirects = 0) {
      https.get(reqUrl, { headers: { 'User-Agent': userAgent } }, (response) => {
        if (response.statusCode === 301 || response.statusCode === 302) {
          if (redirects > 5) return reject(new Error('Too many redirects'));
          return fetch(response.headers.location, redirects + 1);
        }
        
        if (response.statusCode !== 200) {
          return reject(new Error(`Status Code: ${response.statusCode}`));
        }

        response.pipe(file);
        
        file.on('finish', () => {
          file.close();
          if (!dest.endsWith('.exe')) {
             try { fs.chmodSync(dest, '755'); } catch(e) {}
          }
          console.log(`Done: ${path.basename(dest)}`);
          resolve();
        });
      }).on('error', (err) => {
        fs.unlink(dest, () => {});
        reject(err);
      });
    }

    fetch(url);
  });
}

// aria2c powers multi-connection file downloads. The Windows build is downloaded
// (macOS: built by build-aria2-mac.js; Linux: built by build-aria2-linux.js, in Docker). Pinned by
// version and SHA-256: a different file is rejected, never installed.
const ARIA2 = {
  version: '1.37.0',
  url: 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip',
  sha256: '67d015301eef0b612191212d564c5bb0a14b5b9c4796b76454276a4d28d9b288',
  entry: 'aria2-1.37.0-win-64bit-build1/aria2c.exe',
};

function sha256Of(file) {
  return require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function ensureAria2() {
  const dest = path.join(BINS_DIR, 'aria2c.exe');
  if (fs.existsSync(dest)) {
    console.log('aria2c.exe already exists. Skipping.');
    return;
  }
  const os = require('os');
  const { execFileSync } = require('child_process');
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria2-'));
  const zip = path.join(workDir, 'aria2.zip');
  try {
    await downloadFile(ARIA2.url, zip);
    const actual = sha256Of(zip);
    if (actual !== ARIA2.sha256) {
      throw new Error(`aria2 archive SHA-256 mismatch (expected ${ARIA2.sha256}, got ${actual})`);
    }
    const extractDir = path.join(workDir, 'x');
    fs.mkdirSync(extractDir);
    // On Windows use the system bsdtar: Git Bash's GNU tar cannot read zips
    // and misreads "C:" paths as remote hosts.
    const systemTar = process.platform === 'win32'
      ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar';
    try {
      execFileSync(fs.existsSync(systemTar) ? systemTar : 'tar', ['-xf', zip, '-C', extractDir], { stdio: 'inherit' });
    } catch {
      execFileSync('unzip', ['-o', zip, '-d', extractDir], { stdio: 'inherit' });
    }
    fs.copyFileSync(path.join(extractDir, ARIA2.entry), dest);
    console.log(`Done: aria2c.exe ${ARIA2.version}`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

// macOS: yt-dlp's folder build ("onedir"), unpacked once. The single-file build unpacks about
// 60 MB of libraries into a new temporary folder at every start, and the Mac's malware scan
// (XProtect) checks them every time: about 10 s per start, 40 s while channels are being checked.
// The folder build is checked once, then starts in a fraction of a second. Pinned by version and
// SHA-256 (yt-dlp's own SHA2-256SUMS): a different file is rejected, never installed. Aval keeps
// it up to date itself (electron/ytdlp-mac.js): this build cannot update itself.
const YTDLP_MACOS = {
  version: '2026.12.12',
  url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_macos.zip',
  sha256: '29148ce37b511c90c7df1972b0c42746b20eef22dfc307224a1364ca3b5e1991',
};
const YTDLP_MACOS_DIR = path.join(BINS_DIR, 'yt-dlp_macos_dir');

// yt-dlp's zip stores the Python framework's links as copies (four identical copies of the
// 16 MB library). Apple's signing refuses a framework whose "Current" is not a link, so the links
// PyInstaller made are put back: same files, signable, 48 MB lighter.
function restoreFrameworkLinks(root) {
  const internal = path.join(root, '_internal');
  const framework = path.join(internal, 'Python.framework');
  const versionsDir = path.join(framework, 'Versions');
  if (!fs.existsSync(versionsDir)) return;
  const versions = fs.readdirSync(versionsDir).filter((v) => v !== 'Current');
  if (versions.length !== 1) throw new Error(`Python.framework holds ${versions.length} versions`);
  const v = versions[0];
  const real = path.join(versionsDir, v, 'Python');
  const same = (copy) => !fs.existsSync(copy) || fs.lstatSync(copy).isSymbolicLink() || sha256Of(copy) === sha256Of(real);
  for (const copy of [path.join(versionsDir, 'Current', 'Python'), path.join(framework, 'Python'), path.join(internal, 'Python')]) {
    if (!same(copy)) throw new Error(`${path.relative(root, copy)} differs from Python.framework/Versions/${v}/Python`);
  }
  const link = (target, at) => {
    fs.rmSync(at, { recursive: true, force: true });
    fs.symlinkSync(target, at);
  };
  link(v, path.join(versionsDir, 'Current'));
  link('Versions/Current/Python', path.join(framework, 'Python'));
  link('Versions/Current/Resources', path.join(framework, 'Resources'));
  link(`Python.framework/Versions/${v}/Python`, path.join(internal, 'Python'));
}

async function ensureYtDlpMacos() {
  const { execFileSync } = require('child_process');
  const stamp = path.join(YTDLP_MACOS_DIR, 'AVAL-SOURCE-SHA256');
  const exe = path.join(YTDLP_MACOS_DIR, 'yt-dlp_macos');
  if (fs.existsSync(exe) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === YTDLP_MACOS.sha256) {
    console.log(`yt-dlp ${YTDLP_MACOS.version} (macOS folder build) already exists. Skipping.`);
    return;
  }
  const os = require('os');
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-dlp-macos-'));
  const zip = path.join(workDir, 'yt-dlp_macos.zip');
  try {
    await downloadFile(YTDLP_MACOS.url, zip);
    const actual = sha256Of(zip);
    if (actual !== YTDLP_MACOS.sha256) {
      throw new Error(`yt-dlp_macos.zip SHA-256 mismatch (expected ${YTDLP_MACOS.sha256}, got ${actual})`);
    }
    const extractDir = path.join(workDir, 'x');
    fs.mkdirSync(extractDir);
    execFileSync('/usr/bin/ditto', ['-x', '-k', zip, extractDir], { stdio: 'inherit' });
    const version = execFileSync(path.join(extractDir, 'yt-dlp_macos'), ['--version'], { encoding: 'utf8' }).trim();
    if (version !== YTDLP_MACOS.version) throw new Error(`yt-dlp_macos.zip holds version ${version}, not ${YTDLP_MACOS.version}`);
    restoreFrameworkLinks(extractDir);
    const linked = execFileSync(path.join(extractDir, 'yt-dlp_macos'), ['--version'], { encoding: 'utf8' }).trim();
    if (linked !== YTDLP_MACOS.version) throw new Error(`yt-dlp_macos does not start once its framework links are restored (${linked})`);
    fs.writeFileSync(path.join(extractDir, 'AVAL-VERSION'), `${YTDLP_MACOS.version}\n`);
    fs.writeFileSync(path.join(extractDir, 'AVAL-SOURCE-SHA256'), `${YTDLP_MACOS.sha256}\n`);
    fs.rmSync(YTDLP_MACOS_DIR, { recursive: true, force: true });
    fs.renameSync(extractDir, YTDLP_MACOS_DIR);
    console.log(`Done: yt-dlp ${YTDLP_MACOS.version} (macOS folder build)`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

// Linux: ffmpeg and ffprobe. The ones ffmpeg-static installs on Linux are static builds that
// crash (segmentation fault) as soon as they read MPEG-TS, the format of lives (HLS), and its
// ffprobe dates from 2018. These are the BtbN builds (the base of yt-dlp's own), FFmpeg 8.1,
// pinned by SHA-256. The "shared" kind: both programs use the same libraries, half the size of
// two static programs; they find them in ../lib by themselves (RPATH $ORIGIN/../lib).
// Dated builds are removed upstream after a few weeks: the files are kept in
// bin/ffmpeg-linux-x64 once downloaded; a new checkout needs a newer pin.
const FFMPEG_LINUX = {
  url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-12-21-12-44/ffmpeg-n8.1.4-43-gfc652537fd-linux64-gpl-shared-8.1.tar.xz',
  sha256: 'abc5f0b0e7799ba6cabd5d999429cff665993b4fe1118d5410769f49eb10f604',
  dir: path.join(BINS_DIR, 'ffmpeg-linux-x64'),
};

async function ensureFfmpegLinux() {
  const { dir } = FFMPEG_LINUX;
  const stamp = path.join(dir, 'SOURCE-SHA256');
  let current = '';
  try { current = fs.readFileSync(stamp, 'utf8').trim(); } catch (_) { /* not there yet */ }
  if (current === FFMPEG_LINUX.sha256 && ['ffmpeg', 'ffprobe'].every(tool => fs.existsSync(path.join(dir, 'bin', tool)))) {
    console.log('ffmpeg-linux-x64 already exists. Skipping.');
    return;
  }
  const os = require('os');
  const { execFileSync } = require('child_process');
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-linux-'));
  try {
    const archive = path.join(workDir, 'ffmpeg.tar.xz');
    await downloadFile(FFMPEG_LINUX.url, archive);
    const actual = sha256Of(archive);
    if (actual !== FFMPEG_LINUX.sha256) {
      throw new Error(`ffmpeg archive SHA-256 mismatch (expected ${FFMPEG_LINUX.sha256}, got ${actual})`);
    }
    execFileSync('tar', ['-xJf', archive, '-C', workDir, '--wildcards', '*/bin/ffmpeg', '*/bin/ffprobe', '*/lib/*.so*'], { stdio: 'inherit' });
    const top = fs.readdirSync(workDir).find(name => fs.existsSync(path.join(workDir, name, 'bin', 'ffmpeg')));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
    for (const tool of ['ffmpeg', 'ffprobe']) {
      fs.copyFileSync(path.join(workDir, top, 'bin', tool), path.join(dir, 'bin', tool));
      fs.chmodSync(path.join(dir, 'bin', tool), 0o755);
    }
    // Each library once, under the name the programs ask for (libavcodec.so.62): real files,
    // no links, so the packages hold every library a single time.
    const libs = path.join(workDir, top, 'lib');
    for (const name of fs.readdirSync(libs).filter(name => /\.so\.\d+$/.test(name))) {
      fs.copyFileSync(path.join(libs, name), path.join(dir, 'lib', name));
    }
    fs.writeFileSync(stamp, `${FFMPEG_LINUX.sha256}\n`);
    console.log(`Done: ffmpeg-linux-x64 (${top})`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

(async () => {
  console.log('Checking binaries...');
  if (process.platform === 'linux') {
    try {
      await ensureFfmpegLinux();
    } catch (err) {
      console.error(`[CRITICAL] ffmpeg for Linux could not be installed: ${err.message}`);
      process.exit(1);
    }
  }
  // aria2c.exe goes in Windows packages only (a Linux build has its own, and no unzip).
  if (process.platform !== 'linux') {
    try {
      await ensureAria2();
    } catch (err) {
      console.error(`[CRITICAL] aria2c could not be installed: ${err.message}`);
      process.exit(1);
    }
  }
  // macOS: aria2 has no official build, so the Mac one is compiled from its pinned source.
  if (process.platform === 'darwin') {
    try {
      await require('./build-aria2-mac').buildAria2Mac();
    } catch (err) {
      console.error(`[CRITICAL] aria2c for macOS could not be built: ${err.message}`);
      process.exit(1);
    }
  }
  if (process.platform === 'darwin') {
    try {
      await ensureYtDlpMacos();
    } catch (err) {
      console.error(`[CRITICAL] yt-dlp for macOS could not be installed: ${err.message}`);
      process.exit(1);
    }
  }
  // Linux: aria2 is built once by build-aria2-linux.js (it needs Docker, which a build
  // container does not have), then every Linux package ships that file.
  if (process.platform === 'linux' && !fs.existsSync(path.join(BINS_DIR, 'aria2c-linux-x64'))) {
    console.error('[CRITICAL] bin/aria2c-linux-x64 is missing: run node scripts/build-aria2-linux.js (needs Docker) first.');
    process.exit(1);
  }
  for (const f of FILES) {
     const dest = path.join(BINS_DIR, f.name);
     // A file already there is checked too: only the pinned build is ever shipped.
     if (fs.existsSync(dest) && sha256Of(dest) !== f.sha256) {
        console.log(`${f.name} is not yt-dlp ${YTDLP_VERSION}: downloading it again.`);
        fs.rmSync(dest, { force: true });
     }
     if (!fs.existsSync(dest)) {
        try {
          const partial = `${dest}.download`;
          await downloadFile(f.url, partial);
          const actual = sha256Of(partial);
          if (actual !== f.sha256) {
            fs.rmSync(partial, { force: true });
            throw new Error(`SHA-256 mismatch (expected ${f.sha256}, got ${actual})`);
          }
          fs.renameSync(partial, dest);
        } catch (err) {
          console.warn(`[WARNING] Failed to download ${f.name}: ${err.message}`);
          if ((process.platform === 'win32' && f.name === 'yt-dlp.exe') || (process.platform === 'linux' && f.name === 'yt-dlp_linux')) {
            console.error(`[CRITICAL] Essential Windows binary ${f.name} failed to download.`);
            process.exit(1);
          }
        }
     } else {
        console.log(`${f.name} already exists. Skipping.`);
     }
  }
  console.log('Binary download step completed.');
})();
