'use strict';

const { ytDlpProcess } = require('./js-runtime');
const { trackRun } = require('./yt-dlp-runs');
const { useCookieFile } = require('./cookie-vault');
const { hideSecrets } = require('./private-config');
const { networkArguments } = require('./settings');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { USER_AGENTS } = require('./user-agents');

/**
 * YtDlpManager methods for TikTok photo posts: audio + slideshow turned into a
 * video with ffmpeg. Mixed into the manager.
 */
class TikTokPhotoTasks {
  async _executeTikTokPhotoProcess(id, url, options, workDir, downloadsDir) {
      const ytDlpPath = this.getYtDlpPath();
      const unpackedFfmpeg = this.getFfmpegDir();

      const fileNameTemplate = options.relentlessMode ? `%(title).70s [%(id)s]-%(epoch)s.%(ext)s` : `%(title).70s [%(id)s].%(ext)s`;

      const audioArgs = [
          url,
          '--ffmpeg-location', unpackedFfmpeg,
          '--newline',
          '-c',
          '-P', `home:${workDir}`,
          '--no-playlist',
          '--restrict-filenames',
          '-f', 'bestaudio',
          '--recode-video', 'mp4',
          '-o', fileNameTemplate
      ];

      const thumbArgs = [
          url,
          '--ffmpeg-location', unpackedFfmpeg,
          '--newline',
          '-c',
          '-P', `home:${workDir}`,
          '--no-playlist',
          '--restrict-filenames',
          '--write-all-thumbnails',
          '--skip-download',
          '-o', fileNameTemplate
      ];

      if (options.ghostMode) {
          const agent = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
          const ghostArgs = ['--user-agent', agent, '--sleep-requests', '1'];
          audioArgs.push(...ghostArgs);
          thumbArgs.push(...ghostArgs);
      }
      
      // The same proxy and speed limit as any other download.
      const network = networkArguments(this.getSettings());
      audioArgs.push(...network);
      thumbArgs.push(...network);

      if (options.useCookies) {
          if (options.cookieBrowser === 'file' && options.cookieFilePath) {
             const cookieFile = useCookieFile(options.cookieFilePath);
             audioArgs.push('--cookies', cookieFile);
             thumbArgs.push('--cookies', cookieFile);
          } else {
             const browser = options.cookieBrowser || 'chrome';
             audioArgs.push('--cookies-from-browser', browser);
             thumbArgs.push('--cookies-from-browser', browser);
          }
      }

      try {
          this.sendLog(id, `[TikTok] Étape 1/3: Téléchargement du son (MP4)...`);
          await this._runProcessAsync(id, ytDlpPath, audioArgs, 'Téléchargement Audio');
          
          const taskObj = this.tasks.get(id);
          if (!taskObj || taskObj.isCancelled || taskObj.isPaused) return;

          this.sendLog(id, `[TikTok] Étape 2/3: Téléchargement des images...`);
          await this._runProcessAsync(id, ytDlpPath, thumbArgs, 'Téléchargement Images');
          
          if (!taskObj || taskObj.isCancelled || taskObj.isPaused) return;
          
          this.sendLog(id, `[TikTok] Étape 3/3: Assemblage FFmpeg...`);
          
          let finalMp4 = null;
          const files = fs.readdirSync(workDir);
          for(const f of files) {
              if (f.endsWith('.mp4')) {
                  finalMp4 = path.join(workDir, f);
                  break;
              }
          }
          
          if (finalMp4) {
              this._convertTikTokPhotoToVideo(id, finalMp4, downloadsDir);
          } else {
               this.sendLog(id, `[TikTok] Erreur: Audio MP4 introuvable.`);
               this._finishTask(id, 'failed', 'AUDIO_MISSING');
          }

      } catch (err) {
          const task = this.tasks.get(id);
          if (err.message === 'CANCELLED') {
              if (task && task.isPaused) {
                 this.sendLog(id, '[TikTok] Processus arrêté (pause).');
                 return;
              }
               this._finishTask(id, 'cancelled');
              return;
          }
           this.sendLog(id, `[TikTok] Erreur: ${err.message}`);
           this._finishTask(id, 'failed', `SYSTEM_ERROR|${err.message}`);
      }
  }

  _runProcessAsync(id, bin, args, context) {
      return new Promise((resolve, reject) => {
          const run = hideSecrets(args);
          const proc = trackRun(spawn(bin, ...ytDlpProcess(bin, run.args)));
          proc.on('close', run.dispose);
          proc.on('error', run.dispose);
          this.processes.set(id, proc);
          
          proc.stdout.on('data', (data) => {
             const output = data.toString();
             if (output.includes('[download]') && !output.includes('Destination')) {
                 let percent = null;
                 const percentMatch = output.match(/([\d\.]+)%/);
                 if (percentMatch) percent = parseFloat(percentMatch[1]);
                 if (percent !== null) {
                     this.sendToWindow('download-progress', { id, percent, speed: context, eta: '', size: '' });
                 }
             }
          });
          
          proc.stderr.on('data', () => {});
          
          proc.on('close', (code) => {
              this.processes.delete(id);
              const task = this.tasks.get(id);
              if (task && (task.isCancelled || task.isPaused)) {
                  reject(new Error('CANCELLED'));
               } else if (code === 0) {
                  resolve();
              } else {
                  reject(new Error(`Exit Code ${code}`));
              }
          });
          
          proc.on('error', (err) => {
              this.processes.delete(id);
              reject(err);
          });
      });
  }

