export type DownloadStatus = 'pending' | 'downloading' | 'paused' | 'completed' | 'error';

export interface DownloadTask {
  id: string;
  url: string;
  title?: string;
  status: DownloadStatus;
  progress: number;
  speed: string;
  eta: string;
  size: string;
  destination: string;
  errorMsg?: string;
  options: DownloadOptions;
  thumbnail?: string; // Random placeholder or generated
  createdAt?: number;
  finishedAt?: number;
  /** True when the app was closed while this download was running. */
  interrupted?: boolean;
}

/** Download record persisted by the main process (no live speed/ETA). */
export interface StoredTask {
  id: string;
  url: string;
  title?: string;
  status: DownloadStatus;
  progress?: number;
  size?: string;
  destination?: string;
  errorMsg?: string;
  options: DownloadOptions;
  createdAt?: number;
  finishedAt?: number;
  interrupted?: boolean;
}

export interface AppSettings {
  maxConcurrent: number;
  /** 0 means unlimited. Applied per download. */
  speedLimitKBps: number;
  proxy: string;
  language: 'en' | 'fr';
  defaultCookieBrowser: string;
}

export interface DownloadOptions {
  format: 'eco' | 'optimized' | 'master' | 'audio' | 'video_only' | 'video_all';
  resolution?: '1080' | '720' | '480' | '360';
  useCookies: boolean;
  cookieBrowser?: string;
  cookieFilePath?: string;
  ghostMode: boolean;
  relentlessMode: boolean;
  autoCut: boolean;
  outputFolder?: string;
  language?: 'en' | 'fr';
  /** Display title known when the download was added (e.g. from the preview). */
  title?: string;
  isLive?: boolean;
  captureFromStart?: boolean;
  /** Explicitly enabled only by the browser extension's direct-stream action. */
  interceptMode?: 'raw';
  rawUrl?: string;
  cookies?: string;
  customCookies?: string;
  /** Browser session passed only after an explicit extension consent. */
  includeBrowserSession?: boolean;
  rawHeaders?: Record<string, string>;
}
