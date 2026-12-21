'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { NAMES_VERSION, outputTemplate } = require('../electron/output-names');

const ytDlp = path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const needsYtDlp = { skip: fs.existsSync(ytDlp) ? false : 'yt-dlp is not in bin/' };
const name = options => outputTemplate({ format: 'video_all', namesVersion: NAMES_VERSION, ...options });

/** Really downloads each { id, height, template } from a local server whose content depends on the video. */
async function download(videos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'));
  const out = path.join(dir, 'out');
  const server = http.createServer((req, res) => { const data = Buffer.from(`content of ${req.url}`.repeat(100)); res.writeHead(200, { 'Content-Length': data.length }); res.end(data); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const [index, { id, height, template }] of videos.entries()) {
      const info = path.join(dir, `${index}.json`);
      fs.writeFileSync(info, JSON.stringify({ id, title: 'T', uploader: 'Chaine', upload_date: '20261219', extractor: 't', extractor_key: 'T', webpage_url: 'https://example.com/',
        formats: [{ format_id: 'a', url: `http://127.0.0.1:${server.address().port}/${id}-${height}`, ext: 'mp4', height, width: height, protocol: 'http' }] }));
      await new Promise((resolve, reject) => execFile(ytDlp, ['--ignore-config', '--load-info-json', info, '--restrict-filenames', '--fixup', 'never', '-P', `home:${out}`, '-o', template], error => (error ? reject(error) : resolve())));
    }
    return Object.fromEntries(fs.readdirSync(out).map(file => [file, fs.readFileSync(path.join(out, file), 'utf8').match(/\/(.*?)content/)[1]]));
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('two videos of one channel on the same day, or two qualities, give their own files', needsYtDlp, async () => {
  assert.deepEqual(await download([
    { id: 'vid1', height: 1080, template: name() },
    { id: 'vid2', height: 1080, template: name() },
    { id: 'vid1', height: 720, template: name() },
    { id: 'vid1', height: 1080, template: name({ format: 'video_only' }) },
  ]), {
    'Chaine_20261219_vid1_1080p.mp4': 'vid1-1080',
    'Chaine_20261219_vid1_1080p_video.mp4': 'vid1-1080',
    'Chaine_20261219_vid1_720p.mp4': 'vid1-720',
    'Chaine_20261219_vid2_1080p.mp4': 'vid2-1080',
  });
});

test('a download paused by an earlier version keeps its name, so it resumes', () => {
  assert.equal(outputTemplate({ format: 'video_all' }), '%(uploader,channel,title).40s_%(upload_date,epoch)s.%(ext)s');
  assert.equal(outputTemplate({ relentlessMode: true }), '%(uploader,channel,title).40s_%(upload_date,epoch)s-%(epoch)s.%(ext)s');
});

test('sound-only files have no picture size, live attempts keep their time', () => {
  assert.doesNotMatch(name({ format: 'audio' }), /height/);
  assert.match(name({ relentlessMode: true }), /-%\(epoch\)s\.%\(ext\)s$/);
});

test('macOS: a title starting with a dot cannot give a hidden file', () => {
  const { hiddenNameGuard } = require('../electron/output-names');
  assert.deepEqual(hiddenNameGuard('win32'), [], 'Windows unchanged');
  const guard = hiddenNameGuard('darwin');
  assert.deepEqual(guard.slice(0, 2), ['--replace-in-metadata', 'uploader,channel,title']);
  const pattern = new RegExp(guard[2]);
  assert.equal('.m3u8'.replace(pattern, guard[3]), 'm3u8');
  assert.equal('..hidden'.replace(pattern, guard[3]), 'hidden');
  assert.equal('Big Buck Bunny 1.0'.replace(pattern, guard[3]), 'Big Buck Bunny 1.0');
});
