import { useState, useEffect } from 'react';
import { Download, Link, Shuffle, Sparkles, RefreshCw, Radio, FileVideo, ClipboardPaste, FolderOpen, Loader2, PlayCircle, ShieldCheck, Zap, FileDown, Magnet, Fingerprint } from 'lucide-react';
import { DownloadOptions, UrlProbe, BrowserLinks, AccountStatus, OutputProfile } from '../types';
import { Translator } from '../App';
import BatchAdd from './BatchAdd';
import SiteGrabber from './SiteGrabber';

interface DashboardProps {
  onStartDownload: (url: string, options: DownloadOptions) => string;
  t: Translator;
  outputFolder: string;
  setOutputFolder: (folder: string) => void;
  defaultFolder: string;
  licenseStatus?: string;
  remainingDownloads?: number;
  onOpenLicense?: () => void;
  /** Link handed over from outside (clipboard monitor); checked right away. */
  incomingUrl?: { url: string; nonce: number } | null;
  /** Output format chosen in the settings. */
  defaultProfile?: OutputProfile;
  /** Links found by the site grabber, shown in the link picker. */
  onGrabbedLinks?: (data: BrowserLinks) => void;
}

interface VideoMetadata {
  success: boolean;
  title?: string;
  thumbnail?: string;
  isLive?: boolean;
  filesize?: number;
  duration?: string;
  extractor?: string;
  error?: string;
  errorCode?: string;
  usedCookies?: boolean;
  /** Site whose account (signed in from the app) was used, if any. */
  account?: AccountStatus['site'] | null;
}

/** Why the link check failed: a code from electron/ytdlp-errors.js and yt-dlp's own line. */
interface CheckFailure {
  code: string;
  detail: string;
  usedCookies: boolean;
  account: AccountStatus['site'] | null;
}

// Sites the app can sign in to itself (electron/site-login.js).
const SIGN_IN_SITES: { site: AccountStatus['site']; label: string; hosts: string[] }[] = [
  { site: 'twitch', label: 'Twitch', hosts: ['twitch.tv'] },
  { site: 'youtube', label: 'YouTube', hosts: ['youtube.com', 'youtu.be'] },
];
const signInSiteFor = (link: string) => {
  try {
    const host = new URL(link).hostname.toLowerCase();
    return SIGN_IN_SITES.find(entry => entry.hosts.some(h => host === h || host.endsWith(`.${h}`))) || null;
  } catch {
    return null;
  }
};

// Errors a browser session can solve: the error box then offers to retry with cookies.
const COOKIE_FIXABLE = ['NEEDS_LOGIN', 'SESSION_EXPIRED', 'BOT_CHECK', 'COOKIES_UNREADABLE'];
const RETRY_BROWSERS: { id: string; label: string }[] = [
  { id: 'firefox', label: 'Firefox' },
  { id: 'chrome', label: 'Chrome' },
  { id: 'edge', label: 'Edge' },
  { id: 'brave', label: 'Brave' },
];

