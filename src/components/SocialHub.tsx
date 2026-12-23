import { useState, useEffect, useRef, useCallback } from 'react';
import { Plus, Trash2, Radio, FileKey, Loader2, RefreshCw, Search, Video, UserCheck, Square, X } from 'lucide-react';
import { AccountStatus, DownloadOptions } from '../types';
import { Translator } from '../App';
import { Button, Dialog, IconButton, Segmented, Tag, cx } from './ui';
import { remoteImage } from '../taskDisplay';
import { AutoRecordLimit, autoRecordCount, autoRecordRoom, importedChannels, recordsItself, turnOn } from '../autoRecord';

/** What the rest of the window needs to know about a watched channel. */
export interface ChannelSummary {
  id: string;
  name: string;
  url: string;
  live: boolean;
}

interface WatchedChannel {
  id: string;
  url: string;
  platform: 'twitch' | 'youtube' | 'kick' | 'other';
  label: string;
  avatarUrl?: string; // Profile image URL
  status: 'waiting' | 'checking' | 'live' | 'error';
  enabled: boolean; // TRUE = Sitter active (auto-record on live), FALSE = Disabled (manual view only)
  lastChecked?: string;
  recordingTaskId?: string;
  recordingFinished?: boolean;
}

interface SocialHubProps {
  onStartDownload: (url: string, options: DownloadOptions) => string;
  t: Translator;
  /** Called whenever the list or a live status changes. */
  onChannels?: (channels: ChannelSummary[]) => void;
  /** Channels the plan records automatically (electron/plan.js). */
  maxAutoRecord: number;
  isFree: boolean;
  /** Addresses of the previous list (Watchlist.tsx): they count in the plan's number too. */
  previousList?: string[];
  onOpenLicense?: () => void;
}

function generateId() {
  return Math.random().toString(36).substring(2, 9);
}

function detectPlatform(url: string): WatchedChannel['platform'] {
  const u = url.toLowerCase();
  if (u.includes('twitch.tv')) return 'twitch';
  if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
  if (u.includes('kick.com')) return 'kick';
  return 'other';
}

function labelFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || u.hostname;
  } catch {
    return url.length > 40 ? url.slice(0, 40) + '…' : url;
  }
}

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** The saved list, read once when the screen is created. Recordings do not survive a restart. */
function loadChannels(): WatchedChannel[] {
  try {
    const parsed: WatchedChannel[] = JSON.parse(stored('social_channels') || '[]');
    return parsed.map(channel => ({
      ...channel,
      enabled: channel.enabled === true,
      status: (channel.status === 'live' || channel.status === 'checking') ? 'waiting' : channel.status,
      recordingTaskId: undefined,
      recordingFinished: false,
    }));
  } catch {
    return [];
  }
}

