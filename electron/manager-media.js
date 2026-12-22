'use strict';

const { ytDlpProcess } = require('./js-runtime');
const { trackRun } = require('./yt-dlp-runs');
const { useCookieFile } = require('./cookie-vault');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { USER_AGENTS } = require('./user-agents');
const { isDownloadLink } = require('./url-router');
const { privateArgs, splitSecrets } = require('./private-config');

// A picture shown in the window is a web address or nothing: a site could otherwise name a
// file on a network share (file://server/...), which Windows would open with the user's login.
const webImage = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url.slice(0, 2048) : '');
const { classifyYtDlpError } = require('./ytdlp-errors');

// Browsers yt-dlp can read cookies from; anything else from the interface is ignored.
const PREVIEW_COOKIE_BROWSERS = ['chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi', 'chromium', 'safari'];

/**
 * YtDlpManager methods that inspect or edit media without queueing a download:
 * metadata preview and the ffmpeg cutter. Mixed into the manager.
 */
class MediaTools {
  getVideoMetadata(url, options = {}) {
      if (!isDownloadLink(url)) return Promise.resolve({ success: false, error: 'INVALID_URL' });
      return new Promise(async (resolve) => {
          let cleanUrl = url;

          const ytDlpPath = this.getYtDlpPath();
          const args = [
              cleanUrl,
              '--ffmpeg-location', this.getFfmpegDir(),
              '--dump-json',
              '--no-playlist'
          ];
          // Previews must go through the same proxy as downloads.
          const { proxy } = this.getSettings();
          if (proxy) args.push('--proxy', proxy);
          
          if (!cleanUrl.includes('youtube.com') && !cleanUrl.includes('youtu.be')) {
              args.push('--user-agent', USER_AGENTS[0]);
          }
          
          let usedCookies = false;
          if (options.useCookies) {
              if (options.cookieBrowser === 'file' && typeof options.cookieFilePath === 'string' && options.cookieFilePath
                  && (!this.paths || this.paths.fileAllowed(options.cookieFilePath))) {
                  args.push('--cookies', useCookieFile(options.cookieFilePath));
                  usedCookies = true;
              } else if (PREVIEW_COOKIE_BROWSERS.includes(options.cookieBrowser)) {
                  args.push('--cookies-from-browser', options.cookieBrowser);
                  usedCookies = true;
              }
          }

          // The browser's session for this link, sent by the extension with it. yt-dlp keeps a
          // Cookie header to the site of the link; it stays off the command line (private-config.js),
          // and so does the proxy, which may hold a password.
          const hiddenArgs = [];
          if (typeof options.customCookies === 'string' && options.customCookies && options.customCookies.length <= 16384) {
              hiddenArgs.push('--add-header', `Cookie: ${options.customCookies.replace(/[\r\n]/g, '')}`);
              usedCookies = true;
          }
          const { open, secret } = splitSecrets(args);
          const hidden = privateArgs([...hiddenArgs, ...secret]);

          const proc = trackRun(spawn(ytDlpPath, ...ytDlpProcess(ytDlpPath, [...hidden.args, ...open])));
          proc.on('close', hidden.dispose);
          proc.on('error', hidden.dispose);
          let output = '';
          let errOutput = '';
          
          proc.stdout.on('data', d => { output += d.toString(); });
          proc.stderr.on('data', d => { errOutput += d.toString(); });
          
          const timer = setTimeout(() => { try { proc.kill(); } catch{} resolve({ success: false, errorCode: 'TIMEOUT', error: '' }); }, 25000);

          proc.on('close', async (code) => {
              clearTimeout(timer);
              if (code === 0) {
                  try {
                      // Dump JSON output can be multiple lines if there are multiple formats, or contain yt-dlp warning prints before the json.
                      // Best way to parse it is to find the LAST valid json object or just parse it directly. 
                      // actually dump-json prints exactly one json per url
                      const data = JSON.parse(output.trim());
                      resolve({
                          success: true,
                          title: data.title,
                          thumbnail: webImage(data.thumbnail),
                          isLive: data.is_live || false,
                          filesize: data.filesize_approx || data.filesize || null,
                          duration: data.duration_string || data.duration || null,
                          extractor: data.extractor || data.extractor_key
                      });
                  } catch(e) {
                      // Attempt to salvage if yt-dlp outputs warnings then JSON
                      try {
                          const lines = output.trim().split('\n');
                          const lastLine = lines[lines.length - 1];
                          const data = JSON.parse(lastLine);
                          resolve({
                              success: true,
                              title: data.title,
                              thumbnail: webImage(data.thumbnail),
                              isLive: data.is_live || false,
                              filesize: data.filesize_approx || data.filesize || null,
                              duration: data.duration_string || data.duration || null,
                              extractor: data.extractor || data.extractor_key
                          });
                      } catch (e2) {
                          resolve({ success: false, error: 'JSON Parse Error' });
                      }
                  }
               } else {
                  // A short code the interface explains, plus yt-dlp's own line for "details".
                  const { code, detail } = classifyYtDlpError(errOutput);
                  this.sendLog(null, `Preview failed (${code}): ${detail}`);
                  resolve({ success: false, errorCode: code, error: detail, usedCookies });
              }
          });

          proc.on('error', (err) => {
              clearTimeout(timer);
              resolve({ success: false, error: err.message });
          });
      });
  }