export default function Dashboard({ onStartDownload, t, outputFolder, setOutputFolder, defaultFolder, licenseStatus = 'PRO', remainingDownloads = 10, onOpenLicense, incomingUrl, onGrabbedLinks, defaultProfile = 'best' }: DashboardProps) {
  const [url, setUrl] = useState('');
  // We no longer have a manual 'live' vs 'video' tab. It's inferred.
  const [inferredType, setInferredType] = useState<'live' | 'video'>('video');
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  // Set when the link is a plain file: it skips yt-dlp and goes to aria2.
  const [fileProbe, setFileProbe] = useState<UrlProbe | null>(null);
  // Optional published checksum: aria2 verifies the file once downloaded.
  const [expectedChecksum, setExpectedChecksum] = useState('');
  
  const [format, setFormat] = useState<DownloadOptions['format']>('optimized');
  const [outputProfile, setOutputProfile] = useState<OutputProfile>(defaultProfile);
  useEffect(() => setOutputProfile(defaultProfile), [defaultProfile]);
  // Lives are recorded as they come: the mode only covers videos and VODs.
  const twitchMode = inferredType === 'video' && outputProfile === 'twitch';
  const [resolution, setResolution] = useState<'1080' | '720' | '480' | '360'>(() => licenseStatus === 'FREE' ? '720' : '1080');
  const [cookieBrowser, setCookieBrowser] = useState<string>('none');
  const [cookieFilePath, setCookieFilePath] = useState<string>('');
  const useCookies = cookieBrowser !== 'none' && (cookieBrowser !== 'file' || Boolean(cookieFilePath));
  const [ghostMode, setGhostMode] = useState(false);
  const [relentlessMode, setRelentlessMode] = useState(false);
  const autoCut = false;
  const [isChecking, setIsChecking] = useState(false);
  const [checkError, setCheckError] = useState<CheckFailure | null>(null);

  useEffect(() => {
    if (licenseStatus === 'FREE' && resolution === '1080') {
      setResolution('720');
    }
  }, [licenseStatus, resolution]);

  const formatBytes = (bytes?: number | null, decimals = 2) => {
    if (!bytes) return t('UNKNOWN_SIZE');
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  const handleSelectCookieFile = async () => {
    const file = await window.electronAPI?.selectCookieFile();
    if (file) setCookieFilePath(file);
  };

  // From the error box: sign in on the site inside the app, then check the link again with that account.
  const [signingIn, setSigningIn] = useState(false);
  const signInAndRetry = async (site: AccountStatus['site']) => {
    if (!window.electronAPI?.signInAccount) return;
    setSigningIn(true);
    try {
      const result = await window.electronAPI.signInAccount(site);
      if (result.accounts.find(entry => entry.site === site)?.signedIn) {
        // No browser chosen any more: the app's account is used for this site.
        setCookieBrowser('none');
        handleURLComplete(url, { browser: 'none' });
      }
    } finally {
      setSigningIn(false);
    }
  };

  // From the error box: keep the chosen cookies for the download and check the link again.
  const retryWithCookies = async (browser: string) => {
    if (browser === 'file') {
      const file = await window.electronAPI?.selectCookieFile();
      if (!file) return;
      setCookieBrowser('file');
      setCookieFilePath(file);
      handleURLComplete(url, { browser: 'file', filePath: file });
      return;
    }
    setCookieBrowser(browser);
    handleURLComplete(url, { browser });
  };

  const handleSelectOutputFolder = async () => {
    if (window.electronAPI?.selectFolder) {
      const folder = await window.electronAPI.selectFolder();
      if (folder) {
        setOutputFolder(folder);
        (window.electronAPI as any)?.saveOutputFolder?.(folder);
      }
    }
  };

  // cookies: retry with a browser (or cookies.txt) chosen from the error box, before state updates land.
  const handleURLComplete = async (targetUrl: string, cookies?: { browser: string; filePath?: string }) => {
    if (!targetUrl || !window.electronAPI?.getVideoInfo) return;
    const browser = cookies ? cookies.browser : cookieBrowser;
    const filePath = cookies ? (cookies.filePath || '') : cookieFilePath;
    const withCookies = browser !== 'none' && (browser !== 'file' || Boolean(filePath));
    setIsChecking(true);
    setCheckError(null);
    setMetadata(null);
    setFileProbe(null);
    setRelentlessMode(false); // Reset entre chaque nouveau lien
    
    try {
      const probe = await window.electronAPI.probeUrl?.(targetUrl);
      if (probe?.kind === 'file' || probe?.kind === 'torrent') {
        setExpectedChecksum('');
        setFileProbe(probe);
        setIsChecking(false);
        return;
      }
      const data: VideoMetadata = await window.electronAPI.getVideoInfo(targetUrl, {
          useCookies: withCookies, cookieBrowser: browser, cookieFilePath: filePath
      });
      if (data.success) {
         setMetadata(data);
         const type = data.isLive ? 'live' : 'video';
         setInferredType(type);
         // Auto-activer le mode acharné pour les vrais lives détectés
         if (type === 'live') {
            setRelentlessMode(true);
         }
         if (type === 'video' && (format === 'eco' || format === 'master')) {
            setFormat('video_all');
         } else if (type === 'live' && (format === 'video_only' || format === 'video_all')) {
            setFormat('optimized');
         }
      } else {
         setCheckError({ code: data.errorCode || 'UNKNOWN', detail: data.error || '', usedCookies: Boolean(data.usedCookies), account: data.account || null });
      }
    } catch(e: any) {
      setCheckError({ code: 'UNKNOWN', detail: e?.message || '', usedCookies: withCookies, account: null });
    }
    setIsChecking(false);
  };

  useEffect(() => {
    if (!incomingUrl) return;
    setUrl(incomingUrl.url);
    handleURLComplete(incomingUrl.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingUrl]);

  const handleUrlChange = (e: any) => {
     const value = e.target.value;
     setUrl(value);
     setMetadata(null);
     setFileProbe(null);
     setCheckError(null);
     setRelentlessMode(false); // Reset quand l'utilisateur change le lien
  };

  const handlePasteAndCheck = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text);
        if (text.startsWith('http')) {
           handleURLComplete(text);
        }
      }
    } catch (e) {}
  };

  // On Enter key
  const handleKeyDown = (e: any) => {
     if (e.key === 'Enter') {
         if (url.startsWith('http')) {
             handleURLComplete(url);
         }
     }
  };

  const handleDownload = () => {
    if (!url) return;
    if (licenseStatus === 'FREE' && remainingDownloads <= 0) {
       onOpenLicense?.();
       return;
    }
    
    let finalUseCookies = useCookies;
    let finalCookieBrowser = cookieBrowser;
    let finalCookieFilePath = cookieFilePath;
    
    if (!useCookies && metadata && (metadata as any).stealthCookiePath) {
        finalUseCookies = true;
        finalCookieBrowser = 'file';
        finalCookieFilePath = (metadata as any).stealthCookiePath;
    }
    
    onStartDownload(url, { format: twitchMode ? 'video_all' : format, outputProfile: twitchMode ? 'twitch' : 'best', resolution, useCookies: finalUseCookies, cookieBrowser: finalCookieBrowser, cookieFilePath: finalCookieFilePath, ghostMode, relentlessMode, autoCut, outputFolder, isLive: inferredType === 'live', title: metadata?.title || undefined, rawUrl: (metadata as any).rawUrl, cookies: (metadata as any).cookies });
    setUrl('');
    setMetadata(null);
    setOutputProfile(defaultProfile);
  };

  const handleDownloadFile = () => {
    if (!url || !fileProbe) return;
    if (licenseStatus === 'FREE' && remainingDownloads <= 0) {
       onOpenLicense?.();
       return;
    }
    onStartDownload(url, {
      format: 'master',
      useCookies: false,
      ghostMode: false,
      relentlessMode: false,
      autoCut: false,
      outputFolder,
      engine: 'aria2',
      fileName: fileProbe.kind === 'torrent' ? undefined : fileProbe.fileName || undefined,
      title: fileProbe.fileName || undefined,
      checksum: fileProbe.kind === 'file' && expectedChecksum.trim() ? expectedChecksum.trim() : undefined,
    });
    setUrl('');
    setFileProbe(null);
    setExpectedChecksum('');
  };

  // A local .torrent / .metalink file goes straight to aria2.
  const handleOpenTorrentFile = async () => {
    const file = await window.electronAPI?.selectTorrentFile?.();
    if (!file) return;
    if (licenseStatus === 'FREE' && remainingDownloads <= 0) {
      onOpenLicense?.();
      return;
    }
    const name = file.split(/[\\/]/).pop() || file;
    onStartDownload(`file:///${file.replace(/\\/g, '/')}`, {
      format: 'master', useCookies: false, ghostMode: false, relentlessMode: false, autoCut: false,
      outputFolder, engine: 'aria2', torrentFile: file, title: name,
    });
  };

  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 duration-500 h-full flex flex-col xl:flex-row gap-8">
      
      {/* LEFT COLUMN: ACTION & CONFIGURATION */}
      <div className="flex-1 space-y-6">
        <div className="bg-white border border-slate-200/90 p-6 sm:p-8 rounded-3xl shadow-sm relative overflow-visible">
          <h2 className="text-2xl font-black bg-clip-text text-transparent bg-gradient-to-r from-cyan-600 to-purple-600 mb-6 flex items-center gap-3">
            {t('NEW_DOWNLOAD')}
            {isChecking && <Loader2 className="w-5 h-5 text-cyan-600 animate-spin" />}
          </h2>
          
          <div className="space-y-6">
            {/* URL Input */}
            <div className="relative group flex gap-2">
              <div className="relative flex-1">
                <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none">
                  <Link className="w-5 h-5 text-slate-400 group-focus-within:text-cyan-600 transition-colors" />
                </div>
                <input 
                  type="text" 
                  placeholder={t('URL_PLACEHOLDER')} 
                  value={url}
                  onChange={handleUrlChange}
                  onKeyDown={handleKeyDown}
                  className="w-full bg-slate-50 border border-slate-300 rounded-2xl py-4 pl-12 pr-12 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 transition-all font-semibold shadow-sm"
                />
                <button
                   onClick={handlePasteAndCheck}
                   className="absolute inset-y-0 right-4 flex items-center justify-center cursor-pointer text-slate-400 hover:text-cyan-600 transition-all duration-300"
                   title={t('SMART_PASTE')}
                >
                   <ClipboardPaste className="w-5 h-5" />
                </button>
              </div>
              
              {!metadata && !fileProbe && !isChecking && url && (
                <button onClick={() => handleURLComplete(url)} className="px-6 rounded-2xl bg-cyan-600 text-white font-black hover:bg-cyan-500 transition-colors shadow-md shadow-cyan-600/20">
                  {t('VALIDATE')}
                </button>
              )}
            </div>

            {!url && !metadata && !fileProbe && (
              <button
                onClick={handleOpenTorrentFile}
                className="flex items-center gap-2 text-xs font-bold text-slate-500 hover:text-cyan-700 cursor-pointer"
              >
                <Magnet className="w-4 h-4" /> {t('OPEN_TORRENT_FILE')}
              </button>
            )}

            {checkError && (
              <div role="alert" className="p-4 bg-red-50 border border-red-200 text-red-800 rounded-xl text-sm space-y-3">
                <div>
                  <p className="font-bold">{t(`PREVIEW_ERR_${checkError.code}`)}</p>
                  <p className="text-red-700 mt-1">
                    {checkError.account && checkError.code === 'SESSION_EXPIRED'
                      ? t('PREVIEW_HINT_ACCOUNT_EXPIRED').replace('{site}', signInSiteFor(url)?.label || checkError.account)
                      : checkError.account
                      ? t('PREVIEW_HINT_ACCOUNT_NO_ACCESS').replace('{site}', signInSiteFor(url)?.label || checkError.account)
                      : checkError.code === 'NEEDS_LOGIN' && checkError.usedCookies
                      ? t('PREVIEW_HINT_LOGIN_WITH_COOKIES')
                      : t(`PREVIEW_HINT_${checkError.code}`)}
                  </p>
                </div>
                {COOKIE_FIXABLE.includes(checkError.code) && url && (!checkError.account || checkError.code === 'SESSION_EXPIRED') && signInSiteFor(url) && (
                  <div className="bg-white/70 border border-red-200 rounded-lg p-3 flex flex-wrap items-center gap-3">
                    <button
                      onClick={() => signInAndRetry(signInSiteFor(url)!.site)}
                      disabled={isChecking || signingIn}
                      className="px-4 py-2 rounded-lg text-sm font-black bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50 flex items-center gap-2"
                    >
                      {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
                      {t('SIGN_IN_TO').replace('{site}', signInSiteFor(url)!.label)}
                    </button>
                    <span className="text-xs text-red-900/80 flex-1 min-w-[180px]">{signingIn ? t('SIGN_IN_WAITING') : t('SIGN_IN_RECOMMENDED')}</span>
                  </div>
                )}
                {COOKIE_FIXABLE.includes(checkError.code) && url && (
                  <div>
                    <p className="text-xs font-bold text-red-900 mb-2">{signInSiteFor(url) && (!checkError.account || checkError.code === 'SESSION_EXPIRED') ? t('PREVIEW_OR_RETRY_WITH_COOKIES') : t('PREVIEW_RETRY_WITH_COOKIES')}</p>
                    <div className="flex flex-wrap gap-2">
                      {RETRY_BROWSERS.map(browser => (
                        <button
                          key={browser.id}
                          onClick={() => retryWithCookies(browser.id)}
                          disabled={isChecking}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors disabled:opacity-50 ${cookieBrowser === browser.id ? 'bg-red-700 text-white border-red-700' : 'bg-white text-red-800 border-red-200 hover:bg-red-100'}`}
                        >
                          {browser.label}
                        </button>
                      ))}
                      <button
                        onClick={() => retryWithCookies('file')}
                        disabled={isChecking}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold border bg-white text-red-800 border-red-200 hover:bg-red-100 disabled:opacity-50"
                      >
                        {t('PREVIEW_COOKIES_FILE')}
                      </button>
                    </div>
                  </div>
                )}
                {checkError.detail && (
                  <details className="text-xs text-red-700/80">
                    <summary className="cursor-pointer font-semibold">{t('PREVIEW_DETAILS')}</summary>
                    <p className="mt-1 break-words font-mono">{checkError.detail}</p>
                  </details>
                )}
              </div>
            )}

            {/* PLAIN FILE: multi-connection download with aria2 */}
            {fileProbe && (
              <div className="space-y-4 animate-in zoom-in-95 duration-300">
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex gap-4 items-center shadow-sm">
                  <div className="w-14 h-14 shrink-0 rounded-xl bg-cyan-50 border border-cyan-100 flex items-center justify-center">
                    <FileDown className="w-7 h-7 text-cyan-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-slate-900 truncate" title={fileProbe.fileName || url}>{fileProbe.fileName || url}</h3>
                    <div className="flex items-center flex-wrap gap-2 mt-2 text-xs font-bold">
                      <span className="bg-slate-100 px-2 py-1 rounded text-slate-600 border border-slate-200 uppercase tracking-wider">{fileProbe.kind === 'torrent' ? t('TORRENT_DOWNLOAD') : t('FILE_DOWNLOAD')}</span>
                      {fileProbe.size ? (
                        <span className="bg-blue-50 text-blue-700 px-2 py-1 rounded border border-blue-200">{formatBytes(fileProbe.size)}</span>
                      ) : null}
                      {fileProbe.resumable !== null && fileProbe.resumable !== undefined && (
                        <span className={`px-2 py-1 rounded border ${fileProbe.resumable ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                          {fileProbe.resumable ? t('RESUMABLE') : t('NOT_RESUMABLE')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex items-center gap-3 shadow-sm">
                  <FolderOpen className="w-5 h-5 text-slate-500" />
                  <div className="flex-1 min-w-0">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">{t('DESTINATION_FOLDER')}</span>
                    <div className="text-xs text-slate-700 font-medium truncate tracking-tight">{outputFolder || defaultFolder}</div>
                  </div>
                  <button onClick={handleSelectOutputFolder} className="text-xs bg-slate-200 hover:bg-slate-300 px-3 py-1.5 rounded-lg text-slate-700 transition-colors border border-slate-300 font-bold shadow-sm cursor-pointer">
                    {t('MODIFY')}
                  </button>
                </div>

                {fileProbe.kind === 'torrent' ? (
                  <p className="text-xs text-slate-500 font-medium px-1">{t('TORRENT_HINT')}</p>
                ) : (
                  <label className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex items-center gap-3 shadow-sm">
                    <Fingerprint className="w-5 h-5 text-slate-500 shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[10px] font-bold text-slate-500 uppercase">{t('CHECKSUM_EXPECTED')}</span>
                      <input
                        value={expectedChecksum}
                        onChange={(e) => setExpectedChecksum(e.target.value)}
                        placeholder={t('CHECKSUM_PLACEHOLDER')}
                        spellCheck={false}
                        className="w-full bg-transparent text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:outline-none"
                      />
                    </span>
                  </label>
                )}

                <button
                  onClick={handleDownloadFile}
                  className="w-full py-4 rounded-2xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:brightness-110 text-white font-black flex items-center justify-center gap-2 shadow-lg shadow-cyan-600/20 transition-all cursor-pointer"
                >
                  <Zap className="w-5 h-5" /> {t('TURBO_DOWNLOAD')}
                </button>
              </div>
            )}

            {/* PRE-FLIGHT VALIDATION CARD */}
            {metadata && (
              <div className="p-1 rounded-2xl bg-gradient-to-r from-cyan-500/20 to-purple-500/20 animate-in zoom-in-95 duration-300">
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex gap-4 overflow-hidden relative shadow-sm">
                   {metadata.thumbnail ? (
                     <div className="w-32 h-24 shrink-0 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 relative">
                        <img src={metadata.thumbnail} className="w-full h-full object-cover" alt="Thumb" />
                        {metadata.isLive && (
                           <div className="absolute top-1 left-1 bg-red-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded flex items-center gap-1 shadow-black/20 shadow-md">
                             <div className="w-1.5 h-1.5 bg-white rounded-full animate-ping" /> LIVE
                           </div>
                        )}
                        {!metadata.isLive && metadata.duration && (
                           <div className="absolute bottom-1 right-1 bg-black/70 px-1 rounded text-[10px] font-mono text-white">
                             {metadata.duration}
                           </div>
                        )}
                     </div>
                   ) : (
                     <div className="w-32 h-24 shrink-0 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400">
                        <PlayCircle className="w-8 h-8 opacity-50" />
                     </div>
                   )}
                   
                   <div className="flex-1 min-w-0 pr-4">
                      <h3 className="font-bold text-slate-900 truncate mb-1">{metadata.title || t('UNKNOWN_VIDEO')}</h3>
                      
                      <div className="flex items-center flex-wrap gap-2 mt-2">
                        <span className="bg-slate-100 px-2 py-1 rounded text-slate-600 border border-slate-200 text-xs font-bold uppercase tracking-wider">
                          {metadata.extractor}
                        </span>
                        
                        <div className="bg-slate-100 p-0.5 rounded-lg flex inline-flex border border-slate-200/60 shadow-inner">
                           <button 
                             onClick={() => {
                               setInferredType('video');
                               setRelentlessMode(false);
                             }}
                             className={`px-3 py-1 rounded-md text-xs font-bold transition-all ${inferredType === 'video' ? 'bg-white text-slate-800 shadow-sm border border-slate-200/50' : 'text-slate-500 hover:text-slate-700'}`}
                           >
                             🎥 {t('VIDEO')}
                           </button>
                           <button 
                             onClick={() => {
                               setInferredType('live');
                               if (metadata.extractor === 'facebook') setRelentlessMode(true);
                             }}
                             className={`px-3 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1 ${inferredType === 'live' ? 'bg-red-500 text-white shadow-md shadow-red-500/20' : 'text-slate-500 hover:text-slate-700'}`}
                           >
                             <div className={`w-1.5 h-1.5 rounded-full ${inferredType === 'live' ? 'bg-white animate-pulse' : 'bg-slate-400'}`} />
                             {t('LIVE')}
                           </button>
                        </div>
                        
                        {inferredType !== 'live' && metadata.filesize && (
                          <span className="bg-blue-50 text-blue-700 px-2 py-1 rounded border border-blue-200 text-xs font-medium ml-auto">
                            ~{formatBytes(metadata.filesize)}
                          </span>
                        )}
                      </div>

                      {/* Smart Tip for Facebook Lives */}
                      {inferredType === 'live' && metadata.extractor === 'facebook' && (
                        <div className="mt-3 text-[11px] font-bold text-pink-700 bg-pink-50 border border-pink-100 px-3 py-2 rounded-lg flex items-start gap-2 shadow-sm">
                           <span className="text-pink-500 text-sm mt-0.5">💡</span>
                           <p>{t('FACEBOOK_LIVE_TIP')}</p>
                        </div>
                      )}

                      {/* Cookie warning for platforms that need auth */}
                      {!useCookies && ['youtube', 'tiktok', 'facebook'].includes((metadata.extractor || '').toLowerCase()) && (
                        <div className="mt-3 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-100 px-3 py-2 rounded-lg flex items-start gap-2 shadow-sm">
                           <span className="text-amber-500 text-sm mt-0.5">⚠️</span>
                           <p>{t('COOKIE_WARNING').replace('{extractor}', String(metadata.extractor))}</p>
                        </div>
                      )}
                   </div>
                </div>
              </div>
            )}

            {/* If metadata exists, show options */}
            {metadata && (
               <div className="space-y-4 animate-in slide-in-from-bottom-4 duration-500">
                 
                  {/* Destination */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex items-center gap-3 shadow-sm">
                    <FolderOpen className="w-5 h-5 text-slate-500" />
                    <div className="flex-1 min-w-0">
                      <span className="text-[10px] font-bold text-slate-500 uppercase">{t('DESTINATION_FOLDER')}</span>
                      <div className="text-xs text-slate-700 font-medium truncate tracking-tight">{outputFolder || defaultFolder}</div>
                    </div>
                    <button onClick={handleSelectOutputFolder} className="text-xs bg-slate-200 hover:bg-slate-300 px-3 py-1.5 rounded-lg text-slate-700 transition-colors border border-slate-300 font-bold shadow-sm cursor-pointer">
                      {t('MODIFY')}
                    </button>
                  </div>

                  {inferredType === 'video' && (
                    <fieldset className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                      <legend className="sr-only">{t('OUTPUT_FORMAT')}</legend>
                      <div className="text-sm text-slate-900 font-extrabold mb-3" aria-hidden="true">{t('OUTPUT_FORMAT')}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {(['best', 'twitch'] as const).map(profile => (
                          <label key={profile} className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${outputProfile === profile ? 'border-purple-500 bg-purple-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                            <input type="radio" name="output-profile" value={profile} checked={outputProfile === profile} onChange={() => setOutputProfile(profile)} className="mt-0.5 accent-purple-600 cursor-pointer" />
                            <span>
                              <span className="block text-sm font-bold text-slate-900">{t(`PROFILE_${profile}`)}</span>
                              <span className="block text-xs text-slate-600">{t(`PROFILE_${profile}_DESC`)}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {/* Format/Options Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                     {twitchMode && (
                       <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 shadow-sm">
                         <div className="text-sm text-blue-900 font-extrabold mb-2">{t('FORMAT_QUALITY')}</div>
                         <p className="text-xs text-slate-700 leading-relaxed">{t(licenseStatus === 'FREE' ? 'TWITCH_RULES_FREE' : 'TWITCH_RULES')}</p>
                       </div>
                     )}
                     <div className={`bg-blue-50 border border-blue-100 rounded-xl p-4 shadow-sm ${twitchMode ? 'hidden' : ''}`}>
                        <label className="text-sm text-blue-900 font-extrabold mb-3 block">{t('FORMAT_QUALITY')}</label>
                        <div className="grid grid-cols-2 gap-2">
                        {(inferredType === 'live' ? [
                          { id: 'eco', label: t('ECO_480'), isPro: false },
                          { id: 'optimized', label: t('OPT_1080'), isPro: false },
                          { id: 'master', label: t('MASTER'), isPro: false },
                          { id: 'audio', label: t('AUDIO_ONLY'), isPro: true },
                        ] : [
                          { id: 'video_all', label: t('VIDEO_ALL'), isPro: false },
                          { id: 'video_only', label: t('VIDEO_ONLY'), isPro: true },
                          { id: 'audio', label: t('AUDIO_ONLY'), isPro: true },
                        ]).map((opt) => {
                          const disabled = opt.isPro && licenseStatus === 'FREE';
                          return (
                          <button
                            key={opt.id} disabled={disabled}
                            onClick={() => setFormat(opt.id as DownloadOptions['format'])}
                            className={`py-2 px-3 relative flex justify-center text-center rounded-lg text-sm transition-all font-bold shadow-sm ${disabled ? 'opacity-50 border-dashed border-slate-300 bg-white text-slate-400' : 'cursor-pointer'} ${
                              format === opt.id && !disabled ? (inferredType === 'live' ? 'bg-cyan-600 text-white border border-cyan-700 shadow-md shadow-cyan-600/20' : 'bg-purple-600 text-white border border-purple-700 shadow-md shadow-purple-600/20') : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                            } ${inferredType === 'video' && opt.id === 'audio' ? 'col-span-2' : ''}`}
                          >
                            {opt.label}
                          </button>
                        )})}
                        </div>
                     </div>

                     {/* Right Panel Smart Addons or Resolution */}
                     <div className="bg-purple-50 border border-purple-100 rounded-xl p-4 flex flex-col gap-3 shadow-sm">
                         {inferredType === 'video' && !twitchMode && format !== 'audio' && (
                            <div className="mb-2">
                              <label className="text-sm text-purple-900 font-extrabold mb-2 block flex items-center justify-between">
                                <span>{t('RESOLUTION')}</span>
                                {licenseStatus === 'FREE' && (
                                  <span className="text-[10px] text-purple-600 font-bold bg-purple-100 px-2 py-0.5 rounded-full">
                                    720p Max (FREE)
                                  </span>
                                )}
                              </label>
                              <div className="flex gap-2">
                                {['1080', '720', '480', '360'].map(res => {
                                  const isDisabled = res === '1080' && licenseStatus === 'FREE';
                                  return (
                                    <button 
                                      key={res} 
                                      disabled={isDisabled}
                                      onClick={() => !isDisabled && setResolution(res as any)} 
                                      className={`flex-1 py-1.5 text-xs rounded-lg font-bold transition-all shadow-sm relative flex items-center justify-center gap-1 ${
                                        isDisabled 
                                          ? 'opacity-40 border-dashed border-slate-300 bg-slate-100 text-slate-400 cursor-not-allowed' 
                                          : resolution === res 
                                          ? 'bg-purple-600 text-white border border-purple-700 shadow-md shadow-purple-600/20 cursor-pointer' 
                                          : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300 hover:bg-slate-50 cursor-pointer'
                                      }`}
                                      title={isDisabled ? t('RES_1080_PRO_ONLY') : ''}
                                    >
                                      {res}p
                                      {isDisabled && <span className="text-[9px] font-black text-purple-600 bg-purple-100 px-1 rounded">PRO</span>}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                         )}

                        <label className="flex items-center space-x-3 cursor-pointer group">
                          <input type="checkbox" className="hidden" checked={ghostMode} onChange={e => setGhostMode(e.target.checked)} />
                          <div className={`p-1.5 rounded-lg transition-colors border ${ghostMode ? 'bg-purple-100 text-purple-600 border-purple-200' : 'bg-white text-slate-400 border-slate-200'}`}><Shuffle className="w-3 h-3" /></div>
                          <div className={`flex-1 text-sm font-bold ${ghostMode ? 'text-purple-900' : 'text-slate-600'}`}>{t('GHOST_MODE')}</div>
                          <div className={`w-8 h-4 rounded-full relative shadow-inner ${ghostMode ? 'bg-purple-600' : 'bg-slate-300'}`}>
                            <div className={`absolute top-0.5 left-0.5 bg-white w-3 h-3 rounded-full transition-transform shadow ${ghostMode ? 'translate-x-4' : ''}`}></div>
                          </div>
                        </label>

                        <div className="pt-2 border-t border-purple-100">
                          <label className="text-xs font-bold text-purple-900 block mb-1">{t('COOKIES_OPTIONAL')}</label>
                          <div className="flex gap-2">
                            <select
                              value={cookieBrowser}
                              onChange={event => setCookieBrowser(event.target.value)}
                              className="flex-1 bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-700"
                            >
                              <option value="none">{t('COOKIES_NONE')}</option>
                              <option value="firefox">Firefox</option>
                              <option value="chrome">Chrome</option>
                              <option value="edge">Edge</option>
                              <option value="brave">Brave</option>
                              <option value="file">cookies.txt</option>
                            </select>
                            {cookieBrowser === 'file' && (
                              <button onClick={handleSelectCookieFile} className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-200 rounded-lg text-slate-700">
                                {cookieFilePath ? t('COOKIES_FILE_CHANGE') : t('COOKIES_FILE_CHOOSE')}
                              </button>
                            )}
                          </div>
                        </div>
                        
                        {inferredType === 'live' && (
                           <>
                             <label className="flex items-center space-x-3 cursor-pointer group">
                                <input type="checkbox" className="hidden" checked={relentlessMode} onChange={e => setRelentlessMode(e.target.checked)} />
                                <div className={`p-1.5 rounded-lg transition-colors border ${relentlessMode ? 'bg-pink-100 text-pink-600 border-pink-200' : 'bg-white text-slate-400 border-slate-200'}`}><RefreshCw className="w-3 h-3" /></div>
                                <div className={`flex-1 text-sm font-bold ${relentlessMode ? 'text-pink-900' : 'text-slate-600'}`}>{t('RELENTLESS_MODE')}</div>
                                <div className={`w-8 h-4 rounded-full relative shadow-inner ${relentlessMode ? 'bg-pink-500' : 'bg-slate-300'}`}>
                                  <div className={`absolute top-0.5 left-0.5 bg-white w-3 h-3 rounded-full transition-transform shadow ${relentlessMode ? 'translate-x-4' : ''}`}></div>
                                </div>
                              </label>
                           </>
                        )}
                     </div>
                  </div>

                  <div className="space-y-2">
                    <button 
                      onClick={handleDownload}
                      className={`w-full py-4 rounded-xl font-black text-lg transition-all duration-300 flex items-center justify-center gap-3 cursor-pointer ${
                        licenseStatus === 'FREE' && remainingDownloads <= 0
                          ? 'bg-gradient-to-r from-red-600 to-pink-600 text-white shadow-lg shadow-red-500/30'
                          : 'bg-gradient-to-r from-cyan-500 to-purple-600 text-white shadow-[0_5px_15px_rgba(34,211,238,0.3)] hover:shadow-[0_12px_25px_rgba(168,85,247,0.5)] hover:-translate-y-1 hover:scale-[1.02]'
                      }`}
                    >
                      <Download className="w-6 h-6" />
                      {licenseStatus === 'FREE' && remainingDownloads <= 0
                        ? t('QUOTA_EXHAUSTED_ACTIVATE')
                        : t('DOWNLOAD_NOW')}
                    </button>

                    {licenseStatus === 'FREE' && (
                      <div className="text-center text-xs text-slate-400 font-medium">
                        {t('TRIAL_OFFER')} <span className={remainingDownloads <= 2 ? 'text-red-400 font-bold' : 'text-cyan-400 font-bold'}>{t('TRIAL_DOWNLOADS_LEFT').replace('{count}', String(remainingDownloads))}</span>
                      </div>
                    )}
                  </div>
               </div>
            )}
          </div>
        </div>

        <SiteGrabber t={t} onLinks={(data) => onGrabbedLinks?.(data)} />

        <BatchAdd
          onStartDownload={onStartDownload}
          t={t}
          outputFolder={outputFolder}
          licenseStatus={licenseStatus}
          remainingDownloads={remainingDownloads}
          onOpenLicense={onOpenLicense}
        />
      </div>

      {/* RIGHT COLUMN: VALUE PROP / INFO (Split Screen Design) */}
      <div className="w-full xl:w-[400px] flex flex-col gap-6">
        <div className="bg-gradient-to-br from-indigo-50 via-purple-50 to-cyan-50 border border-indigo-100 rounded-3xl p-8 relative overflow-hidden h-full shadow-lg">
          <div className="absolute top-0 right-0 w-64 h-64 bg-cyan-400/20 rounded-full blur-[80px] pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-64 h-64 bg-purple-400/20 rounded-full blur-[80px] pointer-events-none" />
          
          <div className="relative z-10 flex flex-col h-full justify-between">
            <div>
               <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-cyan-100 border border-cyan-200 text-cyan-800 font-extrabold text-xs mb-8 shadow-sm">
                 <Zap className="w-3 h-3 text-cyan-600" />
                 {t('DASH_BANNER_BADGE')}
               </div>
             
               <h3 className="text-3xl font-black text-slate-900 mb-6 leading-tight">
                 {t('DASH_BANNER_TITLE_1')} <br/>
                 <span className="bg-clip-text text-transparent bg-gradient-to-r from-cyan-600 to-purple-600">{t('DASH_BANNER_TITLE_2')}</span>
               </h3>

               <ul className="space-y-6">
                 <li className="flex gap-4">
                   <div className="w-10 h-10 rounded-xl bg-red-100 flex items-center justify-center shrink-0 border border-red-200 shadow-sm">
                     <Radio className="w-5 h-5 text-red-600" />
                   </div>
                   <div>
                     <h4 className="font-bold text-slate-900 mb-1">{t('DASH_BANNER_FEAT1_TITLE')}</h4>
                     <p className="text-sm text-slate-600 font-medium leading-relaxed">{t('DASH_BANNER_FEAT1_DESC')}</p>
                   </div>
                 </li>
                 <li className="flex gap-4">
                   <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0 border border-emerald-200 shadow-sm">
                     <ShieldCheck className="w-5 h-5 text-emerald-600" />
                   </div>
                   <div>
                     <h4 className="font-bold text-slate-900 mb-1">{t('DASH_BANNER_FEAT2_TITLE')}</h4>
                     <p className="text-sm text-slate-600 font-medium leading-relaxed">{t('DASH_BANNER_FEAT2_DESC')}</p>
                   </div>
                 </li>
                  <li className="flex gap-4">
                    <div className="w-10 h-10 rounded-xl bg-purple-100 flex items-center justify-center shrink-0 border border-purple-200 shadow-sm">
                      <Sparkles className="w-5 h-5 text-purple-600" />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900 mb-1">{t('DASH_BANNER_FEAT3_TITLE')}</h4>
                      <p className="text-sm text-slate-600 font-medium leading-relaxed">{t('DASH_BANNER_FEAT3_DESC')}</p>
                    </div>
                  </li>
                 <li className="flex gap-4">
                   <div className="w-10 h-10 rounded-xl bg-blue-100 flex items-center justify-center shrink-0 border border-blue-200 shadow-sm">
                     <FileVideo className="w-5 h-5 text-blue-600" />
                   </div>
                   <div>
                     <h4 className="font-bold text-slate-900 mb-1">{t('DASH_BANNER_FEAT4_TITLE')}</h4>
                     <p className="text-sm text-slate-600 font-medium leading-relaxed">{t('DASH_BANNER_FEAT4_DESC')}</p>
                   </div>
                 </li>
               </ul>
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}
