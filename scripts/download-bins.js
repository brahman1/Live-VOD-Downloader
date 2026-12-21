const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const https = require('https');

const BINS_DIR = path.join(__dirname, '../bin');
if (!fs.existsSync(BINS_DIR)) {
  fs.mkdirSync(BINS_DIR, { recursive: true });
}

const FILES = [
  { name: 'yt-dlp.exe', url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' },
  { name: 'yt-dlp_macos', url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos' },
  { name: 'yt-dlp', url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp' }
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
// (macOS: built by build-aria2-mac.js; Linux uses the system aria2c). Pinned by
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

(async () => {
  console.log('Checking binaries...');
  try {
    await ensureAria2();
  } catch (err) {
    console.error(`[CRITICAL] aria2c could not be installed: ${err.message}`);
    process.exit(1);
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
  for (const f of FILES) {
     const dest = path.join(BINS_DIR, f.name);
     if (!fs.existsSync(dest)) {
        try {
          await downloadFile(f.url, dest);
        } catch (err) {
          console.warn(`[WARNING] Failed to download ${f.name}: ${err.message}`);
          if (process.platform === 'darwin' && f.name === 'yt-dlp_macos') {
            console.error(`\n===============================================================`);
            console.error(`[MANUAL STEP REQUIRED] Network blocked automated GitHub release download.`);
            console.error(`Please download yt-dlp_macos directly from your browser:`);
            console.error(`👉 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos`);
            console.error(`And place it into the folder: ${BINS_DIR}/yt-dlp_macos`);
            console.error(`Then make it executable: chmod +x ${BINS_DIR}/yt-dlp_macos`);
            console.error(`===============================================================\n`);
            process.exit(1);
          } else if (process.platform === 'win32' && f.name === 'yt-dlp.exe') {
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
