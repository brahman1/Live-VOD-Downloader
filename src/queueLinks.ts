import { DownloadOptions } from './types';

const PROBE_CONCURRENCY = 4;

export interface LinkToQueue {
  url: string;
  fileName?: string;
  /** Already known to be a plain file (a captured browser download): skip the probe. */
  knownFile?: boolean;
}

export interface QueueLinksContext {
  onStartDownload: (url: string, options: DownloadOptions) => string;
  outputFolder: string;
  licenseStatus: string;
  remainingDownloads: number;
  /** Browser context forwarded by the extension, for sites that check it. */
  referer?: string;
  cookies?: string;
}

export interface QueueLinksResult {
  queued: number;
  files: number;
  videos: number;
  skipped: number;
}

/**
 * Queues links in order: plain files go to aria2 (multi-connection), anything
 * else to yt-dlp. The free plan's remaining quota caps how many are queued.
 */
export async function queueLinks(links: LinkToQueue[], ctx: QueueLinksContext): Promise<QueueLinksResult> {
  const allowed = ctx.licenseStatus === 'FREE' ? Math.max(0, ctx.remainingDownloads) : links.length;
  const batch = links.slice(0, allowed);

  // Probe a few links at a time, but queue them in their original order.
  const probes: Array<{ kind: string; fileName?: string | null } | null> = new Array(batch.length).fill(null);
  for (let i = 0; i < batch.length; i += PROBE_CONCURRENCY) {
    const slice = batch.slice(i, i + PROBE_CONCURRENCY);
    const results = await Promise.all(slice.map(link => (link.knownFile
      ? Promise.resolve({ kind: 'file', fileName: link.fileName || null })
      : window.electronAPI?.probeUrl?.(link.url).catch(() => null))));
    results.forEach((probe, j) => { probes[i + j] = probe || null; });
  }

  const session: Partial<DownloadOptions> = {
    ...(ctx.referer ? { rawHeaders: { referer: ctx.referer } } : {}),
    ...(ctx.cookies ? { customCookies: ctx.cookies, includeBrowserSession: true } : {}),
  };
  const base: DownloadOptions = {
    format: 'video_all', useCookies: false, ghostMode: false, relentlessMode: false, autoCut: false,
    outputFolder: ctx.outputFolder, ...session,
  };

  let files = 0;
  let videos = 0;
  batch.forEach((link, index) => {
    const probe = probes[index];
    if (probe?.kind === 'file') {
      files++;
      const fileName = link.fileName || probe.fileName || undefined;
      ctx.onStartDownload(link.url, { ...base, format: 'master', engine: 'aria2', fileName, title: fileName });
    } else {
      videos++;
      ctx.onStartDownload(link.url, { ...base, resolution: ctx.licenseStatus === 'FREE' ? '720' : '1080' });
    }
  });
  return { queued: batch.length, files, videos, skipped: links.length - batch.length };
}
