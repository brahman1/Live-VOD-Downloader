import { useEffect, useRef, useState } from 'react';
import { Download, Link, ListPlus, Loader2, FolderOpen, Fingerprint, Magnet, PlayCircle, FileDown, X, TriangleAlert, Info } from 'lucide-react';
import { DownloadOptions, UrlProbe, AccountStatus, OutputProfile } from '../types';
import { Translator, Language } from '../App';
import { shortcut } from '../platform';
import { formatBytes, remoteImage } from '../taskDisplay';
import { Button, IconButton, Segmented, Switch, Tag, cx } from './ui';

interface AddBarProps {
  onStartDownload: (url: string, options: DownloadOptions) => string;
  t: Translator;
  language: Language;
  outputFolder: string;
  setOutputFolder: (folder: string) => void;
  defaultFolder: string;
  licenseStatus?: string;
  onOpenLicense?: () => void;
  /**
   * Link handed over from outside (clipboard monitor, browser extension); checked right away.
   * cookies: the browser's session for that link, when the extension sent it along.
   */
  incomingUrl?: { url: string; nonce: number; cookies?: string } | null;
  /** Output format chosen in the settings. */
  defaultProfile?: OutputProfile;
  onOpenBatch: () => void;
  /** A link arrived by paste or drop while another screen was shown. */
  onLinkReceived?: () => void;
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
  stealthCookiePath?: string;
  rawUrl?: string;
  cookies?: string;
}

/** Why the link check failed: a code from electron/ytdlp-errors.js and yt-dlp's own line. */
interface CheckFailure {
  code: string;
  detail: string;
  usedCookies: boolean;
  account: AccountStatus['site'] | null;
}

// The site of a link, among those the app can sign in to itself (electron/site-login.js).
const signInSiteFor = (link: string, sites: AccountStatus[]) => {
  try {
    const host = new URL(link).hostname.toLowerCase();
    return sites.find(entry => entry.hosts.some(h => host === h || host.endsWith(`.${h}`))) || null;
  } catch {
    return null;
  }
};

// Errors a browser session can solve: the error box then offers to retry with cookies.
const COOKIE_FIXABLE = ['NEEDS_LOGIN', 'SESSION_EXPIRED', 'BOT_CHECK', 'COOKIES_UNREADABLE'];

const LINK = /^(https?:\/\/|magnet:\?)\S+$/i;
type Resolution = 'max' | '1080' | '720' | '480' | '360';
const TORRENT_FILE = /\.(torrent|metalink|meta4)$/i;
const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

const FIELD_LABEL = 'block text-[11px] font-semibold text-ink3 mb-1.5';

