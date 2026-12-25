import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { ClipboardPaste, X, Power, ArrowUpCircle, Loader2, Puzzle } from 'lucide-react';
import AddBar from './components/AddBar';
import BatchAdd from './components/BatchAdd';
import DownloadList, { StatusFilter } from './components/DownloadList';
import DetailPanel from './components/DetailPanel';
import Sidebar, { View } from './components/Sidebar';
import StatusBar from './components/StatusBar';
import Settings from './components/Settings';
import SupportModal from './components/SupportModal';
import ReviewCard, { ReviewChoice } from './components/ReviewCard';
import InterceptModal from './components/InterceptModal';
import TorrentFilesModal, { TorrentFileChoice } from './components/TorrentFilesModal';
import LicenseModal from './components/LicenseModal';
import ExtensionInstall from './components/ExtensionInstall';
import SocialHub, { ChannelSummary } from './components/SocialHub';
import Watchlist from './components/Watchlist';
import { autoRecorded, channelKey } from '../electron/watched-channels.js';
import LinksModal from './components/LinksModal';
import Tools from './components/Tools';
import { CategoryChoice } from './categories';
import { Button, Dialog, IconButton } from './components/ui';
import { parseRate } from './taskDisplay';
import { queueLinks } from './queueLinks';
import { DownloadTask, DownloadOptions, AppSettings, StoredTask, UrlProbe, DownloadCategory, BrowserLinks, BridgeStatus, WatchItem, ChecksumResult, AccountStatus, SignInResult, TwitchReport, LiveAnswer, LiveRequest } from './types';
import locales from './locales.json';
import { IS_MAC, TEXT_SUFFIX } from './platform';

type Unsubscribe = () => void;
export type QueueDirection = 'up' | 'down' | 'top' | 'bottom';
type AfterDoneState = { pending: boolean; action?: 'sleep' | 'shutdown'; seconds?: number };
type MenuCommand = 'settings' | 'downloads' | 'tools' | 'batch';

// Declare types for the electron preload interface
declare global {
  interface Window {
    electronAPI: {
      download: (id: string, url: string, options: DownloadOptions) => void;
      onDownloadProgress: (callback: (data: any) => void) => Unsubscribe;
      onDownloadDestination: (callback: (data: any) => void) => Unsubscribe;
      onDownloadError: (callback: (data: any) => void) => Unsubscribe;
      onDownloadComplete: (callback: (data: any) => void) => Unsubscribe;
      onLog: (callback: (data: {id: string|null, message: string}) => void) => Unsubscribe;
      getTasks: () => Promise<StoredTask[]>;
      probeUrl: (url: string) => Promise<UrlProbe>;
      onDownloadSegments: (callback: (data: { id: string; segments: number[]; connections: number }) => void) => Unsubscribe;
      onTwitchReport: (callback: (data: { id: string; report: TwitchReport; size: string }) => void) => Unsubscribe;
      reencodeTask: (id: string) => Promise<{ success: boolean; id?: string; error?: string }>;
      updateYtDlp: () => Promise<{ success: boolean; version: string; updated: boolean }>;
      onTorrentFiles: (callback: (data: TorrentFileChoice) => void) => Unsubscribe;
      getFileChoices: () => Promise<TorrentFileChoice[]>;
      selectTorrentFiles: (id: string, indexes: number[]) => Promise<{ success: boolean; error?: string }>;
      clearHistory: () => Promise<StoredTask[]>;
      getSettings: () => Promise<AppSettings>;
      setSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
      openTaskFile: (id: string) => Promise<{ success: boolean; error?: string }>;
      showTaskInFolder: (id: string) => Promise<{ success: boolean; error?: string }>;
      getQueueState: () => Promise<{ waiting: string[]; held: boolean }>;
      moveInQueue: (id: string, direction: QueueDirection) => Promise<boolean>;
      cancelAfterDone: () => Promise<boolean>;
      onQueueOrder: (callback: (data: { waiting: string[]; held: boolean }) => void) => Unsubscribe;
      onDownloadState: (callback: (data: { id: string; status: DownloadTask['status'] }) => void) => Unsubscribe;
      onDownloadMeta: (callback: (data: { id: string; category: DownloadCategory; outputFolder: string; outputProfile?: DownloadOptions['outputProfile'] }) => void) => Unsubscribe;
      onAfterDone: (callback: (data: AfterDoneState) => void) => Unsubscribe;
      onClipboardUrl: (callback: (data: { url: string; kind: string }) => void) => Unsubscribe;
      platform?: string;
      onMenuCommand?: (callback: (command: MenuCommand) => void) => Unsubscribe;
      onBrowserLinks: (callback: (data: BrowserLinks) => void) => Unsubscribe;
      browserLinksDecision?: (requestId: string, decision: 'accepted' | 'declined') => void;
      getBridgeStatus: () => Promise<BridgeStatus>;
      createPairingCode: () => Promise<{ code: string; expiresAt: number } | null>;
      extensionFolder: (action?: 'open' | 'copy' | 'copy-address') => Promise<{ success: boolean; path?: string; error?: string }>;
      revokeBridge: () => Promise<BridgeStatus>;
      getAccounts: () => Promise<AccountStatus[]>;
      nativeStatus?: () => Promise<{ browsers: number; shared?: number }>;
      onNativeStatus?: (callback: (status: { browsers: number; seen?: boolean }) => void) => () => void;
      browserSession?: (url: string) => Promise<{ file?: string; error?: string }>;
      cookieSources?: () => Promise<{ firefox: boolean }>;
      signInAccount: (site: AccountStatus['site']) => Promise<SignInResult>;
      signOutAccount: (site: AccountStatus['site']) => Promise<AccountStatus[]>;
      verifyChecksum: (id: string, expected?: string) => Promise<ChecksumResult>;
      grabSite: (url: string, options: { depth: 1 | 2 }) => Promise<{ success: boolean; data?: BrowserLinks; pages?: number; error?: string }>;
      selectTorrentFile: () => Promise<string | null>;
      revealProducedFile: (filePath: string) => Promise<{ success: boolean; error?: string }>;
      getWatchlist: () => Promise<WatchItem[]>;
      addToWatchlist: (item: WatchItem) => Promise<{ success: boolean; error?: string; list: WatchItem[] }>;
      removeFromWatchlist: (key: string) => Promise<WatchItem[]>;
      onWatchlistUpdated: (callback: (list: WatchItem[]) => void) => Unsubscribe;
      onDownloadAdded: (callback: (data: { id: string; url: string; options: DownloadOptions; title?: string }) => void) => Unsubscribe;
      cancelDownload: (id: string) => void;
      stopLive: (id: string) => void;
      pauseDownload: (id: string) => void;
      resumeDownload: (id: string) => void;
      checkLive: (url: string) => Promise<LiveAnswer>;
      recordLive: (request: LiveRequest) => Promise<{ id?: string; refused?: string }>;
      onWatchNow: (callback: () => void) => Unsubscribe;
      setTickedChannels?: (urls: string[]) => void;
      getVideoInfo: (url: string, options?: any) => Promise<{success: boolean, title?: string, thumbnail?: string, isLive?: boolean, filesize?: number, duration?: string, extractor?: string, error?: string}>;
      selectFolder: () => Promise<string | null>;
      getDownloadsPath: () => Promise<string>;
      selectCookieFile: () => Promise<string | null>;
      selectVideoFile: () => Promise<string | null>;
      ffmpegCut: (options: { input: string; start: string; end: string; mode: 'fast' | 'accurate'; outputPath: string }) => Promise<{ success: boolean; dest?: string; error?: string }>;
      removeDownload: (id: string) => void;
      getLicenseStatus: () => Promise<{status: string, key: string, stats: any}>;
      saveOutputFolder?: (folder: string) => void;
      /** Path on disk of a file dropped on the window. */
      pathForFile?: (file: File) => string;
      getFreeSpace?: (folder: string) => Promise<{ free: number; total: number } | null>;
    }
  }
}

