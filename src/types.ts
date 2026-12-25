export type DownloadCategory = 'video' | 'music' | 'documents' | 'compressed' | 'programs' | 'images' | 'other';

export type DownloadStatus = 'pending' | 'downloading' | 'paused' | 'completed' | 'error';

export type OutputProfile = 'best' | 'twitch';

/** One point of the "Ready for Twitch" control. */
export interface TwitchCheck {
  id: 'video' | 'audio' | 'bitrate' | 'sync' | 'duration' | 'keyframes' | 'frames' | 'chain';
  level: 'ok' | 'usable' | 'warn' | 'fail';
  /** Measured value, language-neutral. */
  value: string;
}

export interface TwitchReport {
  state: 'ready' | 'check' | 'incompatible';
  checks: TwitchCheck[];
  reencoded: boolean;
  encoder?: string;
  canReencode: boolean;
}

/** What a watched channel is doing: "unknown" when the site could not be asked. */
export interface LiveAnswer {
  state: 'live' | 'offline' | 'unknown' | 'recording';
  /** Tells one live of the channel from the next. */
  liveId?: string;
  /** The recording under way ("recording"). */
  id?: string;
  code?: string;
}

export interface LiveRequest {
  url: string;
  title: string;
  liveId?: string;
  options: Partial<DownloadOptions>;
  /** Asked by the user, not by the watch. */
  manual?: boolean;
}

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
  twitchReport?: TwitchReport;
  /** Open connections for this download (aria2 downloads). */
  connections?: number;
}

/** Result of probing a link before download. */
export interface UrlProbe {
  kind: 'file' | 'media' | 'torrent';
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
  twitchReport?: TwitchReport;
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
  theme: 'system' | 'light' | 'dark';
  closeToTray: boolean;
  launchAtStartup: boolean;
  scheduleEnabled: boolean;
  /** HH:MM, local time. */
  scheduleStart: string;
  scheduleStop: string;
  /** Lives of watched channels are recorded at any hour. */
  liveOutsideSchedule: boolean;
  afterDone: 'none' | 'sleep' | 'shutdown';
  siteRules: SiteRule[];
  outputProfile: OutputProfile;
  twitchBitrateKbps: number;
}

export interface DownloadOptions {
  /** Left out: the default of the settings is used. */
  outputProfile?: OutputProfile;
  format: 'eco' | 'optimized' | 'master' | 'audio' | 'video_only' | 'video_all';
  resolution?: 'max' | '1080' | '720' | '480' | '360';
  useCookies: boolean;
  cookieBrowser?: string;
  cookieFilePath?: string;
  ghostMode: boolean;
  relentlessMode: boolean;
  autoCut: boolean;
  outputFolder?: string;
  /** Picture of the video, shown in the list. */
  thumbnail?: string;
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
  /** Published checksum checked by aria2 after download. */
  checksum?: string;
  /** Local .torrent / .metalink file handed to aria2. */
  torrentFile?: string;
  /** Connections per file (site rule). */
  connections?: number;
  /** Domain of the site rule applied to this download. */
  siteRule?: string;
  isLive?: boolean;
  captureFromStart?: boolean;
  /** Explicitly enabled only by the browser extension's direct-stream action. */
  interceptMode?: 'raw';
  rawUrl?: string;
  /** Where the browser was receiving the file from: tried when the link gives a web page instead. */
  fallbackUrl?: string;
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
  links: Array<{ url: string; finalUrl?: string; fileName: string; text: string; size: number | null }>;
  /** Set when the browser extension waits for the user's answer (see browserLinksDecision). */
  requestId?: string;
}

export interface BridgeStatus {
  port: number | null;
  /** A token exists. On a Mac one is made for Safari before any extension is there. */
  paired: boolean;
  /** A browser has shown it has the extension: what the screens go by. */
  known: boolean;
}

/** An account signed in from the app (electron/site-login.js). */
export interface AccountStatus {
  site: string;
  label: string;
  /** Hosts of that site's links. */
  hosts: string[];
  signedIn: boolean;
  /** Account name when the site exposes it (Twitch). */
  account: string | null;
}

export interface SignInResult {
  accounts: AccountStatus[];
  error?: 'UNKNOWN_SITE' | 'ALREADY_OPEN';
}

export interface SiteRule {
  domain: string;
  folder: string;
  /** 0 = default (16). */
  connections: number;
  /** '' = no browser cookies. */
  cookieBrowser: string;
}

export interface WatchItem {
  id?: string;
  url: string;
  name: string;
  outputFolder?: string;
  addedAt?: number;
  lastRecordingAt?: number | null;
}

export interface ChecksumResult {
  success: boolean;
  algo?: string;
  actual?: string;
  match?: boolean | null;
  error?: string;
}