/** The link bar: paste or drop a link, see what it is, choose how to get it. */
export default function AddBar({ onStartDownload, t, language, outputFolder, setOutputFolder, defaultFolder, licenseStatus = 'PRO', onOpenLicense, incomingUrl, defaultProfile = 'best', onOpenBatch, onLinkReceived }: AddBarProps) {
  const [url, setUrl] = useState('');
  // Live or video is read from the link; the user can still switch.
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
  const isFree = licenseStatus === 'FREE';
  // The Twitch-ready mode is part of Pro.
  const twitchMode = inferredType === 'video' && outputProfile === 'twitch' && !isFree;
  // 'max' is the original picture, 4K and beyond (Pro).
  const [resolution, setResolutionState] = useState<Resolution>('1080');
  const setResolution = (value: Resolution) => setResolutionState(value);
  useEffect(() => {
    if (isFree && resolution === 'max') setResolutionState('1080');
  }, [isFree, resolution]);
  const [cookieBrowser, setCookieBrowser] = useState<string>('none');
  const [cookieFilePath, setCookieFilePath] = useState<string>('');
  // The browser's session that came with the link from the extension: for that link only.
  const [browserCookies, setBrowserCookies] = useState('');
  const useCookies = cookieBrowser !== 'none' && (cookieBrowser !== 'file' || Boolean(cookieFilePath));
  const [ghostMode, setGhostMode] = useState(false);
  const [relentlessMode, setRelentlessMode] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  // Waiting for the user's OK in the browser (sign-in shared by the extension).
  const [askingBrowser, setAskingBrowser] = useState(false);
  const [checkError, setCheckError] = useState<CheckFailure | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Sites the app can sign in to, and whether Firefox (the only browser whose cookies can
  // still be read on Windows) is installed.
  const [signInSites, setSignInSites] = useState<AccountStatus[]>([]);
  const [firefoxInstalled, setFirefoxInstalled] = useState(false);
  useEffect(() => {
    window.electronAPI?.getAccounts?.().then(setSignInSites).catch(() => {});
    window.electronAPI?.cookieSources?.().then(sources => setFirefoxInstalled(Boolean(sources?.firefox))).catch(() => {});
  }, []);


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
      setSignInSites(result.accounts);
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
    const folder = await window.electronAPI?.selectFolder?.();
    if (!folder) return;
    setOutputFolder(folder);
    window.electronAPI?.saveOutputFolder?.(folder);
  };

  // cookies: retry with a browser (or cookies.txt) chosen from the error box, before state updates land.
  const handleURLComplete = async (targetUrl: string, cookies?: { browser: string; filePath?: string }, session: string = browserCookies) => {
    if (!targetUrl || !window.electronAPI?.getVideoInfo) return;
    const browser = cookies ? cookies.browser : cookieBrowser;
    const filePath = cookies ? (cookies.filePath || '') : cookieFilePath;
    const withCookies = browser !== 'none' && (browser !== 'file' || Boolean(filePath));
    setIsChecking(true);
    setCheckError(null);
    setMetadata(null);
    setFileProbe(null);
    setRelentlessMode(false);

    try {
      const probe = await window.electronAPI.probeUrl?.(targetUrl);
      if (probe?.kind === 'file' || probe?.kind === 'torrent') {
        setExpectedChecksum('');
        setFileProbe(probe);
        setIsChecking(false);
        return;
      }
      let data: VideoMetadata = await window.electronAPI.getVideoInfo(targetUrl, {
        useCookies: withCookies, cookieBrowser: browser, cookieFilePath: filePath,
        ...(session ? { customCookies: session } : {}),
      });
      // A browser picked for an earlier link stays selected. If its cookies cannot be read,
      // most links (public videos) work without them: try that before showing an error.
      if (!data.success && withCookies && data.errorCode === 'COOKIES_UNREADABLE') {
        const plain: VideoMetadata = await window.electronAPI.getVideoInfo(targetUrl, { useCookies: false, cookieBrowser: 'none', cookieFilePath: '' });
        if (plain.success) {
          data = plain;
          setCookieBrowser('none');
        }
      }
      // A link that needs an account: first the session of a browser where the user is signed in,
      // through the extension (the user says yes in the browser, once or for good).
      if (!data.success && COOKIE_FIXABLE.includes(data.errorCode || '') && browser !== 'file' && window.electronAPI.browserSession) {
        const linked = await window.electronAPI.nativeStatus?.().catch(() => null);
        // (Safari: a sign-in the user shared from the extension's popup.)
        if (linked && (linked.browsers > 0 || (linked.shared || 0) > 0)) {
          setAskingBrowser(true);
          const session: { file?: string; error?: string } = await window.electronAPI.browserSession(targetUrl).catch(() => ({ error: 'FAILED' }));
          setAskingBrowser(false);
          if (session.file) {
            const withSession: VideoMetadata = await window.electronAPI.getVideoInfo(targetUrl, { useCookies: true, cookieBrowser: 'file', cookieFilePath: session.file });
            if (withSession.success) {
              data = withSession;
              // The download uses the same session.
              setCookieBrowser('file');
              setCookieFilePath(session.file);
            }
          }
        }
      }
      if (data.success) {
        setMetadata(data);
        const type = data.isLive ? 'live' : 'video';
        setInferredType(type);
        // A live that drops is picked up again on its own.
        if (type === 'live') setRelentlessMode(true);
        if (type === 'video' && (format === 'eco' || format === 'master' || format === 'optimized')) {
          setFormat('video_all');
        } else if (type === 'live' && (format === 'video_only' || format === 'video_all')) {
          setFormat('optimized');
        }
      } else {
        setCheckError({ code: data.errorCode || 'UNKNOWN', detail: data.error || '', usedCookies: Boolean(data.usedCookies), account: data.account || null });
      }
    } catch (error) {
      setCheckError({ code: 'UNKNOWN', detail: error instanceof Error ? error.message : '', usedCookies: withCookies, account: null });
    }
    setIsChecking(false);
  };

  const reset = () => {
    setUrl('');
    setBrowserCookies('');
    setMetadata(null);
    setFileProbe(null);
    setCheckError(null);
    setExpectedChecksum('');
    setOutputProfile(defaultProfile);
  };

  const handleUrlChange = (value: string) => {
    setUrl(value);
    // Another address: the session that came with the previous one does not follow.
    setBrowserCookies('');
    setMetadata(null);
    setFileProbe(null);
    setCheckError(null);
    setRelentlessMode(false);
  };

  const acceptLink = (link: string, session = '') => {
    onLinkReceived?.();
    setUrl(link);
    setBrowserCookies(session);
    handleURLComplete(link, undefined, session);
  };

  useEffect(() => {
    if (incomingUrl) acceptLink(incomingUrl.url, incomingUrl.cookies || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingUrl]);

  const handleDownload = () => {
    if (!url || !metadata) return;

    let finalUseCookies = useCookies;
    let finalCookieBrowser = cookieBrowser;
    let finalCookieFilePath = cookieFilePath;
    if (!useCookies && metadata.stealthCookiePath) {
      finalUseCookies = true;
      finalCookieBrowser = 'file';
      finalCookieFilePath = metadata.stealthCookiePath;
    }

    onStartDownload(url, {
      format: twitchMode ? 'video_all' : format,
      outputProfile: twitchMode ? 'twitch' : 'best',
      resolution,
      useCookies: finalUseCookies,
      cookieBrowser: finalCookieBrowser,
      cookieFilePath: finalCookieFilePath,
      ghostMode,
      relentlessMode,
      autoCut: false,
      outputFolder,
      isLive: inferredType === 'live',
      title: metadata.title || undefined,
      thumbnail: metadata.thumbnail || undefined,
      rawUrl: metadata.rawUrl,
      cookies: metadata.cookies,
      ...(browserCookies ? { customCookies: browserCookies, includeBrowserSession: true } : {}),
    });
    reset();
  };

  const handleDownloadFile = () => {
    if (!url || !fileProbe) return;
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
    reset();
  };

  // A local .torrent / .metalink file goes straight to aria2.
  const startTorrentFile = (file: string) => {
    onLinkReceived?.();
    onStartDownload(`file:///${file.replace(/\\/g, '/')}`, {
      format: 'master', useCookies: false, ghostMode: false, relentlessMode: false, autoCut: false,
      outputFolder, engine: 'aria2', torrentFile: file, title: file.split(/[\\/]/).pop() || file,
    });
  };

  const handleOpenTorrentFile = async () => {
    const file = await window.electronAPI?.selectTorrentFile?.();
    if (file) startTorrentFile(file);
  };

  /** One button for the whole flow: take the clipboard, check the link, then start. */
  const submit = async () => {
    if (isChecking) return;
    if (fileProbe) return handleDownloadFile();
    if (metadata) return handleDownload();
    if (url.trim()) return handleURLComplete(url.trim());
    const text = (await navigator.clipboard.readText().catch(() => '')).trim();
    if (LINK.test(text)) acceptLink(text);
    else inputRef.current?.focus();
  };

  // Paste anywhere in the window, or drop a link or a .torrent file on it. The
  // handlers are read through a ref so they always see the current options.
  const outside = useRef({ acceptLink, startTorrentFile });
  outside.current = { acceptLink, startTorrentFile };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isEditable(event.target)) return;
      const text = (event.clipboardData?.getData('text') || '').trim();
      if (!LINK.test(text)) return;
      event.preventDefault();
      outside.current.acceptLink(text);
    };
    const onDragOver = (event: DragEvent) => {
      // Without this, Chromium would leave the app to open the dropped file.
      event.preventDefault();
      setDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer?.files?.[0];
      if (file) {
        const filePath = window.electronAPI?.pathForFile?.(file) || '';
        if (TORRENT_FILE.test(filePath)) outside.current.startTorrentFile(filePath);
        return;
      }
      const dropped = event.dataTransfer?.getData('text/uri-list') || event.dataTransfer?.getData('text/plain') || '';
      const link = dropped.split(/\r?\n/).map(line => line.trim()).find(line => line && !line.startsWith('#')) || '';
      if (LINK.test(link)) outside.current.acceptLink(link);
    };
    document.addEventListener('paste', onPaste);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('dragleave', onDragLeave);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('dragleave', onDragLeave);
      document.removeEventListener('drop', onDrop);
    };
  }, []);

  const ready = Boolean(metadata || fileProbe);
  const signInSite = signInSiteFor(url, signInSites);
  const canSignIn = Boolean(checkError && signInSite && (!checkError.account || checkError.code === 'SESSION_EXPIRED'));
  const folderShown = outputFolder || defaultFolder;

  const folderField = (
    <div className="min-w-0">
      <span className={FIELD_LABEL}>{t('DESTINATION_FOLDER')}</span>
      <div className="flex items-center gap-2 h-8 pl-2.5 pr-1 rounded-lg bg-surface border border-line">
        <FolderOpen className="w-4 h-4 text-ink3 shrink-0" />
        <span className="flex-1 min-w-0 truncate text-xs text-ink" title={folderShown}>{folderShown}</span>
        <Button size="sm" variant="ghost" onClick={handleSelectOutputFolder}>{t('MODIFY')}</Button>
      </div>
    </div>
  );

  return (
    <div className="app-drag px-3.5 pt-3 pb-2.5 border-b border-line">
      <form className="flex gap-2" onSubmit={event => { event.preventDefault(); submit(); }}>
        <label className={cx('flex-1 min-w-0 flex items-center gap-2 h-[38px] px-3 rounded-lg bg-panel border transition-colors focus-within:border-accent', dragging ? 'border-accent bg-accent-soft' : 'border-line')}>
          {isChecking ? <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" /> : <Link className="w-4 h-4 text-ink3 shrink-0" />}
          <input
            ref={inputRef}
            type="text"
            value={url}
            onChange={event => handleUrlChange(event.target.value)}
            onPaste={event => {
              const text = event.clipboardData.getData('text').trim();
              if (!LINK.test(text)) return;
              event.preventDefault();
              acceptLink(text);
            }}
            placeholder={dragging ? t('ADD_DROP_HERE') : t('ADD_PLACEHOLDER')}
            aria-label={t('ADD_PLACEHOLDER')}
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent text-[13px] text-ink placeholder:text-ink3 focus:outline-none"
          />
          {url ? (
            <IconButton label={t('ADD_CLEAR')} onClick={reset} className="-mr-1.5"><X /></IconButton>
          ) : (
            <kbd className="shrink-0 px-1.5 py-px rounded border border-line text-[11px] text-ink3 font-sans">{shortcut('V')}</kbd>
          )}
        </label>
        <IconButton label={t('ADD_BATCH')} onClick={onOpenBatch} className="w-[38px] h-[38px] border border-line rounded-lg"><ListPlus /></IconButton>
        <IconButton label={t('OPEN_TORRENT_FILE')} onClick={handleOpenTorrentFile} className="w-[38px] h-[38px] border border-line rounded-lg"><Magnet /></IconButton>
        <Button type="submit" variant="primary" disabled={isChecking} className="h-[38px] px-4">
          <Download className="w-4 h-4" />
          {ready ? t('ADD_DOWNLOAD') : t('ADD_CHECK')}
        </Button>
      </form>

      {isChecking && <p role="status" className="mt-2 text-xs text-ink2">{askingBrowser ? t('ADD_ASKING_BROWSER') : t('ADD_CHECKING')}</p>}

      {checkError && (
        <div role="alert" className="mt-2.5 p-3 rounded-lg border border-err/30 bg-err/8 space-y-2.5">
          <div className="flex gap-2">
            <TriangleAlert className="w-4 h-4 text-err shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-semibold text-ink">{t(`PREVIEW_ERR_${checkError.code}`)}</p>
              <p className="text-xs text-ink2 mt-0.5">
                {checkError.account && checkError.code === 'SESSION_EXPIRED'
                  ? t('PREVIEW_HINT_ACCOUNT_EXPIRED').replace('{site}', signInSite?.label || checkError.account)
                  : checkError.account
                  ? t('PREVIEW_HINT_ACCOUNT_NO_ACCESS').replace('{site}', signInSite?.label || checkError.account)
                  : checkError.code === 'NEEDS_LOGIN' && checkError.usedCookies
                  ? t('PREVIEW_HINT_LOGIN_WITH_COOKIES')
                  : t(`PREVIEW_HINT_${checkError.code}`)}
              </p>
            </div>
          </div>
          {COOKIE_FIXABLE.includes(checkError.code) && canSignIn && signInSite && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button variant="primary" size="sm" onClick={() => signInAndRetry(signInSite.site)} disabled={isChecking || signingIn}>
                {signingIn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t('SIGN_IN_TO').replace('{site}', signInSite.label)}
              </Button>
              <span className="text-xs text-ink2 flex-1 min-w-[180px]">{signingIn ? t('SIGN_IN_WAITING') : t('SIGN_IN_RECOMMENDED')}</span>
            </div>
          )}
          {COOKIE_FIXABLE.includes(checkError.code) && (() => {
            const otherWays = (
              <div className="flex flex-wrap gap-1.5">
                {firefoxInstalled && (
                  <Button size="sm" variant={cookieBrowser === 'firefox' ? 'primary' : 'secondary'} onClick={() => retryWithCookies('firefox')} disabled={isChecking}>
                    Firefox
                  </Button>
                )}
                <Button size="sm" onClick={() => retryWithCookies('file')} disabled={isChecking}>{t('PREVIEW_COOKIES_FILE')}</Button>
              </div>
            );
            // With an in-app sign-in for this site, Firefox and cookies.txt are only a fallback.
            if (canSignIn && signInSite) {
              return (
                <details className="text-xs">
                  <summary className="font-semibold text-ink2 hover:text-ink">{t('OTHER_METHODS')}</summary>
                  <div className="mt-1.5">{otherWays}</div>
                </details>
              );
            }
            return (
              <div>
                <p className="text-xs font-semibold text-ink2 mb-1.5">{firefoxInstalled ? t('PREVIEW_RETRY_WITH_COOKIES') : t('PREVIEW_USE')}</p>
                {otherWays}
              </div>
            );
          })()}
          {checkError.detail && (
            <details className="text-xs text-ink2">
              <summary className="font-semibold">{t('PREVIEW_DETAILS')}</summary>
              <p className="mt-1 break-words font-mono selectable">{checkError.detail}</p>
            </details>
          )}
        </div>
      )}

      {/* Plain file or torrent: multi-connection download with aria2. */}
      {fileProbe && (
        <div className="mt-2.5 p-3 rounded-lg border border-line bg-panel space-y-3">
          <div className="flex gap-3 items-center">
            <div className="w-10 h-10 shrink-0 rounded-lg bg-accent-soft grid place-items-center text-accent">
              {fileProbe.kind === 'torrent' ? <Magnet className="w-5 h-5" /> : <FileDown className="w-5 h-5" />}
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-ink truncate" title={fileProbe.fileName || url}>{fileProbe.fileName || url}</h3>
              <div className="flex items-center flex-wrap gap-1.5 mt-1">
                <Tag>{fileProbe.kind === 'torrent' ? t('TORRENT_DOWNLOAD') : t('FILE_DOWNLOAD')}</Tag>
                {fileProbe.size ? <Tag>{formatBytes(fileProbe.size, language)}</Tag> : null}
                {fileProbe.kind === 'file' && <Tag tone="accent">{t('ADD_CONNECTIONS_16')}</Tag>}
                {fileProbe.resumable !== null && fileProbe.resumable !== undefined && (
                  <Tag tone={fileProbe.resumable ? 'ok' : 'warn'}>{fileProbe.resumable ? t('RESUMABLE') : t('NOT_RESUMABLE')}</Tag>
                )}
              </div>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {folderField}
            {fileProbe.kind === 'torrent' ? (
              <p className="text-xs text-ink2 self-end pb-1.5">{t('TORRENT_HINT')}</p>
            ) : (
              <label className="min-w-0">
                <span className={FIELD_LABEL}>{t('CHECKSUM_EXPECTED')}</span>
                <span className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-surface border border-line focus-within:border-accent">
                  <Fingerprint className="w-4 h-4 text-ink3 shrink-0" />
                  <input
                    value={expectedChecksum}
                    onChange={event => setExpectedChecksum(event.target.value)}
                    placeholder={t('CHECKSUM_PLACEHOLDER')}
                    spellCheck={false}
                    className="flex-1 min-w-0 bg-transparent text-xs font-mono text-ink placeholder:text-ink3 focus:outline-none"
                  />
                </span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* Video or live: what was found, and how to get it. */}
      {metadata && (
        <div className="mt-2.5 p-3 rounded-lg border border-line bg-panel space-y-3">
          <div className="flex gap-3">
            <div className="w-[136px] h-[76px] shrink-0 rounded-md overflow-hidden bg-raised relative grid place-items-center text-ink3">
              {remoteImage(metadata.thumbnail) ? <img src={remoteImage(metadata.thumbnail)} className="w-full h-full object-cover" alt="" /> : <PlayCircle className="w-7 h-7" />}
              {!metadata.isLive && metadata.duration && (
                <span className="absolute bottom-1 right-1 px-1 rounded bg-black/75 text-[11px] font-mono text-white">{metadata.duration}</span>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-ink truncate" title={metadata.title}>{metadata.title || t('UNKNOWN_VIDEO')}</h3>
              <div className="flex items-center flex-wrap gap-1.5 mt-1">
                {metadata.extractor && <Tag className="capitalize">{metadata.extractor}</Tag>}
                {inferredType !== 'live' && metadata.filesize ? <Tag>~{formatBytes(metadata.filesize, language)}</Tag> : null}
                {browserCookies && <span title={t('BROWSER_SESSION_HINT')}><Tag>{t('BROWSER_SESSION_TAG')}</Tag></span>}
              </div>
              <div className="mt-2">
                <Segmented
                  label={t('ADD_KIND')}
                  value={inferredType}
                  onChange={type => {
                    setInferredType(type);
                    setRelentlessMode(type === 'live' && metadata.extractor === 'facebook');
                    if (type === 'live' && (format === 'video_only' || format === 'video_all')) setFormat('optimized');
                    if (type === 'video' && (format === 'eco' || format === 'master' || format === 'optimized')) setFormat('video_all');
                  }}
                  options={[
                    { value: 'video', label: t('VIDEO') },
                    { value: 'live', label: <><span className={cx('w-1.5 h-1.5 rounded-full', inferredType === 'live' ? 'bg-live' : 'bg-ink3')} />{t('LIVE')}</> },
                  ]}
                />
              </div>
            </div>
          </div>

          {inferredType === 'live' && metadata.extractor === 'facebook' && (
            <p className="flex gap-2 text-xs text-ink2"><Info className="w-4 h-4 text-accent shrink-0" />{t('FACEBOOK_LIVE_TIP')}</p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {inferredType === 'video' && (
              <fieldset className="min-w-0 sm:col-span-2">
                <legend className={FIELD_LABEL}>{t('OUTPUT_FORMAT')}</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(['best', 'twitch'] as const).map(profile => (
                    <label key={profile} className={cx('flex items-start gap-2.5 p-2.5 rounded-lg border bg-surface transition-colors', outputProfile === profile ? 'border-accent' : 'border-line hover:bg-raised')}>
                      <input type="radio" name="output-profile" value={profile} checked={outputProfile === profile && !(profile === 'twitch' && isFree)} onChange={() => (profile === 'twitch' && isFree ? onOpenLicense?.() : setOutputProfile(profile))} className="mt-0.5 accent-accent" />
                      <span className="min-w-0">
                        <span className="block font-semibold text-ink">{t(`PROFILE_${profile}`)}</span>
                        <span className="block text-xs text-ink2">{t(`PROFILE_${profile}_DESC`)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {twitchMode ? (
              <p className="text-xs text-ink2 sm:col-span-2">{t('TWITCH_RULES')}</p>
            ) : (
              <div className="min-w-0">
                <span className={FIELD_LABEL}>{t('ADD_QUALITY')}</span>
                <div className="flex flex-wrap gap-2">
                  <Segmented
                    label={t('ADD_QUALITY')}
                    value={format}
                    onChange={setFormat}
                    options={(inferredType === 'live' ? [
                      { value: 'eco', label: t('ECO_480'), pro: false },
                      { value: 'optimized', label: t('OPT_1080'), pro: false },
                      { value: 'master', label: t('MASTER'), pro: true },
                      { value: 'audio', label: t('AUDIO_ONLY'), pro: false },
                    ] as const : [
                      { value: 'video_all', label: t('VIDEO_ALL'), pro: false },
                      { value: 'video_only', label: t('VIDEO_ONLY'), pro: false },
                      { value: 'audio', label: t('AUDIO_ONLY'), pro: false },
                    ] as const).map(option => ({ value: option.value, label: option.label, disabled: option.pro && isFree, title: option.pro && isFree ? t('ADD_PAID_ONLY') : undefined }))}
                  />
                  {inferredType === 'video' && format !== 'audio' && (
                    <Segmented
                      label={t('ADD_RESOLUTION')}
                      value={resolution}
                      onChange={setResolution}
                      options={(['max', '1080', '720', '480', '360'] as const).map(value => ({
                        value,
                        label: value === 'max' ? t('RES_MAX') : `${value}p`,
                        disabled: value === 'max' && isFree,
                        title: value === 'max' && isFree ? t('ADD_PAID_ONLY') : undefined,
                      }))}
                    />
                  )}
                </div>
              </div>
            )}

            {folderField}
          </div>

          <details className="text-xs">
            <summary className="font-semibold text-ink2 hover:text-ink">{t('ADD_MORE_OPTIONS')}</summary>
            <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
              <div className="py-2">
                <label className={FIELD_LABEL} htmlFor="add-cookies">{t('COOKIES_OPTIONAL')}</label>
                <div className="flex gap-2">
                  <select id="add-cookies" value={cookieBrowser} onChange={event => setCookieBrowser(event.target.value)} className="flex-1 h-8 px-2 rounded-lg bg-surface border border-line text-xs text-ink">
                    <option value="none">{t('COOKIES_NONE')}</option>
                    {(firefoxInstalled || cookieBrowser === 'firefox') && <option value="firefox">Firefox</option>}
                    {['chrome', 'edge', 'brave'].includes(cookieBrowser) && <option value={cookieBrowser}>{cookieBrowser}</option>}
                    <option value="file">cookies.txt</option>
                  </select>
                  {cookieBrowser === 'file' && (
                    <Button size="md" onClick={handleSelectCookieFile}>{cookieFilePath ? t('COOKIES_FILE_CHANGE') : t('COOKIES_FILE_CHOOSE')}</Button>
                  )}
                </div>
              </div>
              <div>
                <Switch checked={ghostMode} onChange={setGhostMode} label={t('GHOST_MODE')} hint={t('GHOST_MODE_HINT')} />
                {inferredType === 'live' && <Switch checked={relentlessMode} onChange={setRelentlessMode} label={t('RELENTLESS_MODE')} hint={t('RELENTLESS_MODE_HINT')} />}
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
