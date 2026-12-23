'use strict';

// A small live site on this computer, for tests with the real yt-dlp and FFmpeg: each channel
// address leads to the stream of its current live, whose pieces appear one second at a time.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');

// Seconds of video available; a live in a test never lasts that long. The rate is that of a real live:
// FFmpeg writes to the disk by blocks of 256 KiB, and a tiny stream looks stalled between two of them.
const LENGTH = 75;

class LiveSite {
  /** Makes the pieces, once for all the sites of a test file. */
  static makePieces(dir) {
    const made = spawnSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=160x90:rate=10:duration=${LENGTH}`, '-f', 'lavfi', '-i', `sine=duration=${LENGTH}:sample_rate=22050`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-b:v', '3M', '-minrate', '3M', '-maxrate', '3M', '-bufsize', '3M', '-x264-params', 'nal-hrd=cbr', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', '-f', 'hls', '-hls_time', '1', '-hls_list_size', '0', path.join(dir, 'v.m3u8')], { windowsHide: true });
    if (made.status !== 0) throw new Error(String(made.stderr));
  }

  /** @param {string} dir the folder of makePieces */
  static async open(dir) {
    const site = new LiveSite();
    site.dir = dir;
    site.pieces = fs.readdirSync(dir).filter(name => name.endsWith('.ts')).length;
    site.lives = new Map(); // live id -> { startedAt, endedAt }
    site.channels = new Map(); // channel -> live id
    /** The network is cut: every connection is dropped. */
    site.down = false;
    /** The connection stays open and nothing comes any more, as after a sleep. */
    site.frozen = false;
    /** Channels whose stream the site refuses. */
    site.refused = new Set();
    site.server = http.createServer((req, res) => site._answer(req, res));
    await new Promise(resolve => site.server.listen(0, '127.0.0.1', resolve));
    site.base = `http://127.0.0.1:${site.server.address().port}`;
    return site;
  }

  url(channel) { return `${this.base}/c/${channel}`; }

  start(channel, liveId) {
    this.lives.set(liveId, { startedAt: Date.now(), endedAt: 0 });
    this.channels.set(channel, liveId);
  }

  end(channel) {
    this.lives.get(this.channels.get(channel)).endedAt = Date.now();
    this.channels.delete(channel);
  }

  cut() { this.down = true; this.server.closeAllConnections(); }

  /** What live-check.js would answer for this address. */
  check(url) {
    if (this.down || this.frozen) return { state: 'unknown', code: 'NETWORK' };
    const liveId = this.channels.get(url.split('/').pop());
    return liveId ? { state: 'live', liveId } : { state: 'offline' };
  }

  _answer(req, res) {
    if (this.down) { req.socket.destroy(); return; }
    if (this.frozen) return;
    const [, kind, name = ''] = req.url.split('?')[0].split('/');
    if (kind === 'c' && this.refused.has(name)) { res.writeHead(500); res.end(); return; }
    if (kind === 'c' && this.channels.has(name)) { res.writeHead(302, { Location: `/l/${this.channels.get(name)}.m3u8` }); res.end(); return; }
    const live = kind === 'l' && this.lives.get(name.replace('.m3u8', ''));
    if (live) {
      const last = Math.min(this.pieces, 3 + Math.floor(((live.endedAt || Date.now()) - live.startedAt) / 1000));
      const first = Math.max(0, last - 5);
      const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:1', `#EXT-X-MEDIA-SEQUENCE:${first}`];
      for (let index = first; index < last; index += 1) lines.push('#EXTINF:1.0,', `/p/v${index}.ts`);
      if (live.endedAt) lines.push('#EXT-X-ENDLIST');
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? '' : `${lines.join('\n')}\n`);
      return;
    }
    const piece = kind === 'p' && path.join(this.dir, path.basename(name));
    if (piece && fs.existsSync(piece)) {
      const data = fs.readFileSync(piece);
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': data.length });
      res.end(req.method === 'HEAD' ? '' : data);
      return;
    }
    res.writeHead(404); res.end();
  }

  close() { this.server.closeAllConnections(); this.server.close(); }
}

module.exports = { LiveSite };