  _convertTikTokPhotoToVideo(id, audioDest, realDownloadsDir) {
      const dir = path.dirname(audioDest);
      
      this.sendLog(id, `Fusion Vidéo/Audio en cours via FFmpeg (TikTok Photo)...`);
      this.sendToWindow('download-progress', {
           id, percent: 100, speed: 'Assemblage ffmpeg...', eta: 'Patientez', size: ''
      });

      let images = [];
      let finalAudioDest = audioDest;
      
      try {
          const files = fs.readdirSync(dir);
          for (const file of files) {
              const fullPath = path.join(dir, file);
              if (file.endsWith('.jpeg') || file.endsWith('.jpg') || file.endsWith('.webp') || file.endsWith('.png')) {
                  images.push(fullPath);
              } else if (!fullPath.endsWith('.mp4') && (file.endsWith('.mp3') || file.endsWith('.m4a') || file.endsWith('.wav'))) {
                  finalAudioDest = fullPath;
              }
          }
      } catch(e) {
          this.sendLog(id, `Erreur lecture dossier tmp: ${e.message}`);
      }

      if (images.length === 0) {
          this.sendLog(id, `Aucune image trouvée. Transfert du fichier audio uniquement.`);
          const fallbackDest = path.join(realDownloadsDir, path.basename(finalAudioDest));
          try {
              fs.renameSync(finalAudioDest, fallbackDest);
              this.destinations.set(id, fallbackDest);
              this.sendToWindow('download-destination', { id, fallbackDest });
          } catch(e) {}
           this._validateMediaFile(fallbackDest).then(valid => {
             this._finishTask(id, valid ? 'completed' : 'failed', valid ? undefined : 'INVALID_MEDIA_OUTPUT');
           });
          return;
      }

      const ffmpegBin = this.getFfmpegBin();
      const finalDestName = path.basename(finalAudioDest).replace(path.extname(finalAudioDest), '_FINAL.mp4');
      const finalDest = path.join(realDownloadsDir, finalDestName);
      
      let args = [];
      
      images.forEach((img) => {
          args.push('-loop', '1', '-t', '5', '-i', img);
      });
      
      args.push('-i', finalAudioDest);
      
      if (images.length > 1) {
          let filterComplex = '';
          for (let i = 0; i < images.length; i++) {
              filterComplex += `[${i}:v]`;
          }
          filterComplex += `concat=n=${images.length}:v=1:a=0[v]`;
          args.push('-filter_complex', filterComplex);
          args.push('-map', '[v]', '-map', `${images.length}:a`);
      } else {
          args.push('-map', '0:v', '-map', '1:a');
      }
      
      args.push('-c:v', 'libx264', '-c:a', 'copy', '-pix_fmt', 'yuv420p', '-shortest', '-y', finalDest);

      try {
          const proc = spawn(ffmpegBin, args);
          
          proc.stderr.on('data', () => {});

           proc.on('error', (err) => {
               this.sendLog(id, `Erreur FFmpeg (Photo): ${err.message}`);
               this._finishTask(id, 'failed', 'PROCESS_ERROR');
           });
          
           proc.on('close', async (code) => {
               if (!this.tasks.has(id)) return;
               if (code === 0 && fs.existsSync(finalDest)) {
                   this.sendLog(id, `Vidéo TikTok générée avec succès !`);
                   this.destinations.set(id, finalDest);
                   this.sendToWindow('download-destination', { id, dest: finalDest });
              } else {
                  this.sendLog(id, `Erreur FFmpeg (Code ${code}).`);
                  try {
                      const rescueDest = path.join(realDownloadsDir, path.basename(finalAudioDest));
                      fs.renameSync(finalAudioDest, rescueDest);
                      this.destinations.set(id, rescueDest);
                  } catch(e){}
              }
              
              try { fs.rmSync(dir, { recursive: true, force: true }); } catch(e){}
              
               const valid = code === 0 && await this._validateMediaFile(this.destinations.get(id));
               this._finishTask(id, valid ? 'completed' : 'failed', valid ? undefined : 'INVALID_MEDIA_OUTPUT');
           });
      } catch(e) {
           this.sendLog(id, `Crash FFmpeg Spawn: ${e.message}`);
           this._finishTask(id, 'failed', 'PROCESS_ERROR');
      }
  }
}

module.exports = TikTokPhotoTasks;