  ffmpegCutVideo(options) {
      return new Promise((resolve) => {
          const { input, start, end, mode } = options;
          // Only a video the user picked, or one in a folder they chose for downloads.
          if (this.paths && !this.paths.fileAllowed(input)) return resolve({ success: false, error: 'CUT_SOURCE_MISSING' });
          if (typeof input !== 'string' || !input || !fs.existsSync(input) || !fs.statSync(input).isFile()) {
              return resolve({ success: false, error: 'CUT_SOURCE_MISSING' });
          }
          // "HH:MM:SS(.ms)", "MM:SS" or seconds; anything else is refused.
          const TIME_RE = /^(\d{1,2}:)?\d{1,2}:\d{2}(\.\d{1,3})?$|^\d+(\.\d{1,3})?$/;
          if ((start && !TIME_RE.test(String(start))) || (end && !TIME_RE.test(String(end)))) {
              return resolve({ success: false, error: 'CUT_TIME_FORMAT' });
          }
          // The output sits next to the source; "fast" keeps the container, re-encoding makes an MP4.
          const ext = path.extname(input);
          const outputExt = mode === 'fast' ? (ext || '.mp4') : '.mp4';
          const outputPath = path.join(path.dirname(input), `${path.basename(input, ext)}_cut_${Date.now()}${outputExt}`);

          const ffmpegBin = this.getFfmpegBin();
          if (os.platform() !== 'win32') {
              try { fs.chmodSync(ffmpegBin, '755'); } catch(e) {}
          }

          let args = ['-y'];

          if (start) args.push('-ss', start.toString());
          if (end) args.push('-to', end.toString());

          args.push('-i', input);

          if (mode === 'fast') {
              args.push('-c', 'copy');
          } else {
              args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'aac');
          }

          args.push(outputPath);

          const proc = spawn(ffmpegBin, args);
          
          let errLog = '';
          proc.stderr.on('data', (d) => { errLog += d.toString(); });

          proc.on('close', (code) => {
              if (code === 0 && fs.existsSync(outputPath)) {
                  resolve({ success: true, dest: outputPath });
              } else {
                  console.error("FFmpeg cut error:", errLog);
                  resolve({ success: false, error: 'CUT_FAILED' });
              }
          });

          proc.on('error', (err) => {
              resolve({ success: false, error: err.message });
          });
      });
  }
}

module.exports = MediaTools;
