// Design preview only: when the page is opened in a plain browser (vite dev
// server, no Electron), this stands in for the main process with sample
// downloads in every state. It is never part of a production build.
import { DownloadOptions, LiveRequest, StoredTask } from '../types';
import { version } from '../../package.json';

const thumb = (a: string, b: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="160" height="90" fill="url(#g)"/></svg>`)}`;

const params = new URLSearchParams(location.search);
const english = params.get('lang') === 'en';
/** Sample titles in the language of the preview. */
const tr = (fr: string, en: string) => (english ? en : fr);
const DIR = tr('D:\\Téléchargements', 'D:\\Downloads');
const base: DownloadOptions = { format: 'video_all', resolution: '1080', useCookies: false, ghostMode: false, relentlessMode: false, autoCut: false, outputFolder: DIR };
const now = Date.now();
const MIN = 60_000;

const tasks: StoredTask[] = [
  { id: 'live1', url: 'https://www.twitch.tv/novaplays', title: tr('NovaPlays · Marathon caritatif, jour 2', 'NovaPlays · Charity marathon, day 2'), status: 'downloading', progress: 0, size: '1.82GiB', createdAt: now - 52 * MIN, options: { ...base, format: 'optimized', isLive: true, category: 'video', thumbnail: thumb('#7c3aed', '#1e1b4b') } },
  { id: 'vid1', url: 'https://www.youtube.com/watch?v=abc', title: tr('Documentaire : les abysses, voyage au fond des océans (4K)', 'Documentary: the abyss, a journey to the ocean floor (4K)'), status: 'downloading', progress: 62, size: '2.31GiB', createdAt: now - 6 * MIN, options: { ...base, category: 'video', thumbnail: thumb('#0e7490', '#022c22') } },
  { id: 'file1', url: 'https://releases.ubuntu.com/24.04/ubuntu-24.04.1-desktop-amd64.iso', title: 'ubuntu-24.04.1-desktop-amd64.iso', status: 'downloading', progress: 38, size: '5.80GiB', createdAt: now - 3 * MIN, options: { ...base, engine: 'aria2', category: 'programs', fileName: 'ubuntu-24.04.1-desktop-amd64.iso' } },
  { id: 'tor1', url: 'magnet:?xt=urn:btih:0123456789abcdef', title: 'Big Buck Bunny (1080p)', status: 'downloading', progress: 17, size: '680MiB', createdAt: now - 2 * MIN, options: { ...base, engine: 'aria2', category: 'video', torrentFile: 'bbb.torrent' } },
  { id: 'wait1', url: 'https://vimeo.com/123456', title: tr('Conférence : concevoir pour la lenteur', 'Talk: designing for slowness'), status: 'pending', createdAt: now - 1 * MIN, options: { ...base, category: 'video', resolution: '720', thumbnail: thumb('#b45309', '#451a03') } },
  { id: 'wait2', url: 'https://example.org/archives/photos-2026.zip', title: 'photos-2026.zip', status: 'pending', createdAt: now - 1 * MIN, options: { ...base, engine: 'aria2', category: 'compressed' } },
  { id: 'pause1', url: 'https://www.youtube.com/watch?v=def', title: tr('Concert intégral, tournée 2025', 'Full concert, 2025 tour'), status: 'paused', progress: 44, size: '1.10GiB', createdAt: now - 80 * MIN, options: { ...base, category: 'video', thumbnail: thumb('#be123c', '#4c0519') } },
  { id: 'pause2', url: 'https://example.org/manuel.pdf', title: tr('manuel-utilisateur.pdf', 'user-manual.pdf'), status: 'paused', interrupted: true, progress: 81, size: '48.2MiB', createdAt: now - 300 * MIN, options: { ...base, engine: 'aria2', category: 'documents' } },
  { id: 'done1', url: 'https://www.youtube.com/watch?v=ghi', title: tr('VOD du tournoi, finale complète', 'Tournament VOD, full final'), status: 'completed', progress: 100, size: '3.42GiB', destination: `${DIR}\\VOD du tournoi, finale complète.mp4`, createdAt: now - 200 * MIN, finishedAt: now - 170 * MIN, options: { ...base, outputProfile: 'twitch', category: 'video', thumbnail: thumb('#15803d', '#052e16') }, twitchReport: { state: 'ready', reencoded: false, canReencode: true, checks: [{ id: 'video', level: 'ok', value: 'H.264 High, 1920x1080, 60 fps' }, { id: 'audio', level: 'ok', value: 'AAC, 48 kHz, stereo' }, { id: 'bitrate', level: 'ok', value: '5 800 kb/s' }, { id: 'keyframes', level: 'ok', value: '2.0 s' }] } },
  { id: 'done2', url: 'https://soundcloud.com/artist/track', title: tr('Session live, face B', 'Live session, side B'), status: 'completed', progress: 100, size: '9.6MiB', destination: `${DIR}\\Session live, face B.m4a`, createdAt: now - 26 * 60 * MIN, finishedAt: now - 26 * 60 * MIN, options: { ...base, format: 'audio', category: 'music' } },
  { id: 'done3', url: 'https://example.org/setup.exe', title: 'setup-3.2.1.exe', status: 'completed', progress: 100, size: '212MiB', destination: `${DIR}\\setup-3.2.1.exe`, createdAt: now - 3 * 24 * 60 * MIN, finishedAt: now - 3 * 24 * 60 * MIN, options: { ...base, engine: 'aria2', category: 'programs' } },
  { id: 'err1', url: 'https://www.youtube.com/watch?v=private', title: tr('Vidéo privée', 'Private video'), status: 'error', errorMsg: 'ERROR: [youtube] private: Private video. Sign in if you\'ve been granted access to this video', createdAt: now - 40 * MIN, finishedAt: now - 40 * MIN, options: { ...base, category: 'video' } },
];

const settings = {
  maxConcurrent: 3, speedLimitKBps: 0, proxy: '', language: english ? 'en' : 'fr', defaultCookieBrowser: 'chrome', organizeByCategory: false,
  clipboardMonitor: false, notifications: true, theme: 'system', closeToTray: true, launchAtStartup: false,
  scheduleEnabled: false, scheduleStart: '02:00', scheduleStop: '08:00', liveOutsideSchedule: false, afterDone: 'none', siteRules: [], outputProfile: 'best', twitchBitrateKbps: 6000,
};

/** True when the saved channels will start the sample recording themselves (see checkLive). */
const channelRecords = () => { try { return JSON.parse(localStorage.getItem('social_channels') || '[]').some((channel: { url: string; enabled: boolean }) => /novaplays/.test(channel.url) && channel.enabled); } catch { return false; } };
/** Id of the recording started by the channel list, fed with progress like the sample one. */
let liveId = 'live1';
let recordingNova = false;

const listeners: Record<string, Array<(data: unknown) => void>> = {};
const emit = (channel: string, data: unknown) => (listeners[channel] || []).forEach(listener => listener(data));

const fixed: Record<string, unknown> = {
  getTasks: async () => (params.has('empty') ? [] : channelRecords() ? tasks.filter(task => task.id !== 'live1') : tasks),
  getSettings: async () => settings,
  setSettings: async (patch: object) => Object.assign(settings, patch),
  getLicenseStatus: async () => ({ status: params.get('plan') || 'TRIAL', key: '', trialDaysLeft: 9, trialDays: 14, limits: { maxChannels: params.get('plan') === 'FREE' ? 1 : 50 } }),
  getQueueState: async () => ({ waiting: ['wait1', 'wait2'], held: false }),
  getWatchlist: async () => [{ id: 'w1', url: 'https://www.twitch.tv/novaplays', name: 'NovaPlays' }, { id: 'w2', url: 'https://www.youtube.com/@atlasdocs', name: 'Atlas Docs' }],
  getFreeSpace: async () => ({ free: 212 * 1024 ** 3, total: 931 * 1024 ** 3 }),
  getAppVersion: async () => version,
  getDownloadsPath: async () => DIR,
  getFileChoices: async () => [],
  getAccounts: async () => [],
  getBridgeStatus: async () => ({ port: 5123, paired: false, known: false }),
  probeUrl: async () => ({ kind: 'media' }),
  // One sample channel is live, to show the state in the list of channels.
  checkLive: async (url: string) => (/novaplays/.test(url) ? (recordingNova ? { state: 'recording', id: liveId } : { state: 'live', liveId: 'n1' }) : { state: 'offline' }),
  recordLive: async ({ url, title, options }: LiveRequest) => {
    recordingNova = true;
    liveId = `live-${Date.now()}`;
    emit('onDownloadAdded', { id: liveId, url, title, options: { ...base, ...options, isLive: true } });
    return { id: liveId };
  },
  stopLive: (id: string) => { if (id === liveId) recordingNova = false; emit('onDownloadComplete', { id }); },
  getVideoInfo: async () => new Promise(resolve => setTimeout(() => resolve({ success: true, title: tr('Exemple : une vidéo de démonstration', 'Example: a demo video'), isLive: false, duration: '12:34', extractor: 'youtube', filesize: 734003200, thumbnail: thumb('#0b7a75', '#0c1214') }), 900)),
};

export function installMockApi() {
  // Lets a design check open the dialogs: __mockEmit('onBrowserLinks', {...}).
  (window as unknown as { __mockEmit: typeof emit }).__mockEmit = emit;
  (window as unknown as { electronAPI: unknown }).electronAPI = new Proxy(fixed, {
    get(target, name: string) {
      if (name in target) return target[name];
      if (name.startsWith('on')) {
        return (callback: (data: unknown) => void) => {
          (listeners[name] ||= []).push(callback);
          return () => { listeners[name] = listeners[name].filter(item => item !== callback); };
        };
      }
      return async () => undefined;
    },
  });

  // Keeps the running rows alive so the bars and the speed curve can be judged.
  let tick = 0;
  const slices: number[] = Array.from({ length: 16 }, (_, index) => (index < 5 ? 1 : index < 9 ? 0.4 : 0.05));
  setInterval(() => {
    tick += 1;
    const wave = (baseRate: number, spread: number) => (baseRate + Math.sin(tick / 3) * spread + Math.random() * spread * 0.4).toFixed(2);
    emit('onDownloadProgress', { id: liveId, percent: 0, speed: `${wave(0.78, 0.1)}MiB/s (Live)`, eta: '', size: `${(1.82 + tick * 0.0008).toFixed(2)}GiB` });
    emit('onDownloadProgress', { id: 'vid1', percent: Math.min(99, 62 + tick * 0.05), speed: `${wave(11.2, 2.5)}MiB/s`, eta: '01:12', size: '2.31GiB' });
    emit('onDownloadProgress', { id: 'file1', percent: Math.min(99, 38 + tick * 0.04), speed: `${wave(24.6, 4)}MiB/s`, eta: '02:31', size: '5.80GiB' });
    emit('onDownloadProgress', { id: 'tor1', percent: Math.min(99, 17 + tick * 0.02), speed: `${wave(3.1, 0.9)}MiB/s`, eta: '03:40', size: '680MiB' });
    for (let index = 0; index < slices.length; index += 1) slices[index] = Math.min(1, slices[index] + Math.random() * 0.01);
    emit('onDownloadSegments', { id: 'file1', segments: [...slices], connections: 16 });
  }, 1000);
}
