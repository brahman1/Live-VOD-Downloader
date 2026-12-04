const { BrowserWindow, session } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

class NetworkInterceptor {
  constructor() {
    this.sessionPartition = 'persist:user_session';
  }

  /**
   * Universal stream interceptor using Electron's native session network listener
   */
  async extractStream(targetUrl, timeoutMs = 12000) {
    return new Promise((resolve) => {
      const win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 720,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          partition: this.sessionPartition
        }
      });

      win.webContents.setAudioMuted(true);
      win.webContents.setUserAgent(DEFAULT_USER_AGENT);

      let foundStream = null;
      let streamHeaders = {};
      const sess = session.fromPartition(this.sessionPartition);

      // Listen for video stream manifests, direct files & YouTube videoplayback (.m3u8, .mpd, .mp4, videoplayback)
      const filter = { urls: ['*://*/*'] };

      const listener = (details, callback) => {
        const url = details.url.toLowerCase();
        
        // Filter out known advertising and analytics servers
        if (
          url.includes('googleads') ||
          url.includes('amazon-adsystem') ||
          url.includes('doubleclick') ||
          url.includes('pubmatic') ||
          url.includes('/ad/') ||
          url.includes('analytics') ||
          url.includes('telemetry')
        ) {
          return callback({});
        }

        const isMedia = 
          url.includes('.m3u8') || 
          url.includes('.mpd') || 
          url.includes('.mp4') || 
          url.includes('videoplayback') ||
          url.includes('mime=video') ||
          url.includes('mime=audio');

        if (isMedia && !foundStream) {
          foundStream = details.url;
          streamHeaders = details.requestHeaders || {};
        }
        callback({});
      };

      try {
        sess.webRequest.onBeforeRequest(filter, listener);
      } catch (e) {}

      win.loadURL(targetUrl).catch(() => {});

      let checks = 0;
      const maxChecks = Math.floor(timeoutMs / 500);

      const interval = setInterval(async () => {
        checks++;
        if (foundStream) {
          clearInterval(interval);
          let title = 'Downloaded Media';
          try {
            title = await win.webContents.executeJavaScript('document.title');
            title = title.replace(/ \| TikTok| - Twitch| - YouTube| - Facebook/gi, '').trim();
          } catch (e) {}

          let stealthCookiePath = null;
          let cookieHeader = '';
          try {
            const cookies = await sess.cookies.get({ url: targetUrl });
            if (cookies && cookies.length > 0) {
              cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
              let netscape = "# Netscape HTTP Cookie File\n";
              for (const c of cookies) {
                const domain = c.domain.startsWith('.') ? c.domain : `.${c.domain}`;
                const flag = domain.startsWith('.') ? "TRUE" : "FALSE";
                const p = c.path;
                const secure = c.secure ? "TRUE" : "FALSE";
                const exp = c.expirationDate ? Math.floor(c.expirationDate) : 0;
                netscape += `${domain}\t${flag}\t${p}\t${secure}\t${exp}\t${c.name}\t${c.value}\n`;
              }
              const outDir = path.join(os.tmpdir(), 'livevault-temp');
              if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
              stealthCookiePath = path.join(outDir, `interceptor_${Date.now()}.txt`);
              fs.writeFileSync(stealthCookiePath, netscape);
            }
          } catch (e) {}

          try {
            sess.webRequest.onBeforeRequest(filter, null);
          } catch (e) {}

          if (!win.isDestroyed()) win.close();

          // Use rawUrl for manifests (.m3u8, .mpd), direct video files (.mp4), or signed YouTube videoplayback streams
          const isManifestOrFile = foundStream.includes('.m3u8') || 
                                   foundStream.includes('.mpd') || 
                                   foundStream.includes('.mp4') || 
                                   foundStream.includes('videoplayback');

          resolve({
            success: true,
            rawUrl: isManifestOrFile ? foundStream : null,
            title: title || 'Media Stream',
            cookies: cookieHeader,
            stealthCookiePath: stealthCookiePath,
            userAgent: DEFAULT_USER_AGENT,
            headers: streamHeaders,
            isLive: foundStream.includes('.m3u8') || targetUrl.includes('/live')
          });
        } else if (checks >= maxChecks) {
          clearInterval(interval);
          try {
            sess.webRequest.onBeforeRequest(filter, null);
          } catch (e) {}
          if (!win.isDestroyed()) win.close();
          resolve({ success: false, error: 'NO_STREAM_FOUND' });
        }
      }, 500);
    });
  }
}

module.exports = new NetworkInterceptor();
