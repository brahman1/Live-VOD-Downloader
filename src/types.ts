export type DownloadCategory = 'video' | 'music' | 'documents' | 'compressed' | 'programs' | 'images' | 'other';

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
  /** Completed fraction (0..1) of each slice of the file (aria2 downloads). */
  segments?: number[];
  /** Open connections for this download (aria2 downloads). */
  connections?: number;
}

/** Result of probing a link before download. */
export interface UrlProbe {
  kind: 'file' | 'media';
  fileName?: string;
  size?: number | null;
  resumable?: boolean | null;
  contentType?: string;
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
  organizeByCategory: boolean;
  clipboardMonitor: boolean;
  notifications: boolean;
  scheduleEnabled: boolean;
  /** HH:MM, local time. */
  scheduleStart: string;
  scheduleStop: string;
  afterDone: 'none' | 'sleep' | 'shutdown';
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
  /** 'aria2' for plain files (multi-connection); yt-dlp otherwise. */
  engine?: 'ytdlp' | 'aria2';
  /** Suggested file name for aria2 downloads. */
  fileName?: string;
  /** Set by the main process when the download is added. */
  category?: DownloadCategory;
  /** Folder chosen by the user, before any per-category sub-folder. */
  baseFolder?: string;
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

/** Links sent by the browser extension (captured download, right-click, whole page). */
export interface BrowserLinks {
  source: 'download' | 'link' | 'page';
  pageUrl: string;
  referer: string;
  cookies: string;
  links: Array<{ url: string; fileName: string; text: string; size: number | null }>;
}

export interface BridgeStatus {
  port: number | null;
  paired: boolean;
}
