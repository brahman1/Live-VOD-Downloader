import { useState, useEffect, useCallback } from 'react';
import { DownloadCloud, ListVideo, Settings as SettingsIcon, Rss, History, Terminal, ClipboardPaste, X, Power, Wrench } from 'lucide-react';
import Dashboard from './components/Dashboard';
import QueueManager from './components/QueueManager';
import Settings from './components/Settings';
import SupportModal from './components/SupportModal';
import InterceptModal from './components/InterceptModal';
import TorrentFilesModal, { TorrentFileChoice } from './components/TorrentFilesModal';
import LicenseModal from './components/LicenseModal';
import SocialHub from './components/SocialHub';
import HistoryManager from './components/HistoryManager';
import LinksModal from './components/LinksModal';
import Tools from './components/Tools';
import { queueLinks } from './queueLinks';
import { DownloadTask, DownloadOptions, AppSettings, StoredTask, UrlProbe, DownloadCategory, BrowserLinks, BridgeStatus, WatchItem, ChecksumResult, AccountStatus, SignInResult, TwitchReport } from './types';
import locales from './locales.json';

type Unsubscribe = () => void;
export type QueueDirection = 'up' | 'down' | 'top' | 'bottom';
type AfterDoneState = { pending: boolean; action?: 'sleep' | 'shutdown'; seconds?: number };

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
      onBrowserLinks: (callback: (data: BrowserLinks) => void) => Unsubscribe;
      getBridgeStatus: () => Promise<BridgeStatus>;
      createPairingCode: () => Promise<{ code: string; expiresAt: number } | null>;
      revokeBridge: () => Promise<BridgeStatus>;
      getAccounts: () => Promise<AccountStatus[]>;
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
      checkLive: (url: string) => Promise<boolean>;
      getVideoInfo: (url: string, options?: any) => Promise<{success: boolean, title?: string, thumbnail?: string, isLive?: boolean, filesize?: number, duration?: string, extractor?: string, error?: string}>;
      selectFolder: () => Promise<string | null>;
      getDownloadsPath: () => Promise<string>;
      selectCookieFile: () => Promise<string | null>;
      selectVideoFile: () => Promise<string | null>;
      ffmpegCut: (options: { input: string; start: string; end: string; mode: 'fast' | 'accurate'; outputPath: string }) => Promise<{ success: boolean; dest?: string; error?: string }>;
      removeDownload: (id: string) => void;
      getLicenseStatus: () => Promise<{status: string, key: string, stats: any}>;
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
  const [activeTab, setActiveTab] = useState<'dashboard' | 'queue' | 'history' | 'settings' | 'socialhub' | 'tools'>('dashboard');
  // Video handed from the history to the cutter (nonce re-opens the same file).
  const [cutInput, setCutInput] = useState<{ path: string; nonce: number } | null>(null);
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [logs, setLogs] = useState<{id: string|null, message: string}[]>([]);
  const [showSupportWindow, setShowSupportWindow] = useState(false);
  const [showLicenseModal, setShowLicenseModal] = useState(false);
  const [licenseStatus, setLicenseStatus] = useState<string>('FREE');
  const [quota, setQuota] = useState<{ usedDownloads: number, remainingDownloads: number }>({ usedDownloads: 0, remainingDownloads: 10 });
  
  const [language, setLanguage] = useState<Language>('en');
  const [outputFolder, setOutputFolder] = useState<string>(() => localStorage.getItem('customOutputFolder') || '');
  const [defaultFolder, setDefaultFolder] = useState<string>('');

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
  // A link handed to the Dashboard from outside (clipboard); nonce re-triggers the same URL.
  const [incomingUrl, setIncomingUrl] = useState<{ url: string; nonce: number } | null>(null);

  const t: Translator = (key) => (locales[language] as Record<string, string>)[key] || key;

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
      if (res) {
         if (res.status) setLicenseStatus(res.status);
         if (typeof res.usedDownloads === 'number' && typeof res.remainingDownloads === 'number') {
            setQuota({ usedDownloads: res.usedDownloads, remainingDownloads: res.remainingDownloads });
         }
         if (res.status === 'FREE') {
            setShowLicenseModal(true);
         }
      }
    });

    if (window.electronAPI) {
      unsubscribers.push(window.electronAPI.onDownloadDestination(({id, dest}) => {
         setTasks(prev => prev.map(task => task.id === id ? { ...task, destination: dest } : task));
      }));

      unsubscribers.push(window.electronAPI.onDownloadProgress(({id, percent, speed, eta, size}) => {
         setTasks(prev => prev.map(task => task.id === id ? { ...task, percent, progress: percent, speed, eta, size, status: task.status === 'paused' ? 'paused' : 'downloading' } : task));
      }));

      unsubscribers.push(window.electronAPI.onDownloadError(({id, error}) => {
         if (id) {
           setFileChoices(prev => prev.filter(item => item.id !== id));
           setTasks(prev => prev.map(task => task.id === id ? { ...task, status: 'error', errorMsg: error } : task));
           // If error is about quota exhausted, pop up license modal
           if (error === 'FREE_QUOTA_EXHAUSTED') {
              setShowLicenseModal(true);
           }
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

      unsubscribers.push(window.electronAPI.onDownloadComplete(({id}) => {
         setFileChoices(prev => prev.filter(item => item.id !== id));
         setTasks(prev => prev.map(task => task.id === id ? { ...task, status: 'completed', progress: 100 } : task));
      }));

      const apiAny = window.electronAPI as any;
      unsubscribers.push(apiAny.onQuotaUpdated?.(({ usedDownloads, remainingDownloads }: any) => {
         setQuota({ usedDownloads, remainingDownloads });
         if (remainingDownloads <= 0) {
            setShowLicenseModal(true);
         }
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
        setInterceptedVideo(data);
      }));

      unsubscribers.push(window.electronAPI.onBrowserLinks?.((data) => {
        setBrowserLinks(data);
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
    // We'll call a specific remove IPC to also delete files
    const api = window.electronAPI as any;
    api?.removeDownload?.(id);
    setTasks(prev => prev.filter(task => task.id !== id));
  };

  const activeTasks = tasks.filter(t => ['pending', 'downloading', 'paused'].includes(t.status));
  const historyTasks = tasks.filter(t => ['completed', 'error'].includes(t.status));
  const activeDownloads = activeTasks.length;

  const handleClearHistory = () => {
    window.electronAPI?.clearHistory?.();
    setTasks(prev => prev.filter(t => !['completed', 'error'].includes(t.status)));
  };

  const handleOpenFile = (id: string) => { window.electronAPI?.openTaskFile?.(id); };
  const handleMove = (id: string, direction: QueueDirection) => { window.electronAPI?.moveInQueue?.(id, direction); };
  const handleRedownload = (task: DownloadTask) => {
    handleStartDownload(task.url, { ...task.options });
    setActiveTab('queue');
  };
  /** Re-encodes for Twitch in a separate task; the file and its history line stay as they are. */
  const handleReencode = async (id: string) => {
    const result = await window.electronAPI?.reencodeTask?.(id);
    if (result?.success) setActiveTab('queue');
    return Boolean(result?.success);
  };
  const confirmBrowserLinks = async (data: BrowserLinks, selected: BrowserLinks['links']) => {
    if (licenseStatus === 'FREE' && quota.remainingDownloads <= 0) {
      setBrowserLinks(null);
      setShowLicenseModal(true);
      return;
    }
    const { skipped } = await queueLinks(
      selected.map(link => ({ url: link.url, fileName: link.fileName || undefined, knownFile: data.source === 'download' })),
      {
        onStartDownload: handleStartDownload,
        outputFolder,
        licenseStatus,
        remainingDownloads: quota.remainingDownloads,
        referer: data.referer,
        cookies: data.cookies,
      },
    );
    setBrowserLinks(null);
    setActiveTab('queue');
    if (skipped > 0) setShowLicenseModal(true);
  };
  const handleCut = (task: DownloadTask) => {
    if (!task.destination) return;
    setCutInput({ path: task.destination, nonce: Date.now() });
    setActiveTab('tools');
  };
  const acceptClipboardOffer = () => {
    if (!clipboardOffer) return;
    setIncomingUrl({ url: clipboardOffer.url, nonce: Date.now() });
    setActiveTab('dashboard');
    setClipboardOffer(null);
  };
  const handleShowInFolder = (id: string) => { window.electronAPI?.showTaskInFolder?.(id); };

  return (
    <div className="flex h-screen bg-[#F1F5F9] text-slate-800 font-sans overflow-hidden selection:bg-cyan-500/20">
      
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r border-slate-200 flex flex-col z-10 shrink-0 shadow-sm">
         <div className="p-5 flex items-start justify-between">
            <div>
              <h1 className="text-xl font-black bg-clip-text text-transparent bg-gradient-to-r from-cyan-600 via-indigo-600 to-purple-600 leading-tight tracking-tighter">
                Live & VOD <br/>
                <span className="text-lg">Downloader</span>
              </h1>
            </div>
            <span className="text-[10px] font-black text-cyan-700 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-full shadow-xs mt-0.5">
              v{appVersion}
            </span>
         </div>

         <nav className="flex-1 px-3 space-y-1.5 mt-2 text-sm font-semibold overflow-y-auto hide-scrollbar">
            <button 
              onClick={() => setActiveTab('dashboard')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${activeTab === 'dashboard' ? 'bg-cyan-500/10 text-cyan-700 font-black border-l-4 border-cyan-500 shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <DownloadCloud className="w-4 h-4 text-cyan-600" /> {t('TAB_DASHBOARD')}
            </button>

            <button 
              onClick={() => setActiveTab('queue')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl transition-all ${activeTab === 'queue' ? 'bg-cyan-500/10 text-cyan-700 font-black border-l-4 border-cyan-500 shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <div className="flex items-center gap-3">
                <ListVideo className="w-4 h-4 text-indigo-600" /> {t('TAB_QUEUE')}
              </div>
              {activeDownloads > 0 && (
                <span className="bg-cyan-600 text-white w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold shadow-sm">
                  {activeDownloads}
                </span>
              )}
            </button>

            <button 
              onClick={() => setActiveTab('history')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl transition-all ${activeTab === 'history' ? 'bg-cyan-500/10 text-cyan-700 font-black border-l-4 border-cyan-500 shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <div className="flex items-center gap-3">
                <History className="w-4 h-4 text-purple-600" /> {t('TAB_HISTORY')}
              </div>
            </button>

            <button 
              onClick={() => setActiveTab('socialhub')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${activeTab === 'socialhub' ? 'bg-purple-500/10 text-purple-700 font-black border-l-4 border-purple-500 shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <Rss className="w-4 h-4 text-amber-500" /> {t('TAB_SITTER')}
            </button>

            <button 
              onClick={() => setActiveTab('tools')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${activeTab === 'tools' ? 'bg-cyan-500/10 text-cyan-700 font-black border-l-4 border-cyan-500 shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <Wrench className="w-4 h-4 text-rose-500" /> {t('TAB_TOOLS')}
            </button>

            <button 
              onClick={() => setActiveTab('settings')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${activeTab === 'settings' ? 'bg-cyan-500/10 text-cyan-700 font-black border-l-4 border-cyan-500 shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <SettingsIcon className="w-4 h-4 text-slate-600" /> {t('SETTINGS_TITLE')}
            </button>
         </nav>

          <div className="p-3 border-t border-slate-200 space-y-2 bg-slate-50/80 shrink-0">
             <button
               onClick={() => setShowSupportWindow(true)}
               className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition-all border border-slate-200 shadow-sm cursor-pointer"
             >
               <span className="flex items-center gap-2"><Terminal className="w-4 h-4 text-slate-500" /> {t('VIEW_LOGS')}</span>
               {logs.length > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-slate-700 text-white flex items-center justify-center text-[10px]">{Math.min(logs.length, 199)}</span>}
             </button>

            {licenseStatus === 'FREE' && (
              <button 
                onClick={() => setShowLicenseModal(true)}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:brightness-110 text-white font-extrabold rounded-xl text-xs transition-all shadow-md shadow-cyan-600/20 border border-cyan-500/30 cursor-pointer"
              >
                {t('ACTIVATE_PRO')}
              </button>
            )}
            
            <div className="text-center pt-0.5 space-y-1">
               <div 
                 onClick={() => licenseStatus === 'FREE' && setShowLicenseModal(true)}
                 className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full inline-block ${licenseStatus === 'FREE' ? 'bg-slate-200 text-slate-700 cursor-pointer hover:bg-slate-300' : licenseStatus === 'ELITE' ? 'bg-purple-100 text-purple-700 border border-purple-200' : 'bg-cyan-100 text-cyan-800 border border-cyan-200'}`}
               >
                 {t(`VERSION_${licenseStatus}` as keyof typeof locales.en)}
                 {licenseStatus === 'FREE' && ` (${quota.remainingDownloads}/10 restants)`}
               </div>
               <div className="text-[10px] text-slate-400 font-bold tracking-tight">
                 Live & VOD Downloader v{appVersion}
               </div>
            </div>
         </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 relative flex flex-col h-full overflow-hidden">
        {afterDone.pending && (
          <div role="alert" className="bg-amber-500 text-white px-6 py-3 flex items-center justify-between gap-4 shrink-0 z-30 shadow-lg">
            <div className="flex items-center gap-3 font-extrabold text-sm">
              <Power className="w-5 h-5" />
              {(afterDone.action === 'shutdown' ? t('AFTER_DONE_SHUTDOWN_IN') : t('AFTER_DONE_SLEEP_IN')).replace('{s}', String(afterDoneLeft))}
            </div>
            <button
              onClick={() => window.electronAPI?.cancelAfterDone?.()}
              className="px-4 py-1.5 bg-white text-amber-700 font-black text-xs rounded-xl shadow-md cursor-pointer hover:bg-amber-50"
            >
              {t('CANCEL_BTN')}
            </button>
          </div>
        )}

        {clipboardOffer && (
          <div role="status" className="absolute top-4 right-6 z-40 max-w-md bg-white border border-cyan-200 rounded-2xl shadow-xl p-4 flex items-start gap-3 animate-in slide-in-from-top-2">
            <ClipboardPaste className="w-5 h-5 text-cyan-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-extrabold text-slate-900">{t('CLIPBOARD_LINK_DETECTED')}</div>
              <div className="text-xs text-slate-500 truncate" title={clipboardOffer.url}>{clipboardOffer.url}</div>
              <button
                onClick={acceptClipboardOffer}
                className="mt-2 px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-black rounded-lg cursor-pointer"
              >
                {t('DOWNLOAD_THIS_LINK')}
              </button>
            </div>
            <button onClick={() => setClipboardOffer(null)} aria-label={t('DISMISS')} className="text-slate-400 hover:text-slate-700 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {/* Automatic App Update Banner */}
        {appUpdate.available && (
          <div className="bg-gradient-to-r from-cyan-600 to-blue-600 text-white px-6 py-3 shadow-lg flex items-center justify-between z-30 border-b border-cyan-400/30 shrink-0">
            <div className="flex items-center gap-3">
              <span className="text-xl animate-bounce">🚀</span>
              <div>
                <div className="font-extrabold text-sm">
                  {t('UPDATE_AVAILABLE_VERSION').replace('{version}', String(appUpdate.version))}
                </div>
                <div className="text-xs opacity-90">
                  {appUpdate.downloaded
                    ? t('UPDATE_READY')
                    : appUpdate.downloading
                    ? t('UPDATE_DOWNLOADING').replace('{percent}', String(appUpdate.percent))
                    : t('UPDATE_CLICK_TO_INSTALL')}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {appUpdate.downloaded ? (
                <button
                  onClick={() => (window.electronAPI as any)?.installAppUpdate?.()}
                  className="px-4 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs rounded-xl shadow-md transition-all cursor-pointer transform hover:scale-105"
                >
                  {t('UPDATE_RESTART_INSTALL')}
                </button>
              ) : appUpdate.downloading ? (
                <div className="w-32 bg-cyan-950/50 rounded-full h-3 overflow-hidden border border-cyan-300/40">
                  <div className="bg-emerald-400 h-full transition-all duration-300" style={{ width: `${appUpdate.percent}%` }}></div>
                </div>
              ) : (
                <button
                  onClick={async () => {
                    const api = window.electronAPI as any;
                    if (api?.startAppUpdate) {
                      await api.startAppUpdate();
                    } else if (api?.openExternalUrl) {
                      await api.openExternalUrl('https://brahman1.github.io/DownloaderWebSite/');
                    }
                  }}
                  className="px-4 py-1.5 bg-white text-cyan-900 hover:bg-cyan-50 font-black text-xs rounded-xl shadow-md transition-all cursor-pointer transform hover:scale-105"
                >
                  {t('UPDATE_NOW')}
                </button>
              )}

              <button
                onClick={() => setAppUpdate(prev => ({ ...prev, available: false }))}
                className="px-2 py-1 text-xs opacity-75 hover:opacity-100 text-white cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {/* Dynamic Background Effects */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none -z-10">
          <div className="absolute top-[-20%] right-[10%] w-[50%] h-[50%] bg-purple-600/10 rounded-full blur-[140px] mix-blend-screen"></div>
          <div className="absolute bottom-[-20%] left-[10%] w-[50%] h-[50%] bg-cyan-600/10 rounded-full blur-[140px] mix-blend-screen"></div>
        </div>

        <div className="flex-1 overflow-auto p-6 sm:p-10 hide-scrollbar">
          <div className={`h-full ${activeTab === 'dashboard' ? '' : 'hidden'}`}>
            <Dashboard 
              onStartDownload={handleStartDownload} 
              t={t} 
              outputFolder={outputFolder}
              setOutputFolder={setOutputFolder}
              defaultFolder={defaultFolder}
              licenseStatus={licenseStatus}
              remainingDownloads={quota.remainingDownloads}
              onOpenLicense={() => setShowLicenseModal(true)}
              incomingUrl={incomingUrl}
              defaultProfile={settings?.outputProfile}
              onGrabbedLinks={setBrowserLinks}
            />
          </div>
          
          {activeTab === 'queue' && (
            <QueueManager 
              tasks={activeTasks} 
              onCancel={handleCancelDownload} 
              onStopLive={handleStopLive}
              onPause={handlePause} 
              onResume={handleResume} 
              onRemove={handleRemove}
              onMove={handleMove}
              queueOrder={queueOrder}
              queueHeld={queueHeld}
              settings={settings}
              t={t} 
            />
          )}
          {activeTab === 'history' && (
            <HistoryManager 
              tasks={historyTasks}
              onRemove={handleRemove}
              onClearAll={handleClearHistory}
              onOpenFile={handleOpenFile}
              onShowInFolder={handleShowInFolder}
              onRedownload={handleRedownload}
              onCut={handleCut}
              onReencode={handleReencode}
              t={t}
            />
          )}
          {/* SocialHub is ALWAYS mounted to preserve state — hidden via CSS when not active */}
          <div className={activeTab === 'socialhub' ? '' : 'hidden'}>
            <SocialHub onStartDownload={handleStartDownload} t={t} />
          </div>
          {activeTab === 'tools' && (
            <Tools t={t} outputFolder={outputFolder || defaultFolder} cutInput={cutInput} />
          )}
          {activeTab === 'settings' && <Settings language={language} setLanguage={changeLanguage} settings={settings} onUpdateSettings={updateSettings} t={t} outputFolder={outputFolder} setOutputFolder={setOutputFolder} defaultFolder={defaultFolder} appUpdate={appUpdate} setAppUpdate={setAppUpdate} appVersion={appVersion} />}
        </div>
      </main>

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
          setActiveTab('queue');
        }}
      />
      <LinksModal data={browserLinks} onClose={() => setBrowserLinks(null)} onConfirm={confirmBrowserLinks} t={t} />
      {showLicenseModal && (
        <LicenseModal 
          onClose={() => setShowLicenseModal(false)} 
          onSuccess={(st) => { setLicenseStatus(st); setShowLicenseModal(false); }} 
          remainingDownloads={quota.remainingDownloads}
          t={t} 
        />
      )}
    </div>
  );
}

