import { DownloadTask } from './types';

type Translate = (key: string) => string;
type Lang = 'en' | 'fr';

/** Best human-readable name: known title, then file name, then the URL. */
export function taskTitle(task: Pick<DownloadTask, 'title' | 'destination' | 'url'>): string {
  if (task.title && task.title.trim()) return task.title.trim();
  if (task.destination) {
    const fileName = task.destination.split(/[\\/]/).pop();
    if (fileName) return fileName;
  }
  return task.url;
}

export type TaskKind = 'media' | 'file' | 'torrent';

/** Which of the three engines handles the download. */
export function taskKind(task: Pick<DownloadTask, 'url' | 'options'>): TaskKind {
  if (task.options.torrentFile || /^magnet:/i.test(task.url) || /\.(torrent|metalink|meta4)([?#]|$)/i.test(task.url)) return 'torrent';
  return task.options.engine === 'aria2' ? 'file' : 'media';
}

export type StatusGroup = 'active' | 'waiting' | 'done';

export function statusGroup(task: Pick<DownloadTask, 'status'>): StatusGroup {
  if (task.status === 'downloading') return 'active';
  return task.status === 'pending' || task.status === 'paused' ? 'waiting' : 'done';
}

/** Running first, then waiting in start order, then paused, then finished (newest first). */
export function sortTasks(tasks: DownloadTask[], queueOrder: string[]): DownloadTask[] {
  const position = new Map(queueOrder.map((id, index) => [id, index]));
  const rank = (task: DownloadTask) => {
    if (task.status === 'downloading') return 0;
    if (task.status === 'pending') return 1;
    return task.status === 'paused' ? 2 : 3;
  };
  const moment = (task: DownloadTask) => task.finishedAt || task.createdAt || 0;
  return tasks.slice().sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    if (rank(a) === 1) return (position.get(a.id) ?? -1) - (position.get(b.id) ?? -1);
    return rank(a) === 3 ? moment(b) - moment(a) : (b.createdAt || 0) - (a.createdAt || 0);
  });
}

/** Site of a link, without "www."; empty for local files. */
export function hostOf(url: string): string {
  if (/^magnet:/i.test(url)) return 'magnet';
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'file:' ? '' : hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const UNIT_STEP: Record<string, number> = { B: 0, KiB: 1, MiB: 2, GiB: 3, TiB: 4 };
const UNIT_NAMES: Record<Lang, string[]> = {
  en: ['B', 'KB', 'MB', 'GB', 'TB'],
  fr: ['o', 'Ko', 'Mo', 'Go', 'To'],
};
const MEASURE = /(\d+(?:\.\d+)?)\s?(KiB|MiB|GiB|TiB|B)\b/g;

function formatAmount(value: number, step: number, lang: Lang): string {
  const digits = step === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  const text = value.toFixed(digits);
  return `${lang === 'fr' ? text.replace('.', ',') : text} ${UNIT_NAMES[lang][step]}`;
}

/** Sizes and speeds as the engines write them ("11.20MiB/s") in the units people read ("11,2 Mo/s"). */
export function prettyUnits(text: string, lang: Lang): string {
  return (text || '').replace(MEASURE, (_match, amount: string, unit: string) => formatAmount(Number(amount), UNIT_STEP[unit], lang));
}

export function formatBytes(bytes: number, lang: Lang): string {
  let value = Math.max(0, Number(bytes) || 0);
  let step = 0;
  while (value >= 1024 && step < 4) {
    value /= 1024;
    step++;
  }
  return formatAmount(value, step, lang);
}

/** Bytes per second read from a speed text; 0 when it is a status phrase. */
export function parseRate(text: string): number {
  const match = /(\d+(?:\.\d+)?)\s?(KiB|MiB|GiB|TiB|B)\/s/.exec(text || '');
  return match ? Number(match[1]) * 1024 ** UNIT_STEP[match[2]] : 0;
}

/** Time of day for today, the date otherwise. */
export function whenLabel(timestamp: number | undefined, lang: Lang): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${time}`;
}

export function elapsedLabel(since: number | undefined, lang: Lang): string {
  if (!since) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60000));
  if (minutes < 1) return lang === 'fr' ? 'moins d\'une minute' : 'under a minute';
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${String(minutes % 60).padStart(2, '0')} min` : `${minutes} min`;
}

/** A picture from a site is shown only when it is a web address (never file:, data: or a network share). */
export function remoteImage(url: unknown): string {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
}

export type Tone = 'err' | 'warn' | 'muted';

const ERROR_KEYS: Array<[test: (message: string) => boolean, key: string, tone: Tone]> = [
  [m => m.includes('PLAN_PRO_ONLY'), 'ERR_PLAN_PRO_ONLY', 'warn'],
  [m => m.includes('PLAN_LIVE_LIMIT'), 'ERR_PLAN_LIVE_LIMIT', 'warn'],
  [m => m.includes('FOLDER_NOT_ALLOWED'), 'ERR_FOLDER_NOT_ALLOWED', 'warn'],
  [m => m.includes('FILE_NOT_ALLOWED'), 'ERR_FILE_NOT_ALLOWED', 'warn'],
  [m => m.includes('ALREADY_IN_LIST') || /InfoHash.*already registered/i.test(m), 'ERR_ALREADY_IN_LIST', 'warn'],
  [m => m.includes('ARIA2_MISSING'), 'ERR_ARIA2_MISSING', 'err'],
  [m => m.includes('ARIA2_PROXY_UNSUPPORTED'), 'ERR_ARIA2_PROXY', 'warn'],
  [m => m.includes('ARIA2_TORRENT_PROXY'), 'ERR_TORRENT_PROXY', 'warn'],
  [m => m.includes('ARIA2_NOT_A_FILE'), 'ERR_PAGE_NOT_FILE', 'warn'],
  [m => m.startsWith('ARIA2|32|'), 'ERR_CHECKSUM_MISMATCH', 'err'],
  [m => m.startsWith('ARIA2'), 'ERR_ARIA2_FAILED', 'err'],
  [m => m.includes('SUB_ONLY'), 'SUB_ONLY', 'warn'],
  [m => m.includes('RESTRICTED'), 'RESTRICTED', 'warn'],
  [m => m.includes('IP_BLOCKED'), 'IP_BLOCKED', 'err'],
  [m => m.includes('DISK_FULL'), 'DISK_FULL', 'err'],
  [m => m.includes('OFFLINE'), 'OFFLINE', 'muted'],
  [m => m.includes('FFMPEG_MISSING'), 'FFMPEG_MISSING', 'err'],
  [m => m.includes('LIVE_START_TIMEOUT'), 'ERR_LIVE_START_TIMEOUT', 'warn'],
  [m => m.includes('BOT_CHECK'), 'ERR_BOT_CHECK', 'warn'],
  [m => m.includes('NEEDS_COOKIES'), 'ERR_NEEDS_COOKIES', 'warn'],
  [m => m.includes('PLATFORM_BLOCKED'), 'ERR_PLATFORM_BLOCKED', 'err'],
  [m => m.includes('Annulé') || m.includes('CANCELED'), 'CANCELED', 'muted'],
];

/** What went wrong, in words: one list for the whole app. */
export function humanError(errorMsg: string | undefined, t: Translate): { text: string; tone: Tone } {
  const message = errorMsg || '';
  const found = ERROR_KEYS.find(([test]) => test(message));
  return found ? { text: t(found[1]), tone: found[2] } : { text: t('SYSTEM_ERROR'), tone: 'err' };
}
