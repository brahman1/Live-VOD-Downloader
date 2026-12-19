'use strict';

// The real yt-dlp chooses among made-up formats, offline (--load-info-json).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { formatArguments } = require('../electron/twitch-ready');

const ytDlp = path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const options = { skip: fs.existsSync(ytDlp) ? false : 'yt-dlp is not in bin/' };

const video = (id, vcodec, height, fps = 60, extra = {}) => ({
  format_id: id, url: `https://example.com/${id}`, ext: 'mp4', vcodec, acodec: 'none', height, width: Math.round(height * 16 / 9), fps, tbr: height * 3, protocol: 'https', ...extra,
});
const audio = (id, acodec, channels = 2, tbr = 128) => ({
  format_id: id, url: `https://example.com/${id}`, ext: acodec === 'opus' ? 'webm' : 'm4a', vcodec: 'none', acodec, audio_channels: channels, tbr, abr: tbr, protocol: 'https',
});

function choose(formats, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'formats-'));
  try {
    const file = path.join(dir, 'info.json');
    fs.writeFileSync(file, JSON.stringify({ id: 'x', title: 'x', extractor: 'test', extractor_key: 'Test', webpage_url: 'https://example.com/x', formats }));
    const result = spawnSync(ytDlp, ['--ignore-config', '--load-info-json', file, '--skip-download', '--print', 'format_id', ...formatArguments(config)], { encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : `ERROR ${result.stderr.trim()}`;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const AAC = audio('aac', 'mp4a.40.2');

test('AV1, VP9 and H.264 available: H.264', options, () => {
  assert.equal(choose([video('h264', 'avc1.64002A', 1080), video('vp9', 'vp9', 1080), video('av1', 'av01.0.09M.08', 1080), AAC]), 'h264+aac');
});

test('only AV1, VP9 or HEVC: an error, and nothing is downloaded', options, () => {
  assert.match(choose([video('vp9', 'vp9', 1080), video('av1', 'av01.0.09M.08', 1080), video('hevc', 'hev1.1.6.L120', 1080), AAC]), /Requested format is not available/);
});

test('1440p and 4K available, even in H.264: 1080p H.264', options, () => {
  assert.equal(choose([video('h264', 'avc1.64002A', 1080), video('h1440', 'avc1.640033', 1440), video('av4k', 'av01.0.13M.08', 2160), AAC]), 'h264+aac');
});

test('120 fps is avoided, an unknown frame rate is not', options, () => {
  assert.equal(choose([video('p120', 'avc1.64002A', 1080, 120), video('p720', 'avc1.64001F', 720), AAC]), 'p720+aac');
  assert.equal(choose([video('unknown', 'avc1.64002A', 1080, null), AAC]), 'unknown+aac');
});

test('stereo AAC comes before 5.1, and other sound is better than none', options, () => {
  const picture = video('h264', 'avc1.64002A', 1080);
  assert.equal(choose([picture, AAC, audio('aac51', 'mp4a.40.2', 6, 384), audio('a251', 'opus', 2, 160)]), 'h264+aac');
  assert.equal(choose([picture, audio('a251', 'opus', 2, 160)]), 'h264+a251');
});

test('a Twitch VOD in H.264 is taken as it is', options, () => {
  const chunked = video('1080p60', 'avc1.64002A', 1080, 60, { acodec: 'mp4a.40.2', protocol: 'm3u8_native' });
  assert.equal(choose([video('720p60', 'avc1.4D401F', 720, 60, { acodec: 'mp4a.40.2', protocol: 'm3u8_native' }), chunked, audio('Audio_Only', 'mp4a.40.2')]).split('+')[0], '1080p60');
});

test('the free version stays at 720p; re-encoding may take any codec up to 1080p', options, () => {
  const all = [video('h1080', 'avc1.64002A', 1080), video('h720', 'avc1.4D401F', 720), AAC];
  assert.equal(choose(all, { maxHeight: 720 }), 'h720+aac');
  assert.equal(choose([video('av1', 'av01.0.09M.08', 1080), video('av4k', 'av01.0.13M.08', 2160), AAC], { reencode: true }), 'av1+aac');
});
