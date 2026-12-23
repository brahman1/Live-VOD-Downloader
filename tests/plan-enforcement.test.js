'use strict';

// The free plan's limits, checked with the real yt-dlp on videos served from this computer:
// what the screens send cannot get around them.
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

/** A short HLS video in dir/media: v.m3u8 and its segments. */
function makeVideo(media) {
  const made = spawnSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=duration=4:sample_rate=44100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0', path.join(media, 'v.m3u8')]);
  assert.equal(made.status, 0, String(made.stderr));
}

/** Serves media/ and remembers which files were asked for. */
function serve(media, requested) {
  const server = http.createServer((req, res) => {
    const name = path.basename(req.url.split('?')[0]);
    requested.push(name);
    const file = path.join(media, name);
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    const data = fs.readFileSync(file);
    res.writeHead(200, { 'Content-Type': name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'Content-Length': data.length });
    res.end(data);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Runs one download, on the free plan unless `plan` says otherwise; `prepare(media)` adds the playlists the test needs. */
async function planDownload(prepare, link, downloadOptions, { settings = {}, running = {}, during, plan = 'FREE' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-dl-'));
  const media = path.join(dir, 'media');
  const out = path.join(dir, 'out');
  fs.mkdirSync(media); fs.mkdirSync(out);
  makeVideo(media);
  prepare(media);
  const requested = [];
  const server = await serve(media, requested);
  try {
    const logs = [];
    const manager = Object.create(Manager.prototype);
    Object.assign(manager, {
      language: 'en', tasks: new Map(Object.entries(running)), processes: new Map(), destinations: new Map(), gidToTask: new Map(), queue: new DownloadQueue(2),
      held: false, shuttingDown: false, completedSinceIdle: 0, tempDir: dir, aria2: null, taskStore: null,
      getLicenseStatus: () => plan, getSettings: () => normalizeSettings(settings), getWindow: () => null,
      getFfmpegBin: () => ffmpeg, getFfmpegDir: () => ffmpeg, getFfprobeBin: () => ffprobe, getYtDlpPath: () => ytDlp,
      sendToWindow() {}, sendLog: (_id, message) => logs.push(String(message)),
    });
    const base = `http://127.0.0.1:${server.address().port}/`;
    const result = await new Promise((resolve) => {
      manager.onFinished = (_id, status, error) => resolve({ status, error });
      const opts = { format: 'video_all', resolution: 'max', outputFolder: out, ...downloadOptions };
      if (opts.rawUrl) opts.rawUrl = base + opts.rawUrl;
      if (!manager.download('t', base + link, opts)) resolve({ status: 'refused' });
      else if (during) during(manager, logs);
    });
    return { ...result, files: fs.readdirSync(out), requested, logs: logs.join('\n') };
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** A master playlist offering the same picture as 180p and, falsely, as 1440p (big.m3u8). */
function twoSizes(media) {
  fs.copyFileSync(path.join(media, 'v.m3u8'), path.join(media, 'big.m3u8'));
  fs.writeFileSync(path.join(media, 'master.m3u8'), '#EXTM3U\n'
    + '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=320x180,CODECS="avc1.42c01e,mp4a.40.2"\nv.m3u8\n'
    + '#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=2560x1440,CODECS="avc1.42c01e,mp4a.40.2"\nbig.m3u8\n');
}

test('a stream link from the extension stays within 1080p on the free plan', options, async () => {
  const result = await planDownload(twoSizes, 'page', { interceptMode: 'raw', rawUrl: 'master.m3u8' });
  assert.equal(result.status, 'completed', `${result.error}\n${result.logs}`);
  assert.ok(result.requested.includes('v.m3u8'), result.requested.join(' '));
  assert.ok(!result.requested.includes('big.m3u8'), 'the 1440p variant is never downloaded');
});

test('with Pro the same stream link is downloaded in the source\'s own size', options, async () => {
  const result = await planDownload(twoSizes, 'page', { interceptMode: 'raw', rawUrl: 'master.m3u8' }, { plan: 'PRO' });
  assert.equal(result.status, 'completed', `${result.error}\n${result.logs}`);
  assert.ok(result.requested.includes('big.m3u8'), result.requested.join(' '));
});

test('Twitch-ready set as the default profile does not apply on the free plan', options, async () => {
  const result = await planDownload(() => {}, 'v.m3u8', {}, { settings: { outputProfile: 'twitch' } });
  assert.equal(result.status, 'completed', `${result.error}\n${result.logs}`);
  assert.equal(result.files.length, 1);
  assert.doesNotMatch(result.files[0], /_Twitch/);
});

test('asking for Twitch-ready directly is refused on the free plan', options, async () => {
  const result = await planDownload(() => {}, 'v.m3u8', { outputProfile: 'twitch' });
  assert.equal(result.status, 'refused');
});

/** A live: a playlist with no end yet. */
function live(media) {
  const playlist = fs.readFileSync(path.join(media, 'v.m3u8'), 'utf8').replace('#EXT-X-ENDLIST', '').replace(/#EXT-X-PLAYLIST-TYPE:VOD\r?\n/, '');
  fs.writeFileSync(path.join(media, 'live.m3u8'), playlist);
}

test('a live sent as a video is refused when the free plan already records one', options, async () => {
  const recording = { a: { id: 'a', state: 'running', options: { isLive: true } } };
  const result = await planDownload(live, 'live.m3u8', {}, { running: recording });
  assert.equal(result.status, 'failed', result.logs);
  assert.equal(result.error, 'PLAN_LIVE_LIMIT');
  assert.deepEqual(result.files.filter(name => !name.endsWith('.part')), []);
});

test('a live sent as a video becomes the free plan\'s one live recording', options, async () => {
  let seenLive = false;
  const result = await planDownload(live, 'live.m3u8', {}, {
    during: (manager, logs) => {
      const timer = setInterval(() => {
        if (!logs.some(line => line.includes('This is a live'))) return;
        clearInterval(timer);
        seenLive = manager.tasks.get('t')?.options.isLive === true;
        manager.cancel('t');
      }, 100);
    },
  });
  assert.ok(seenLive, result.logs);
  assert.equal(result.status, 'cancelled');
});
