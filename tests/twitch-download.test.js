'use strict';

// The real yt-dlp downloads a small HLS video from a local server, whole or cut.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;
const Manager = require('../electron/yt-dlp-manager');
const { DownloadQueue } = require('../electron/download-queue');
const { normalizeSettings } = require('../electron/settings');

const ytDlp = path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const options = { skip: fs.existsSync(ytDlp) ? false : 'yt-dlp is not in bin/' };

/** Serves dir; `broken` decides what happens to a segment: undefined, 'missing' or 'cut'. */
function serve(dir, broken) {
  const server = http.createServer((req, res) => {
    const name = path.basename(req.url.split('?')[0]);
    const file = path.join(dir, name);
    const fault = broken(name);
    if (fault === 'missing' || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    const data = fs.readFileSync(file);
    res.writeHead(200, { 'Content-Type': name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'Content-Length': data.length });
    if (fault === 'cut') { res.write(data.subarray(0, data.length / 2)); setTimeout(() => req.socket.destroy(), 20); } else res.end(data);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function download(codecs, broken, optionsOver = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twitch-dl-'));
  const media = path.join(dir, 'media');
  const out = path.join(dir, 'out');
  fs.mkdirSync(media); fs.mkdirSync(out);
  const made = spawnSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=8', '-f', 'lavfi', '-i', 'sine=duration=8:sample_rate=44100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0', path.join(media, 'v.m3u8')]);
  assert.equal(made.status, 0, String(made.stderr));
  fs.writeFileSync(path.join(media, 'master.m3u8'), `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=320x180,FRAME-RATE=30,CODECS="${codecs}"\nv.m3u8\n`);
  const server = await serve(media, broken);
  try {
    const logs = [];
    const manager = Object.create(Manager.prototype);
    const settings = normalizeSettings({ outputProfile: 'twitch' });
    Object.assign(manager, {
      language: 'en', tasks: new Map(), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(1),
      held: false, shuttingDown: false, completedSinceIdle: 0, tempDir: dir, aria2: null, taskStore: null,
      getLicenseStatus: () => 'PRO', getSettings: () => settings, getWindow: () => null,
      getFfmpegBin: () => ffmpeg, getFfmpegDir: () => ffmpeg, getFfprobeBin: () => ffprobe, getYtDlpPath: () => ytDlp,
      sendToWindow() {}, sendLog: (_id, message) => logs.push(String(message)),
    });
    const result = await new Promise((resolve) => {
      manager.onFinished = (_id, status, error) => resolve({ status, error });
      manager.download('t', `http://127.0.0.1:${server.address().port}/master.m3u8`, { format: 'video_all', outputFolder: out, ...optionsOver });
    });
    return { ...result, files: fs.readdirSync(out), logs: logs.join('\n') };
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const H264 = 'avc1.42c01e,mp4a.40.2';

test('a whole video ends as one prepared file', options, async () => {
  const result = await download(H264, () => undefined);
  assert.equal(result.status, 'completed', `${result.error}\n${result.logs}`);
  assert.equal(result.files.length, 1);
  assert.match(result.files[0], /_Twitch\.mp4$/);
});

for (const fault of ['missing', 'cut']) {
  test(`a segment that is ${fault} is never shown as a finished video`, options, async () => {
    const result = await download(H264, name => (name === 'v2.ts' ? fault : undefined));
    assert.equal(result.status, 'failed', result.logs);
    assert.deepEqual(result.files.filter(f => /_Twitch\.mp4$/.test(f)), []);
  });
}

test('only AV1 on offer: the reason is given and nothing is written', options, async () => {
  const result = await download('av01.0.09M.08,mp4a.40.2', () => undefined);
  assert.equal(result.status, 'failed');
  assert.equal(result.error, 'TWITCH_NO_H264|AV1', result.logs);
  assert.deepEqual(result.files, []);
});