export default function SocialHub({ onStartDownload, t, onChannels, maxAutoRecord, isFree, previousList, onOpenLicense }: SocialHubProps) {
  const planRef = useRef({ max: maxAutoRecord, free: isFree });
  planRef.current = { max: maxAutoRecord, free: isFree };
  const limit: AutoRecordLimit = { max: maxAutoRecord, previousList };
  /** Why a channel was not turned on, shown until the next action on the list. */
  const [limitNotice, setLimitNotice] = useState('');
  const [channels, setChannels] = useState<WatchedChannel[]>(loadChannels);
  const [inputUrl, setInputUrl] = useState('');
  const [cookiePath, setCookiePath] = useState(() => stored('social_cookie') || '');
  const [activeTab, setActiveTab] = useState<'all' | 'twitch' | 'youtube' | 'kick'>('all');
  const [sitterFilter, setSitterFilter] = useState<'all' | 'active' | 'live'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCookieModal, setShowCookieModal] = useState(false);
  // The Twitch account signed in to the app, when there is one: no cookies.txt needed then.
  const [twitchAccount, setTwitchAccount] = useState<AccountStatus | null>(null);
  const [useCookieFile, setUseCookieFile] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const readTwitchAccount = (accounts: AccountStatus[]) => {
    const twitch = accounts.find(entry => entry.site === 'twitch');
    setTwitchAccount(twitch?.signedIn ? twitch : null);
  };
  useEffect(() => {
    if (!showCookieModal || !window.electronAPI?.getAccounts) return;
    window.electronAPI.getAccounts().then(readTwitchAccount).catch(() => {});
  }, [showCookieModal]);
  const signInToTwitch = async () => {
    if (!window.electronAPI?.signInAccount) return;
    setSigningIn(true);
    try {
      const result = await window.electronAPI.signInAccount('twitch');
      readTwitchAccount(result.accounts);
      if (result.accounts.find(entry => entry.site === 'twitch')?.signedIn) setUseCookieFile(false);
    } finally {
      setSigningIn(false);
    }
  };
  const importWithAccount = Boolean(twitchAccount) && !useCookieFile;
  
  const [pollingInterval, setPollingInterval] = useState(() => Number.parseInt(stored('social_interval') || '', 10) || 60);
  const [importLoading, setImportLoading] = useState(false);
  const [importResult, setImportResult] = useState<{ success: boolean; message: string } | null>(null);

  const onStartDownloadRef = useRef(onStartDownload);
  useEffect(() => { onStartDownloadRef.current = onStartDownload; }, [onStartDownload]);

  const channelsRef = useRef<WatchedChannel[]>(channels);
  useEffect(() => { channelsRef.current = channels; }, [channels]);
  useEffect(() => {
    onChannels?.(channels.map(channel => ({ id: channel.id, name: channel.label, url: channel.url, live: channel.status === 'live' || Boolean(channel.recordingTaskId) })));
  }, [channels, onChannels]);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const checkingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    try { 
      localStorage.setItem('social_channels', JSON.stringify(channels));
      localStorage.setItem('social_interval', pollingInterval.toString());
    } catch {}
  }, [channels, pollingInterval]);

  const handleSelectCookie = async () => {
    if (window.electronAPI?.selectCookieFile) {
      const path = await window.electronAPI.selectCookieFile();
      if (path) {
        setCookiePath(path);
        localStorage.setItem('social_cookie', path);
      }
    }
  };

  const handleImportTwitch = async () => {
    if (!importWithAccount && !cookiePath) {
      setImportResult({ success: false, message: t('IMPORT_TWITCH_NO_COOKIE') });
      setTimeout(() => setImportResult(null), 5000);
      return;
    }
    
    setImportLoading(true);
    setImportResult(null);

    try {
      const api = window.electronAPI as any;
      const result = await api.fetchTwitchFollows(importWithAccount ? '' : cookiePath);
      
      if (!result.success) {
        const errorCodeMap: Record<string, string> = {
          'FILE_NOT_FOUND': t('IMPORT_TWITCH_NO_COOKIE'),
          'NO_TOKEN': t('IMPORT_TWITCH_TOKEN_ERROR'),
          'TOKEN_EXPIRED': importWithAccount ? t('CH_IMPORT_ACCOUNT_EXPIRED') : t('IMPORT_TWITCH_EXPIRED'),
        };
        const msg = (result.errorCode && errorCodeMap[result.errorCode]) || result.error || 'Unknown error';
        setImportResult({ success: false, message: msg });
        setTimeout(() => setImportResult(null), 6000);
        return;
      }

      // Filter out channels already in the list
      // Imported channels start with automatic recording off: the user picks which ones to record.
      const newChannels: WatchedChannel[] = importedChannels(channels, result.channels.map((ch: any) => ({
        id: generateId(),
        url: ch.url,
        platform: 'twitch' as const,
        label: ch.displayName || ch.login,
        avatarUrl: ch.profileImage || undefined,
        status: 'waiting' as const,
      })));

      // Twitch lets apps read 200 follows at most: say so instead of a silent cut.
      const limited = result.total > result.channels.length
        ? ` ${t('IMPORT_TWITCH_LIMITED').replace('{n}', String(result.channels.length)).replace('{total}', String(result.total))}`
        : '';
      if (newChannels.length === 0) {
        setImportResult({ success: true, message: t('IMPORT_TWITCH_ALL_EXIST').replace('{total}', String(result.channels.length)) + limited });
      } else {
        setChannels(prev => [...prev, ...newChannels]);
        setImportResult({ success: true, message: t('IMPORT_TWITCH_SUCCESS').replace('{count}', String(newChannels.length)).replace('{total}', String(result.total)) + limited });
        // Check newly added channels to detect who is live without auto-downloading disabled channels
        setTimeout(() => {
          newChannels.forEach(ch => checkChannel(ch));
        }, 500);
      }
      setTimeout(() => setImportResult(null), limited ? 12000 : 6000);
    } catch (err: any) {
      setImportResult({ success: false, message: t('IMPORT_TWITCH_ERROR').replace('{error}', err.message || 'Unknown') });
      setTimeout(() => setImportResult(null), 6000);
    } finally {
      setImportLoading(false);
    }
  };

  useEffect(() => {
    if (!window.electronAPI) return;

    const offComplete = window.electronAPI.onDownloadComplete(({ id }: { id: string }) => {
      setChannels(prev => {
        // Release the channel's check lock before clearing its recordingTaskId,
        // otherwise the lookup below can no longer find the channel.
        const ch = prev.find(c => c.recordingTaskId === id);
        if (ch) checkingRef.current.delete(ch.id);
        return prev.map(c => c.recordingTaskId === id ? {
          ...c,
          status: c.status === 'live' ? 'live' : 'waiting',
          recordingTaskId: undefined,
          recordingFinished: true,
          lastChecked: new Date().toLocaleTimeString()
        } : c);
      });
    });

    const offError = window.electronAPI.onDownloadError(({ id }: { id: string }) => {
      setChannels(prev => {
        const ch = prev.find(c => c.recordingTaskId === id);
        if (ch) checkingRef.current.delete(ch.id);
        return prev.map(c => c.recordingTaskId === id ? { 
          ...c, 
          status: c.status === 'live' ? 'live' : 'waiting', 
          recordingTaskId: undefined, 
          lastChecked: new Date().toLocaleTimeString()
        } : c);
      });
    });

    return () => {
      offComplete?.();
      offError?.();
    };
  }, []);

  const checkChannel = useCallback(async (ch: WatchedChannel) => {
    if (checkingRef.current.has(ch.id) || (ch.status === 'live' && ch.recordingTaskId)) return;

    // Get current fresh channel state from channelsRef
    const freshCh = channelsRef.current.find(c => c.id === ch.id) || ch;
    const isSitterEnabled = freshCh.enabled === true;

    checkingRef.current.add(ch.id);
    setChannels(prev => prev.map(c => c.id === ch.id ? { ...c, status: 'checking', recordingFinished: false } : c));

    try {
      const isLive = (window as any).electronAPI?.checkLive ? await (window as any).electronAPI.checkLive(ch.url) : false;
      const now = new Date().toLocaleTimeString();

      if (isLive) {
        let taskId: string | undefined = freshCh.recordingTaskId;

        // ONLY auto-start recording if channel Sitter ON is strictly enabled by user!
        if (isSitterEnabled && recordsItself(channelsRef.current, ch.id, planRef.current) && !taskId) {
          taskId = onStartDownloadRef.current(ch.url, {
            format: 'optimized',
            resolution: '1080',
            useCookies: !!cookiePath,
            cookieBrowser: cookiePath ? 'file' : 'none',
            cookieFilePath: cookiePath,
            ghostMode: false,
            relentlessMode: false, 
            autoCut: false,
            outputFolder: '',
            isLive: true,
            // Shown in the list and in the notification instead of the bare link.
            title: ch.label,
          });
        }

        setChannels(prev => prev.map(c => c.id === ch.id ? { ...c, status: 'live', lastChecked: now, recordingTaskId: taskId } : c));
      } else {
        setChannels(prev => prev.map(c => c.id === ch.id ? { ...c, status: 'waiting', lastChecked: now, recordingTaskId: undefined } : c));
        checkingRef.current.delete(ch.id);
      }
    } catch {
      const now = new Date().toLocaleTimeString();
      setChannels(prev => prev.map(c => c.id === ch.id ? { ...c, status: 'error', lastChecked: now } : c));
      checkingRef.current.delete(ch.id);
    }
  }, [cookiePath]);

  // Passive Polling
  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (channels.length === 0) return;

    timerRef.current = setInterval(() => {
      channelsRef.current.forEach(ch => {
        if ((ch.status === 'waiting' || ch.status === 'error') && !checkingRef.current.has(ch.id)) {
          checkChannel(ch);
        }
      });
    }, pollingInterval * 1000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [channels.length, pollingInterval, checkChannel]);

  // Initial check when component mounts
  useEffect(() => {
     channelsRef.current.forEach(ch => {
        if (ch.status === 'waiting' && !checkingRef.current.has(ch.id)) {
           checkChannel(ch);
        }
     });
  }, [checkChannel]);

  const addChannel = () => {
    let url = inputUrl.trim();
    if (!url) return;
    
    // Auto-convert simple names like "traytonlol" or "otplol" to full Twitch URL
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      if (!url.includes('.')) {
        url = `https://www.twitch.tv/${url}`;
      } else {
        url = `https://${url}`;
      }
    }

    const newCh: WatchedChannel = {
      id: generateId(),
      url,
      platform: detectPlatform(url),
      label: labelFromUrl(url),
      status: 'waiting',
      // Always added; recorded automatically only while the plan has room.
      enabled: autoRecordRoom(channels, limit) > 0,
    };
    setChannels(prev => [...prev, newCh]);
    setLimitNotice(newCh.enabled ? '' : t(isFree ? 'CH_ADDED_OFF_FREE' : 'CH_ADDED_OFF').replace('{name}', newCh.label).replace('{max}', String(maxAutoRecord)));
    setInputUrl('');
    setTimeout(() => checkChannel(newCh), 300);
  };

  const removeChannel = (id: string) => {
    checkingRef.current.delete(id);
    setLimitNotice('');
    setChannels(prev => prev.filter(c => c.id !== id));
  };

  const toggleChannelEnabled = (id: string) => {
    const target = channels.find(c => c.id === id);
    if (target && !target.enabled && turnOn(channels, [id], limit).refused.length > 0) {
      if (isFree) onOpenLicense?.();
      else setLimitNotice(t('CH_LIMIT_REACHED').replace('{max}', String(maxAutoRecord)));
      return;
    }
    setLimitNotice('');
    setChannels(prev => prev.map(c => {
      if (c.id !== id) return c;
      const nextEnabled = !c.enabled;
      if (nextEnabled && c.status === 'live' && !c.recordingTaskId) {
        setTimeout(() => checkChannel({ ...c, enabled: true }), 100);
      }
      return { ...c, enabled: nextEnabled };
    }));
  };

  const startManualRecording = (ch: WatchedChannel) => {
    if (ch.recordingTaskId) return;
    const taskId = onStartDownloadRef.current(ch.url, {
      format: 'optimized',
      resolution: '1080',
      useCookies: !!cookiePath,
      cookieBrowser: cookiePath ? 'file' : 'none',
      cookieFilePath: cookiePath,
      ghostMode: false,
      relentlessMode: false, 
      autoCut: false,
      outputFolder: '',
      isLive: true,
      title: ch.label,
    });
    setChannels(prev => prev.map(c => c.id === ch.id ? { ...c, status: 'live', recordingTaskId: taskId } : c));
  };

  const manualStopRecording = (ch: WatchedChannel) => {
    if (ch.recordingTaskId && window.electronAPI?.stopLive) {
      window.electronAPI.stopLive(ch.recordingTaskId);
    }
    checkingRef.current.delete(ch.id);
    setChannels(prev => prev.map(c => c.id === ch.id ? { 
      ...c, 
      status: c.status === 'live' ? 'live' : 'waiting', 
      recordingTaskId: undefined 
    } : c));
  };

  const manualCheck = useCallback((ch: WatchedChannel) => {
    checkingRef.current.delete(ch.id);
    checkChannel({ ...ch, status: 'waiting' });
  }, [checkChannel]);

  function isChannelFiltered(c: WatchedChannel): boolean {
    if (activeTab !== 'all' && c.platform !== activeTab) return false;
    if (sitterFilter === 'active' && !c.enabled) return false;
    if (sitterFilter === 'live' && c.status !== 'live') return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      return c.label.toLowerCase().includes(q) || c.url.toLowerCase().includes(q);
    }
    return true;
  }

  // Bulk Actions
  const enableAllFiltered = () => {
    // In the order of the screen: the first ones shown are the ones turned on.
    const ids = sortedFilteredChannels.map(c => c.id);
    const { turnedOn, refused } = turnOn(channels, ids, limit);
    // The free version has one place: rather than choosing the channel itself, the app says so.
    if (isFree && refused.length > 0) {
      onOpenLicense?.();
      return;
    }
    setChannels(prev => turnOn(prev, ids, limit).channels);
    setLimitNotice(refused.length === 0 ? '' : t('CH_LIMIT_PARTIAL').replace('{on}', String(turnedOn.length)).replace('{off}', String(refused.length)).replace('{max}', String(maxAutoRecord)));
  };

  const disableAllFiltered = () => {
    setLimitNotice('');
    setChannels(prev => prev.map(c => isChannelFiltered(c) ? { ...c, enabled: false } : c));
  };

  const checkAllFiltered = () => {
    channels.filter(isChannelFiltered).forEach(ch => {
      checkingRef.current.delete(ch.id);
      checkChannel({ ...ch, status: 'waiting' });
    });
  };

  const clearAllChannels = () => {
    if (window.confirm(t('CONFIRM_CLEAR_CHANNELS'))) {
      checkingRef.current.clear();
      setLimitNotice('');
      setChannels([]);
    }
  };

  const filteredChannels = channels.filter(isChannelFiltered);

  // SORT CHANNELS: LIVE & Recording FIRST, then Sitter ON, then Alphabetical!
  const sortedFilteredChannels = [...filteredChannels].sort((a, b) => {
    if (a.recordingTaskId && !b.recordingTaskId) return -1;
    if (!a.recordingTaskId && b.recordingTaskId) return 1;
    if (a.status === 'live' && b.status !== 'live') return -1;
    if (a.status !== 'live' && b.status === 'live') return 1;
    if (a.enabled && !b.enabled) return -1;
    if (!a.enabled && b.enabled) return 1;
    return a.label.localeCompare(b.label);
  });

  // Statistics
  const totalCount = channels.length;
  const activeSitterCount = channels.filter(c => c.enabled).length;
  const liveNowCount = channels.filter(c => c.status === 'live').length;
  const usedCount = autoRecordCount(channels, limit);
  const onlyRecorded = isFree && activeSitterCount > maxAutoRecord ? channels.find(c => c.enabled) : undefined;
  const limitLine = onlyRecorded
    ? t('CH_LIMIT_FREE_OVER').replace('{name}', onlyRecorded.label)
    : !isFree && usedCount > maxAutoRecord ? t('CH_LIMIT_OVER') : '';

  const PLATFORM_NAMES: Record<WatchedChannel['platform'], string> = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', other: t('CH_OTHER_SITE') };

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-ink">{t('NAV_WATCH_GROUP')}</h1>
          <p className="text-xs text-ink2 mt-0.5">{t('CH_INTRO')}</p>
        </div>
        <label className="flex items-center gap-2 text-xs text-ink2">
          {t('CH_INTERVAL')}
          <select value={pollingInterval} onChange={event => setPollingInterval(Number(event.target.value))} className="h-8 px-2 rounded-lg bg-surface border border-line text-xs text-ink">
            <option value={30}>30 s</option>
            <option value={60}>1 min</option>
            <option value={300}>5 min</option>
            <option value={600}>10 min</option>
          </select>
        </label>
      </div>

      <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); addChannel(); }}>
        <input
          value={inputUrl}
          onChange={event => setInputUrl(event.target.value)}
          placeholder={t('CH_ADD_PLACEHOLDER')}
          aria-label={t('DVR_URL')}
          spellCheck={false}
          className="flex-1 min-w-[260px] h-9 px-3 rounded-lg bg-panel border border-line text-[13px] text-ink placeholder:text-ink3 focus:outline-none focus:border-accent"
        />
        <Button type="submit" variant="primary" className="h-9" disabled={!inputUrl.trim()}><Plus className="w-3.5 h-3.5" />{t('DVR_ADD')}</Button>
        <Button className="h-9" onClick={() => setShowCookieModal(true)}><UserCheck className="w-3.5 h-3.5" />{t('IMPORT_TWITCH_BTN')}</Button>
      </form>

      {channels.length === 0 ? (
        <div className="rounded-xl border border-line bg-panel px-6 py-10 text-center">
          <Radio className="w-8 h-8 text-ink3 mx-auto" />
          <h2 className="mt-3 text-sm font-semibold text-ink">{t('SITTER_EMPTY')}</h2>
          <p className="mt-1 text-xs text-ink2 max-w-md mx-auto">{t('CH_EMPTY_BODY')}</p>
        </div>
      ) : (
        <section className="rounded-xl border border-line bg-panel">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-line">
            <Segmented
              label={t('CH_FILTER')}
              value={sitterFilter}
              onChange={setSitterFilter}
              options={[
                { value: 'all', label: `${t('KIND_ALL')} ${totalCount}` },
                { value: 'active', label: `${t('CH_FILTER_WATCHED')} ${activeSitterCount}` },
                { value: 'live', label: `${t('CH_FILTER_LIVE')} ${liveNowCount}` },
              ]}
            />
            <select value={activeTab} onChange={event => setActiveTab(event.target.value as typeof activeTab)} aria-label={t('CH_SITE')} className="h-8 px-2 rounded-lg bg-surface border border-line text-xs text-ink">
              <option value="all">{t('CH_ALL_SITES')}</option>
              <option value="twitch">Twitch</option>
              <option value="youtube">YouTube</option>
              <option value="kick">Kick</option>
            </select>
            <label className="flex items-center gap-1.5 h-8 w-44 px-2 rounded-lg border border-line bg-surface focus-within:border-accent">
              <Search className="w-3.5 h-3.5 text-ink3 shrink-0" />
              <input type="search" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder={t('LIST_SEARCH')} aria-label={t('LIST_SEARCH')} className="flex-1 min-w-0 bg-transparent text-xs text-ink placeholder:text-ink3 focus:outline-none" />
            </label>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" onClick={enableAllFiltered}>{t('CH_WATCH_ALL')}</Button>
            <Button size="sm" variant="ghost" onClick={disableAllFiltered}>{t('CH_WATCH_NONE')}</Button>
            <IconButton label={t('CH_CHECK_ALL')} onClick={checkAllFiltered}><RefreshCw /></IconButton>
            <IconButton label={t('CH_CLEAR_ALL')} onClick={clearAllChannels}><Trash2 /></IconButton>
          </div>

          <div className="px-3 py-2 border-b border-line text-xs text-ink2">
            <p>{t('CH_LIMIT_COUNT').replace('{count}', String(usedCount)).replace('{max}', String(maxAutoRecord))}{usedCount > activeSitterCount && ` · ${t('CH_LIMIT_PREVIOUS').replace('{count}', String(usedCount - activeSitterCount))}`}{limitLine && ` · ${limitLine}`}</p>
            <p role="status" className={cx('font-semibold text-ink', limitNotice && 'mt-1')}>{limitNotice}</p>
          </div>

          {sortedFilteredChannels.length === 0 ? (
            <p className="px-4 py-8 text-center text-ink2">{t('NO_CHANNEL_MATCH')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {sortedFilteredChannels.map(channel => {
                const recording = Boolean(channel.recordingTaskId);
                const live = channel.status === 'live';
                return (
                  <li key={channel.id} className="flex items-center gap-3 px-3 py-2">
                    <span className="relative w-8 h-8 rounded-full bg-raised grid place-items-center text-xs font-semibold text-ink2 shrink-0 overflow-hidden">
                      {remoteImage(channel.avatarUrl) ? <img src={remoteImage(channel.avatarUrl)} alt="" className="w-full h-full object-cover" /> : channel.label.charAt(0).toUpperCase()}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="font-semibold text-ink truncate" title={channel.url}>{channel.label}</span>
                        {recording
                          ? <Tag tone="live"><span className="w-1.5 h-1.5 rounded-full bg-live" />{t('CH_RECORDING')}</Tag>
                          : live ? <Tag tone="live">{t('CH_FILTER_LIVE')}</Tag>
                          : channel.status === 'checking' ? <Tag><Loader2 className="w-3 h-3 animate-spin" />{t('SITTER_STATUS_CHECKING')}</Tag>
                          : channel.status === 'error' ? <Tag tone="err">{t('CH_CHECK_FAILED')}</Tag>
                          : null}
                      </span>
                      <span className="block text-xs text-ink2 truncate">
                        {PLATFORM_NAMES[channel.platform]}
                        {channel.lastChecked ? ` · ${t('CH_LAST_CHECK')} ${channel.lastChecked}` : ''}
                      </span>
                    </span>

                    {recording
                      ? <Button size="sm" onClick={() => manualStopRecording(channel)}><Square className="w-3.5 h-3.5" />{t('CH_STOP')}</Button>
                      : live && <Button size="sm" onClick={() => startManualRecording(channel)}><Video className="w-3.5 h-3.5" />{t('CH_RECORD')}</Button>}
                    <label className="flex items-center gap-2 text-xs text-ink2 cursor-pointer" title={t('CH_AUTO_HINT')}>
                      {t('CH_AUTO')}
                      <input type="checkbox" role="switch" checked={channel.enabled} onChange={() => toggleChannelEnabled(channel.id)} className="w-4 h-4 accent-accent cursor-pointer" />
                    </label>
                    <IconButton label={t('CH_CHECK_NOW')} onClick={() => manualCheck(channel)}><RefreshCw /></IconButton>
                    <IconButton label={t('DVR_REMOVE')} onClick={() => removeChannel(channel.id)}><Trash2 /></IconButton>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {showCookieModal && (
        <Dialog title={t('IMPORT_TWITCH_BTN')} onClose={() => setShowCookieModal(false)}>
          <div className="p-4 space-y-3">
            <div className="flex items-start gap-2">
              <h2 className="flex-1 text-base font-semibold text-ink">{t('IMPORT_TWITCH_BTN')}</h2>
              <IconButton label={t('DETAIL_CLOSE')} onClick={() => setShowCookieModal(false)} className="-mt-1 -mr-1"><X /></IconButton>
            </div>
            {importWithAccount ? (
              <>
                <p className="text-xs text-ink2">{t('CH_IMPORT_ACCOUNT_INTRO')}</p>
                <div className="flex items-center gap-2">
                  <Tag tone="ok">{twitchAccount?.account ? t('ACCOUNT_SIGNED_IN_AS').replace('{account}', twitchAccount.account) : t('ACCOUNT_SIGNED_IN')}</Tag>
                  <button type="button" className="ml-auto text-xs text-ink2 underline hover:text-ink" onClick={() => setUseCookieFile(true)}>{t('CH_IMPORT_USE_FILE')}</button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-ink2">{twitchAccount ? t('CH_IMPORT_INTRO') : t('CH_IMPORT_SIGNIN_INTRO')}</p>
                {twitchAccount ? (
                  <button type="button" className="text-xs text-ink2 underline hover:text-ink" onClick={() => setUseCookieFile(false)}>{t('CH_IMPORT_USE_ACCOUNT')}</button>
                ) : (
                  <Button onClick={signInToTwitch} disabled={signingIn}>
                    {signingIn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}{t('CH_IMPORT_SIGN_IN')}
                  </Button>
                )}
                <details className="text-xs" open={useCookieFile}>
                  <summary className="font-semibold text-ink2 hover:text-ink">{t('OTHER_METHODS')}</summary>
                  <div className="mt-2 space-y-2">
                    <p className="text-ink2">{t('CH_IMPORT_FILE_OR')}</p>
                    <ol className="list-decimal pl-5 space-y-1 text-ink2">
                      <li>{t('COOKIE_STEP1_DESC')}</li>
                      <li>{t('COOKIE_STEP2_DESC')}</li>
                      <li>{t('CH_IMPORT_STEP3')}</li>
                    </ol>
                    <div className="flex items-center gap-2">
                      <Button onClick={handleSelectCookie}><FileKey className="w-3.5 h-3.5" />{t('CH_CHOOSE_COOKIES')}</Button>
                      <span className="flex-1 min-w-0 truncate text-ink2" title={cookiePath}>{cookiePath ? cookiePath.split(/[\\/]/).pop() : t('NO_FILE_SELECTED')}</span>
                    </div>
                  </div>
                </details>
              </>
            )}
            {importResult && <p role="status" className={cx('text-xs font-semibold', importResult.success ? 'text-ok' : 'text-err')}>{importResult.message}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <Button onClick={() => setShowCookieModal(false)}>{t('DETAIL_CLOSE_SHORT')}</Button>
              <Button variant="primary" onClick={handleImportTwitch} disabled={(!importWithAccount && !cookiePath) || importLoading}>
                {importLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {importLoading ? t('IMPORT_TWITCH_LOADING') : t('CH_IMPORT_GO')}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