function generateId() {
  return Math.random().toString(36).substring(2, 9);
}

function fromStoredTask(record: StoredTask): DownloadTask {
  return {
    ...record,
    progress: record.progress || 0,
    size: record.size || '',
    destination: record.destination || '',
    speed: '',
    eta: ''
  };
}

export type Translator = (key: string) => string;
export type Language = 'en' | 'fr';

export default function App() {
  const [view, setView] = useState<View>('downloads');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [category, setCategory] = useState<CategoryChoice>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showBatch, setShowBatch] = useState(false);
  const [watchlist, setWatchlist] = useState<WatchItem[]>([]);
  const previousList = useMemo(() => watchlist.map(item => item.url), [watchlist]);
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [freeSpace, setFreeSpace] = useState<number | null>(null);
  // Recent speeds of each running download, for the curve of the detail panel.
  const speedHistory = useRef(new Map<string, number[]>());
  // Video handed from the history to the cutter (nonce re-opens the same file).
  const [cutInput, setCutInput] = useState<{ path: string; nonce: number } | null>(null);
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [logs, setLogs] = useState<{id: string|null, message: string}[]>([]);
  const [showSupportWindow, setShowSupportWindow] = useState(false);
  const [showLicenseModal, setShowLicenseModal] = useState(false);
  const [licenseStatus, setLicenseStatus] = useState<string>('FREE');
  // Channels the plan records automatically; the figure comes from electron/plan.js with the status.
  const [maxChannels, setMaxChannels] = useState(1);
  // Days of Pro trial left while no key is active (0 once it is over).
  const [trialDaysLeft, setTrialDaysLeft] = useState(0);
  
  const [language, setLanguage] = useState<Language>('en');
  const [outputFolder, setOutputFolder] = useState<string>(() => localStorage.getItem('customOutputFolder') || '');
  const [defaultFolder, setDefaultFolder] = useState<string>('');

  const [updateError, setUpdateError] = useState<string | null>(null);
  // "Restart & install" was clicked: the button waits for the app to leave, or for an error.
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [appUpdate, setAppUpdate] = useState<{
    available: boolean;
    notAvailable: boolean;
    rateLimited: boolean;
    version: string;
    releaseNotes: string;
    downloadUrl?: string;
    downloading: boolean;
    percent: number;
    downloaded: boolean;
  }>({
    available: false,
    notAvailable: false,
    rateLimited: false,
    version: '',
    releaseNotes: '',
    downloading: false,
    percent: 0,
    downloaded: false
  });
  const [appVersion, setAppVersion] = useState<string>('1.2.0');
  // Torrents with several files, waiting for the user to pick which ones to download.
  const [fileChoices, setFileChoices] = useState<TorrentFileChoice[]>([]);
  const [interceptedVideo, setInterceptedVideo] = useState<{url: string, pageUrl?: string, mode?: 'page' | 'direct', cookies: string, headers?: Record<string, string>, isLive: boolean} | null>(null);

  const [browserLinks, setBrowserLinks] = useState<BrowserLinks | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [queueOrder, setQueueOrder] = useState<string[]>([]);
  const [queueHeld, setQueueHeld] = useState(false);
  const [afterDone, setAfterDone] = useState<AfterDoneState & { deadline?: number }>({ pending: false });
  const [afterDoneLeft, setAfterDoneLeft] = useState(0);
  const [clipboardOffer, setClipboardOffer] = useState<{ url: string; kind: string } | null>(null);
  const [reviewAsk, setReviewAsk] = useState(false);
  // A link handed to the link bar from outside (clipboard); nonce re-triggers the same URL.
  const [incomingUrl, setIncomingUrl] = useState<{ url: string; nonce: number; cookies?: string } | null>(null);

  const t: Translator = (key) => {
    const texts = locales[language] as Record<string, string>;
    return (TEXT_SUFFIX && texts[`${key}${TEXT_SUFFIX}`]) || texts[key] || key;
  };

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await window.electronAPI?.setSettings?.(patch);
    if (next) {
      setSettings(next);
      setLanguage(next.language);
    }
    return next;
  }, []);

  const changeLanguage = useCallback((lang: Language) => {
    setLanguage(lang);
    updateSettings({ language: lang });
  }, [updateSettings]);

  // macOS: the window draws its own title bar (traffic lights over the sidebar), and the
  // menu bar opens screens of the app.
  useEffect(() => {
    if (!IS_MAC) return;
    document.documentElement.classList.add('mac');
    return window.electronAPI?.onMenuCommand?.((command) => {
      if (command === 'batch') setShowBatch(true);
      else if (command === 'settings' || command === 'tools') setView(command);
      else if (command === 'downloads') setView('downloads');
    });
  }, []);

  // The request for a review, once the app has been open for a moment: never in the way of
  // what the user came to do. The main process decides whether it is due (review-prompt.js).
  useEffect(() => {
    const timer = setTimeout(() => {
      (window.electronAPI as any)?.showReviewPrompt?.().then((due: boolean) => { if (due) setReviewAsk(true); }).catch(() => {});
    }, 30000);
    return () => clearTimeout(timer);
  }, []);
  // The extension, proposed when the app opens for as long as no browser has ever linked: the
  // app is of little use without it. Only its "Later" button closes it, until the next start,
  // and a reminder then stays above the list until a browser links. A moment is left for an
  // extension already installed to link itself first.
  const [extensionAsk, setExtensionAsk] = useState(false);
  const [extensionLinked, setExtensionLinked] = useState(false);
  const [extensionMissing, setExtensionMissing] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      (window.electronAPI as any)?.extensionInstall?.()
        .then((info: { success: boolean; linked?: boolean; browsers?: unknown[] }) => {
          if (info?.success && !info.linked && info.browsers?.length) { setExtensionMissing(true); setExtensionAsk(true); }
        })
        .catch(() => {});
    }, 6000);
    return () => clearTimeout(timer);
  }, []);
  const extensionNowLinked = useCallback(() => { setExtensionLinked(true); setExtensionMissing(false); }, []);
  // A browser that links while the proposal is closed: the reminder has nothing left to say.
  useEffect(() => (window.electronAPI as any)?.onNativeStatus?.((status: { browsers: number; seen?: boolean }) => {
    if (status?.browsers > 0 || status?.seen) setExtensionMissing(false);
  }), []);
  const answerReview = useCallback((choice: ReviewChoice) => {
    setReviewAsk(false);
    (window.electronAPI as any)?.answerReviewPrompt?.(choice)?.catch?.(() => {});
  }, []);

  useEffect(() => {
    const api = window.electronAPI as any;
    const apiAny = window.electronAPI as any;
    const unsubscribers: Array<Unsubscribe | undefined> = [];

    // Restore saved downloads. Events that arrived first win over stored state.
    window.electronAPI?.getTasks?.().then((stored) => {
      if (!Array.isArray(stored)) return;
      setTasks(prev => {
        const known = new Set(prev.map(task => task.id));
        return [...stored.filter(record => !known.has(record.id)).map(fromStoredTask), ...prev];
      });
    });

    window.electronAPI?.getSettings?.().then((saved) => {
      if (!saved) return;
      setSettings(saved);
      setLanguage(saved.language);
    });

    if (apiAny) {
      apiAny.getAppVersion?.().then((version: string) => {
        if (version) setAppVersion(version);
      });
    }
    
    api?.getDownloadsPath?.().then((defaultDownloadsPath: string) => {
      if (defaultDownloadsPath) {
        setDefaultFolder(defaultDownloadsPath);
        if (!localStorage.getItem('customOutputFolder')) {
           setOutputFolder(defaultDownloadsPath);
        }
      }
    });
    
    api?.getLicenseStatus?.().then((res: any) => {
      if (!res?.status) return;
      setLicenseStatus(res.status);
      if (res.limits) setMaxChannels(res.limits.maxChannels);
      setTrialDaysLeft(res.trialDaysLeft || 0);
      // The end of the trial is announced once, not at every launch.
      if (res.status === 'FREE' && !localStorage.getItem('trialEndSeen')) {
        localStorage.setItem('trialEndSeen', '1');
        setShowLicenseModal(true);
      }
    });

    if (window.electronAPI) {
      unsubscribers.push(window.electronAPI.onDownloadDestination(({id, dest}) => {
         setTasks(prev => prev.map(task => task.id === id ? { ...task, destination: dest } : task));
      }));

      unsubscribers.push(window.electronAPI.onDownloadProgress(({id, percent, speed, eta, size}) => {
         const samples = speedHistory.current.get(id) || [];
         samples.push(parseRate(speed));
         if (samples.length > 60) samples.shift();
         speedHistory.current.set(id, samples);
         setTasks(prev => prev.map(task => task.id === id ? { ...task, percent, progress: percent, speed, eta, size, status: task.status === 'paused' ? 'paused' : 'downloading' } : task));
      }));

      unsubscribers.push(window.electronAPI.onDownloadError(({id, error}) => {
         if (id) {
           speedHistory.current.delete(id);
           setFileChoices(prev => prev.filter(item => item.id !== id));
           setTasks(prev => prev.map(task => task.id === id ? { ...task, status: 'error', errorMsg: error } : task));
           // A limit of the free plan: the offer explains what Pro adds.
           if (String(error).startsWith('PLAN_')) setShowLicenseModal(true);
         }
      }));

      window.electronAPI.getQueueState?.().then((state) => {
        if (!state) return;
        setQueueOrder(state.waiting);
        setQueueHeld(state.held);
      });

      unsubscribers.push(window.electronAPI.onQueueOrder?.(({ waiting, held }) => {
        setQueueOrder(waiting);
        setQueueHeld(held);
      }));

      unsubscribers.push(window.electronAPI.onDownloadState?.(({ id, status }) => {
        setTasks(prev => prev.map(task => task.id === id ? { ...task, status, speed: status === 'paused' ? '' : task.speed } : task));
      }));

      unsubscribers.push(window.electronAPI.onDownloadMeta?.(({ id, category, outputFolder, outputProfile }) => {
        setTasks(prev => prev.map(task => task.id === id ? { ...task, options: { ...task.options, category, outputFolder, outputProfile } } : task));
      }));

      unsubscribers.push(window.electronAPI.onAfterDone?.((state) => {
        setAfterDone(state.pending ? { ...state, deadline: Date.now() + (state.seconds || 60) * 1000 } : { pending: false });
      }));

      unsubscribers.push(window.electronAPI.onClipboardUrl?.((offer) => {
        setClipboardOffer(offer);
      }));

      window.electronAPI.getFileChoices?.().then((choices) => { if (choices?.length) setFileChoices(choices); }).catch(() => {});
      unsubscribers.push(window.electronAPI.onTwitchReport?.(({ id, report, size }) => {
        setTasks(prev => prev.map(task => task.id === id ? { ...task, twitchReport: report, size } : task));
      }));

      unsubscribers.push(window.electronAPI.onTorrentFiles?.((choice) => {
        setFileChoices(prev => [...prev.filter(item => item.id !== choice.id), choice]);
      }));

      unsubscribers.push(window.electronAPI.onDownloadSegments?.(({ id, segments, connections }) => {
         setTasks(prev => prev.map(task => task.id === id ? { ...task, segments, connections } : task));
      }));

      window.electronAPI.getWatchlist?.().then((list) => { if (Array.isArray(list)) setWatchlist(list); }).catch(() => {});
      unsubscribers.push(window.electronAPI.onWatchlistUpdated?.((list) => setWatchlist(Array.isArray(list) ? list : [])));

      unsubscribers.push(window.electronAPI.onDownloadComplete(({id}) => {
         speedHistory.current.delete(id);
         setFileChoices(prev => prev.filter(item => item.id !== id));
         setTasks(prev => prev.map(task => task.id === id ? { ...task, status: 'completed', progress: 100 } : task));
      }));

      const apiAny = window.electronAPI as any;
      unsubscribers.push(apiAny.onLicenseUpdated?.((res: any) => {
         if (!res?.status) return;
         setLicenseStatus(res.status);
         if (res.limits) setMaxChannels(res.limits.maxChannels);
         setTrialDaysLeft(res.trialDaysLeft || 0);
      }));

      unsubscribers.push(window.electronAPI.onLog((logData) => {
        setLogs(prev => [...prev.slice(-199), logData]);
      }));

      unsubscribers.push(apiAny.onAppUpdateAvailable?.((data: any) => {
        setAppUpdate(prev => ({
          ...prev,
          available: true,
          notAvailable: false,
          version: data.version,
          releaseNotes: data.releaseNotes || '',
          downloadUrl: data.downloadUrl
        }));
      }));

      unsubscribers.push(apiAny.onExtensionIntercept?.((data: any) => {
        // A video page gets the same choices as a pasted link (format, quality, folder): it goes
        // to the add bar, with the browser's session when the extension sent it. A stream picked
        // in the page is one file as it is: it is only confirmed.
        if (data && data.mode !== 'direct') {
          setInterceptedVideo(null);
          setIncomingUrl({ url: data.pageUrl || data.url, nonce: Date.now(), cookies: data.cookies || '' });
        } else {
          setInterceptedVideo(data);
        }
      }));

      unsubscribers.push(window.electronAPI.onBrowserLinks?.((data) => {
        // A request still on screen is replaced: the browser keeps that download.
        setBrowserLinks((previous) => { answerBrowser(previous, 'declined'); return data; });
      }));

      // Downloads started by the main process (DVR recordings) join the queue view.
      unsubscribers.push(window.electronAPI.onDownloadAdded?.(({ id, url, options, title }) => {
        setTasks(prev => (prev.some(task => task.id === id) ? prev : [...prev, {
          id, url, options, title, createdAt: Date.now(), status: 'pending', progress: 0, speed: '', eta: '', size: '', destination: ''
        }]));
      }));

      unsubscribers.push(apiAny.onAppUpdateNotAvailable?.(() => {
        setAppUpdate(prev => ({
          ...prev,
          available: false,
          rateLimited: false,
          notAvailable: true
        }));
      }));

      unsubscribers.push(apiAny.onAppUpdateRateLimited?.(() => {
        setAppUpdate(prev => ({
          ...prev,
          available: false,
          notAvailable: false,
          rateLimited: true
        }));
      }));

      unsubscribers.push(apiAny.onAppUpdateProgress?.((data: any) => {
        setAppUpdate(prev => ({
          ...prev,
          downloading: true,
          percent: Math.round(data.percent || 0)
        }));
      }));

      unsubscribers.push(apiAny.onAppUpdateError?.((code: string) => { setInstallingUpdate(false); setUpdateError(code || 'UPDATE_LAUNCH_FAILED'); }));
      unsubscribers.push(apiAny.onAppUpdateDownloaded?.((data: any) => {
        setAppUpdate(prev => ({
          ...prev,
          downloading: false,
          downloaded: true,
          version: data.version
        }));
      }));

      apiAny.checkAppUpdate?.(false);
    }

    return () => {
      for (const off of unsubscribers) off?.();
    };
  }, []);

  // Countdown display for the pending after-done action.
  useEffect(() => {
    if (!afterDone.pending || !afterDone.deadline) return;
    const tick = () => setAfterDoneLeft(Math.max(0, Math.ceil((afterDone.deadline! - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [afterDone]);

  const handleStartDownload = useCallback((url: string, options: DownloadOptions): string => {
    const id = generateId();
    const newTask: DownloadTask = {
      id, url, options, title: options.title, createdAt: Date.now(),
      status: 'pending', progress: 0, speed: '', eta: '', size: '', destination: ''
    };
    setTasks(prev => [...prev, newTask]);

    const finalFolder = options.outputFolder || outputFolder || defaultFolder;

    window.electronAPI?.download(id, url, { ...options, outputFolder: finalFolder, language });
    return id;
  }, [language, outputFolder, defaultFolder]);

  /** Records a watched channel's live; the main process adds it to the list, unless it is already recorded. */
  const handleRecordLive = useCallback(async (request: LiveRequest) => {
    const result = await window.electronAPI?.recordLive?.({
      ...request,
      options: { ...request.options, outputFolder: outputFolder || defaultFolder, language } as DownloadOptions,
    });
    return result || {};
  }, [language, outputFolder, defaultFolder]);

  const handleCancelDownload = (id: string) => {
    window.electronAPI?.cancelDownload(id);
    setTasks(prev => prev.map(task => task.id === id ? { ...task, speed: t('SAVING'), eta: t('FINALIZING') } : task));
  };

  const handleStopLive = (id: string) => {
    window.electronAPI?.stopLive(id);
    setTasks(prev => prev.map(task => task.id === id ? { ...task, speed: t('SAVING'), eta: t('FINALIZING') } : task));
  };

  const handlePause = (id: string) => {
    window.electronAPI?.pauseDownload(id);
    setTasks(prev => prev.map(task => task.id === id ? { ...task, status: 'paused', speed: t('STATUS_PAUSED') } : task));
  };

  const handleResume = (id: string) => {
    window.electronAPI?.resumeDownload(id);
    setTasks(prev => prev.map(task => task.id === id ? { ...task, status: 'downloading', interrupted: false, speed: t('STATUS_RESUMING') } : task));
  };

  const handleRemove = (id: string) => {
    window.electronAPI?.cancelDownload(id); // Ensure process stops
    window.electronAPI?.removeDownload?.(id);
    speedHistory.current.delete(id);
    setTasks(prev => prev.filter(task => task.id !== id));
  };

  const showDownloads = (status: StatusFilter = 'all', nextCategory: CategoryChoice = 'all') => {
    setStatusFilter(status);
    setCategory(nextCategory);
    setView('downloads');
  };

  const handleClearHistory = () => {
    window.electronAPI?.clearHistory?.();
    setTasks(prev => prev.filter(task => !['completed', 'error'].includes(task.status)));
  };

  const handleOpenFile = (id: string) => { window.electronAPI?.openTaskFile?.(id); };
  const handleShowInFolder = (id: string) => { window.electronAPI?.showTaskInFolder?.(id); };
  const handleMove = (id: string, direction: QueueDirection) => { window.electronAPI?.moveInQueue?.(id, direction); };
  const handleRedownload = (task: DownloadTask) => {
    const id = handleStartDownload(task.url, { ...task.options });
    showDownloads();
    setSelectedId(id);
  };
  /** Re-encodes for Twitch in a separate task; the file and its line in the list stay as they are. */
  const handleReencode = async (id: string) => {
    const result = await window.electronAPI?.reencodeTask?.(id);
    if (result?.success) {
      showDownloads();
      if (result.id) setSelectedId(result.id);
    }
    return Boolean(result?.success);
  };
  // Tells the browser extension what became of the download it handed over: taken here, or left
  // to the browser.
  const answerBrowser = (data: BrowserLinks | null, decision: 'accepted' | 'declined') => {
    if (data?.requestId) window.electronAPI?.browserLinksDecision?.(data.requestId, decision);
  };
  const dismissBrowserLinks = () => { answerBrowser(browserLinks, 'declined'); setBrowserLinks(null); };
  const confirmBrowserLinks = async (data: BrowserLinks, selected: BrowserLinks['links']) => {
    // Several links of a page at once is batch add, part of Pro (a caught download stays free).
    if (licenseStatus === 'FREE' && data.source !== 'download' && selected.length > 1) {
      setShowLicenseModal(true);
      return;
    }
    const { queued, skipped } = await queueLinks(
      selected.map(link => ({ url: link.url, fileName: link.fileName || undefined, knownFile: data.source === 'download', fallbackUrl: link.finalUrl })),
      {
        onStartDownload: handleStartDownload,
        outputFolder,
        referer: data.referer,
        cookies: data.cookies,
      },
    );
    answerBrowser(data, queued > 0 ? 'accepted' : 'declined');
    setBrowserLinks(null);
    showDownloads();
    if (skipped > 0) setShowLicenseModal(true);
  };
  const handleCut = (task: DownloadTask) => {
    if (!task.destination) return;
    setCutInput({ path: task.destination, nonce: Date.now() });
    setView('tools');
  };
  const acceptClipboardOffer = () => {
    if (!clipboardOffer) return;
    setIncomingUrl({ url: clipboardOffer.url, nonce: Date.now() });
    setClipboardOffer(null);
  };

  // Free space on the drive that receives the downloads, for the status bar.
  const targetFolder = outputFolder || defaultFolder;
  useEffect(() => {
    const read = window.electronAPI?.getFreeSpace;
    if (!targetFolder || !read) return;
    let alive = true;
    const refresh = () => read(targetFolder).then(space => { if (alive) setFreeSpace(space ? space.free : null); }).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [targetFolder]);

  // Both watch lists, for the sidebar: the main one, then the older one kept by the main process.
  const recordingUrls = tasks.filter(task => task.status === 'downloading' && task.options.isLive).map(task => channelKey(task.url));
  const recordedChannels = autoRecorded({ main: channels.filter(channel => channel.ticked).map(channel => channel.url), previous: previousList, max: maxChannels, free: licenseStatus === 'FREE' });
  const watchedChannels: ChannelSummary[] = [
    ...channels,
    ...watchlist
      .filter(item => !channels.some(channel => channelKey(channel.url) === channelKey(item.url)))
      .map(item => ({ id: item.id || item.url, name: item.name || item.url, url: item.url, live: recordingUrls.includes(channelKey(item.url)) })),
  ];

  const selectedTask = tasks.find(task => task.id === selectedId) || null;
  const selectedPosition = selectedTask?.status === 'pending' ? queueOrder.indexOf(selectedTask.id) : -1;

  return (
    <div className="h-full flex flex-col bg-surface text-ink overflow-hidden">
      <div className="flex-1 min-h-0 flex">
        <Sidebar
          view={view}
          statusFilter={statusFilter}
          category={category}
          onShowDownloads={showDownloads}
          onView={setView}
          tasks={tasks}
          channels={watchedChannels}
          licenseStatus={licenseStatus}
          trialDaysLeft={trialDaysLeft}
          onOpenLicense={() => setShowLicenseModal(true)}
          t={t}
        />

        <main className="flex-1 min-w-0 flex flex-col relative">
          {afterDone.pending && (
            <div role="alert" className="flex items-center gap-3 px-3.5 py-2 border-b border-line bg-warn/14 text-ink">
              <Power className="w-4 h-4 text-warn shrink-0" />
              <span className="flex-1 font-semibold">
                {(afterDone.action === 'shutdown' ? t('AFTER_DONE_SHUTDOWN_IN') : t('AFTER_DONE_SLEEP_IN')).replace('{s}', String(afterDoneLeft))}
              </span>
              <Button size="sm" onClick={() => window.electronAPI?.cancelAfterDone?.()}>{t('CANCEL_BTN')}</Button>
            </div>
          )}

          {appUpdate.available && (
            <div role="status" className="flex items-center gap-3 px-3.5 py-2 border-b border-line bg-accent-soft text-ink">
              <ArrowUpCircle className="w-4 h-4 text-accent shrink-0" />
              <div className="flex-1 min-w-0">
                <span className="font-semibold">{t('UPDATE_AVAILABLE_VERSION').replace('{version}', String(appUpdate.version))}</span>
                <span className="ml-2 text-xs text-ink2">
                  {updateError
                    ? t(['UPDATE_CHECKSUM_MISMATCH', 'UPDATE_NOT_SIGNED', 'UPDATE_REFUSED'].includes(updateError) ? updateError : 'UPDATE_LAUNCH_FAILED')
                    : appUpdate.downloaded
                    ? t('UPDATE_READY')
                    : appUpdate.downloading
                    ? t('UPDATE_DOWNLOADING').replace('{percent}', String(appUpdate.percent))
                    : t('UPDATE_CLICK_TO_INSTALL')}
                </span>
              </div>
              {appUpdate.downloaded ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={installingUpdate}
                  onClick={() => {
                    setInstallingUpdate(true);
                    setUpdateError(null);
                    // If the app is still here after a minute, the button comes back for another try.
                    window.setTimeout(() => setInstallingUpdate(false), 60000);
                    (window.electronAPI as any)?.installAppUpdate?.();
                  }}
                >
                  {installingUpdate && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {t(installingUpdate ? 'UPDATE_INSTALLING' : 'UPDATE_RESTART_INSTALL')}
                </Button>
              ) : appUpdate.downloading ? (
                <div className="w-32 h-1.5 rounded-full bg-track overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={appUpdate.percent}>
                  <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${appUpdate.percent}%` }} />
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    const api = window.electronAPI as any;
                    if (api?.startAppUpdate) await api.startAppUpdate();
                    else await api?.openExternalUrl?.('https://avaldownloader.com/');
                  }}
                >
                  {t('UPDATE_NOW')}
                </Button>
              )}
              <IconButton label={t('DISMISS')} onClick={() => setAppUpdate(prev => ({ ...prev, available: false }))}><X /></IconButton>
            </div>
          )}

          {clipboardOffer && (
            <div role="status" className="absolute top-3 right-3 z-30 w-80 max-w-[calc(100%-1.5rem)] flex items-start gap-2.5 p-3 rounded-lg border border-line bg-surface shadow-2xl">
              <ClipboardPaste className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-ink">{t('CLIPBOARD_LINK_DETECTED')}</div>
                <div className="text-xs text-ink2 truncate" title={clipboardOffer.url}>{clipboardOffer.url}</div>
                <Button size="sm" variant="primary" className="mt-2" onClick={acceptClipboardOffer}>{t('DOWNLOAD_THIS_LINK')}</Button>
              </div>
              <IconButton label={t('DISMISS')} onClick={() => setClipboardOffer(null)} className="-mt-1 -mr-1"><X /></IconButton>
            </div>
          )}

          {reviewAsk && !extensionAsk && <ReviewCard onAnswer={answerReview} t={t} />}
          {extensionAsk && (
            <Dialog title={t('EXT_ASK_TITLE')} onClose={() => { /* only its own button closes it */ }} width="max-w-lg">
              <div className="p-4">
                <h2 className="text-sm font-semibold text-ink">{t('EXT_ASK_TITLE')}</h2>
                <p className="mt-1 mb-3 text-xs text-ink2">{t('EXT_ASK_TEXT')}</p>
                <ExtensionInstall t={t} onLinked={extensionNowLinked} onAlreadyLinked={() => { setExtensionAsk(false); setExtensionMissing(false); }} />
                <div className="mt-4 flex justify-end">
                  <Button variant={extensionLinked ? 'primary' : 'secondary'} onClick={() => setExtensionAsk(false)}>
                    {t(extensionLinked ? 'EXT_ASK_DONE' : 'EXT_ASK_LATER')}
                  </Button>
                </div>
              </div>
            </Dialog>
          )}

          {extensionMissing && !extensionAsk && (
            <div role="status" className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 border-b border-line bg-accent-soft">
              <Puzzle className="w-4 h-4 text-accent shrink-0" />
              <p className="flex-1 min-w-[14rem] text-[13px] text-ink">{t('EXT_BANNER_TEXT')}</p>
              <Button size="sm" variant="primary" onClick={() => { setExtensionLinked(false); setExtensionAsk(true); }}>{t('EXT_INSTALL')}</Button>
            </div>
          )}

          {/* The link bar stays mounted so a link being checked survives a visit to another screen. */}
          <div className={view === 'downloads' ? 'flex-1 min-h-0 flex flex-col' : 'hidden'}>
            <AddBar
              onStartDownload={handleStartDownload}
              t={t}
              language={language}
              outputFolder={outputFolder}
              setOutputFolder={setOutputFolder}
              defaultFolder={defaultFolder}
              licenseStatus={licenseStatus}
              onOpenLicense={() => setShowLicenseModal(true)}
              incomingUrl={incomingUrl}
              defaultProfile={settings?.outputProfile}
              onOpenBatch={() => setShowBatch(true)}
              onLinkReceived={() => setView('downloads')}
            />
            <div className="flex-1 min-h-0 flex relative">
              <DownloadList
                tasks={tasks}
                queueOrder={queueOrder}
                queueHeld={queueHeld}
                settings={settings}
                statusFilter={statusFilter}
                category={category}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onClearFinished={handleClearHistory}
                onPause={handlePause}
                onResume={handleResume}
                onCancel={handleCancelDownload}
                onStopLive={handleStopLive}
                onRemove={handleRemove}
                onOpenFile={handleOpenFile}
                onShowInFolder={handleShowInFolder}
                onRedownload={handleRedownload}
                t={t}
                language={language}
              />
              {selectedTask && (
                <DetailPanel
                  task={selectedTask}
                  position={selectedPosition >= 0 ? selectedPosition : undefined}
                  queueLength={queueOrder.length}
                  speedHistory={speedHistory.current.get(selectedTask.id) || []}
                  onClose={() => setSelectedId(null)}
                  onPause={handlePause}
                  onResume={handleResume}
                  onCancel={handleCancelDownload}
                  onStopLive={handleStopLive}
                  onRemove={handleRemove}
                  onOpenFile={handleOpenFile}
                  onShowInFolder={handleShowInFolder}
                  onRedownload={handleRedownload}
                  onCut={handleCut}
                  onMove={handleMove}
                  onReencode={handleReencode}
                  t={t}
                  language={language}
                />
              )}
            </div>
          </div>

          {/* The watchlist stays mounted too: it keeps checking the channels. */}
          <div className={view === 'channels' ? 'flex-1 min-h-0 overflow-auto p-5' : 'hidden'}>
            <div className="max-w-4xl space-y-6">
              <SocialHub onRecordLive={handleRecordLive} t={t} onChannels={setChannels} maxAutoRecord={maxChannels} isFree={licenseStatus === 'FREE'} previousList={previousList} onOpenLicense={() => setShowLicenseModal(true)} />
              <Watchlist items={watchlist} isRecorded={url => recordedChannels.has(channelKey(url))} onChange={setWatchlist} t={t} />
            </div>
          </div>
          {view === 'tools' && (
            <div className="flex-1 min-h-0 overflow-auto p-5">
              <Tools t={t} outputFolder={targetFolder} cutInput={cutInput} onGrabbedLinks={setBrowserLinks} />
            </div>
          )}
          {view === 'settings' && (
            <div className="flex-1 min-h-0 overflow-auto p-5">
              <Settings isFree={licenseStatus === 'FREE'} language={language} setLanguage={changeLanguage} settings={settings} onUpdateSettings={updateSettings} t={t} outputFolder={outputFolder} setOutputFolder={setOutputFolder} defaultFolder={defaultFolder} appUpdate={appUpdate} setAppUpdate={setAppUpdate} appVersion={appVersion} onOpenLogs={() => setShowSupportWindow(true)} />
            </div>
          )}
        </main>
      </div>

      <StatusBar
        tasks={tasks}
        settings={settings}
        queueHeld={queueHeld}
        freeSpace={freeSpace}
        folder={targetFolder}
        appVersion={appVersion}
        onOpenSettings={() => setView('settings')}
        t={t}
        language={language}
      />

      {showBatch && (
        <Dialog title={t('BATCH_TITLE')} onClose={() => setShowBatch(false)}>
          <BatchAdd
            onStartDownload={handleStartDownload}
            t={t}
            outputFolder={outputFolder}
            licenseStatus={licenseStatus}
            onOpenLicense={() => setShowLicenseModal(true)}
            onDone={() => { setShowBatch(false); showDownloads(); }}
            onClose={() => setShowBatch(false)}
          />
        </Dialog>
      )}
      {showSupportWindow && <SupportModal logs={logs} onClose={() => setShowSupportWindow(false)} t={t} />}
      <TorrentFilesModal
        t={t}
        choice={fileChoices[0] || null}
        onConfirm={async (id, indexes) => {
          const result = await window.electronAPI.selectTorrentFiles(id, indexes);
          if (result.success) setFileChoices(prev => prev.filter(item => item.id !== id));
          return result;
        }}
        onCancelDownload={(id) => {
          setFileChoices(prev => prev.filter(item => item.id !== id));
          handleRemove(id);
        }}
      />
      <InterceptModal
        t={t}
        data={interceptedVideo}
        onClose={() => setInterceptedVideo(null)}
        onDownload={(data) => {
          const newId = generateId();
          const opts: DownloadOptions = {
            // Video with its sound (video_only would drop the audio track).
            format: data.isLive ? 'optimized' : 'video_all',
            ghostMode: false,
            language,
            isLive: data.isLive,
            relentlessMode: false,
            outputFolder,
            useCookies: false,
            autoCut: false,
            interceptMode: data.mode === 'direct' ? 'raw' : undefined,
            rawUrl: data.mode === 'direct' ? data.url : undefined,
            customCookies: data.cookies,
            includeBrowserSession: Boolean(data.cookies),
            rawHeaders: data.headers
          };
          const targetUrl = data.mode === 'direct' ? data.url : (data.pageUrl || data.url);
          window.electronAPI.download(newId, targetUrl, opts);
          setTasks(prev => [{ id: newId, url: targetUrl, options: opts, createdAt: Date.now(), status: 'downloading', progress: 0, speed: '', eta: '', size: '', destination: '' }, ...prev]);
          showDownloads();
        }}
      />
      <LinksModal data={browserLinks} onClose={dismissBrowserLinks} onConfirm={confirmBrowserLinks} t={t} />
      {showLicenseModal && (
        <LicenseModal
          onClose={() => setShowLicenseModal(false)}
          onSuccess={(st) => { setLicenseStatus(st); setShowLicenseModal(false); }}
          status={licenseStatus}
          trialDaysLeft={trialDaysLeft}
          t={t}
        />
      )}
    </div>
  );
}
