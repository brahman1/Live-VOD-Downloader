import { useEffect, useState } from 'react';
import { Archive, Eraser, ExternalLink, File, FileText, Film, FolderOpen, Image, Magnet, Music, Package, Pause, Play, Radio, RotateCcw, Search, Square, Trash2, X, Clock } from 'lucide-react';
import { AppSettings, DownloadCategory, DownloadTask } from '../types';
import { Translator, Language } from '../App';
import { shortcut } from '../platform';
import { CategoryChoice, taskCategory } from '../categories';
import { TaskKind, hostOf, remoteImage, humanError, prettyUnits, sortTasks, statusGroup, StatusGroup, taskKind, taskTitle, whenLabel } from '../taskDisplay';
import { isTwitchTask, twitchErrorText } from './TwitchReport';
import { Button, IconButton, Logo, Tag, TagTone, cx } from './ui';

export type StatusFilter = 'all' | StatusGroup;

const CATEGORY_ICONS: Record<DownloadCategory, typeof Film> = {
  video: Film, music: Music, documents: FileText, compressed: Archive, programs: Package, images: Image, other: File,
};

/** Lives restart from "now" when resumed, so they are stopped and kept instead of paused. */
export const isPausable = (task: DownloadTask) => !task.options.isLive;

/** What is being fetched, in a few words: quality for a video, engine for the rest. */
export function qualityLabel(task: DownloadTask, t: Translator): string {
  const { options } = task;
  const kind = taskKind(task);
  if (kind === 'torrent') return t('TORRENT_DOWNLOAD');
  if (kind === 'file') return task.connections ? `${task.connections} ${t('CONNECTIONS')}` : t('FILE_DOWNLOAD');
  if (isTwitchTask(task)) return t('TWITCH_MODE');
  switch (options.format) {
    case 'audio': return t('AUDIO_ONLY');
    case 'eco': return '480p';
    case 'master': return t('MASTER');
    case 'video_all': return `${options.resolution || '1080'}p`;
    case 'video_only': return `${options.resolution || '1080'}p · ${t('VIDEO_ONLY')}`;
    default: return '1080p';
  }
}

/** The one-word state shown in front of a row, when it needs one. */
export function statusTag(task: DownloadTask, t: Translator): { tone: TagTone; text: string } | null {
  if (task.status === 'error') return { tone: 'err', text: t('ROW_FAILED') };
  if (task.status === 'paused') return { tone: 'muted', text: task.interrupted ? t('ROW_INTERRUPTED') : t('STATUS_PAUSED') };
  if (task.status === 'pending') return { tone: 'warn', text: t('STATUS_QUEUED') };
  if (task.status === 'downloading' && task.options.isLive) return { tone: 'live', text: t('LIVE') };
  if (task.status === 'completed' && task.twitchReport) {
    const tone = task.twitchReport.state === 'ready' ? 'ok' : task.twitchReport.state === 'check' ? 'warn' : 'err';
    return { tone, text: t(`TWITCH_STATE_${task.twitchReport.state}`) };
  }
  return null;
}

export function errorText(task: DownloadTask, t: Translator): string {
  return (isTwitchTask(task) && twitchErrorText(task.errorMsg || '', t)) || humanError(task.errorMsg, t).text;
}

const liveSpeed = (text: string) => text.replace(/\s*\((Live|Direct)\)/, '');

/** Thumbnail when the site gave one, an icon for the kind of file otherwise. */
export function Thumb({ task, className }: { task: DownloadTask; className?: string }) {
  const [broken, setBroken] = useState(false);
  const source = remoteImage(task.options.thumbnail);
  useEffect(() => setBroken(false), [source]);
  const kind = taskKind(task);
  const Icon = kind === 'torrent' ? Magnet : task.options.isLive ? Radio : CATEGORY_ICONS[taskCategory(task)];
  return (
    <div className={cx('relative rounded-md overflow-hidden bg-raised grid place-items-center text-ink3 shrink-0', className)}>
      {source && !broken
        ? <img src={source} alt="" loading="lazy" onError={() => setBroken(true)} className="w-full h-full object-cover" />
        : <Icon className="w-[18px] h-[18px]" />}
    </div>
  );
}

export function ProgressLine({ task }: { task: DownloadTask }) {
  if (task.status === 'completed' || task.status === 'error') return null;
  if (task.status === 'downloading' && task.options.isLive) {
    return <div className="h-1 mt-1.5 rounded-full bg-track overflow-hidden" aria-hidden="true"><div className="flow-bar h-full w-2/5 rounded-full bg-live" /></div>;
  }
  if (task.segments && task.segments.length > 0 && task.status === 'downloading') {
    return (
      <div className="flex gap-px h-1 mt-1.5 rounded-full overflow-hidden bg-track" aria-hidden="true">
        {task.segments.map((done, index) => <div key={index} className="flex-1 bg-accent transition-opacity duration-500" style={{ opacity: done <= 0 ? 0 : 0.25 + done * 0.75 }} />)}
      </div>
    );
  }
  return (
    <div className="h-1 mt-1.5 rounded-full bg-track overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(task.progress)}>
      <div className={cx('h-full rounded-full transition-[width] duration-300', task.status === 'downloading' ? 'bg-accent' : 'bg-ink3')} style={{ width: `${Math.min(100, Math.max(0, task.progress))}%` }} />
    </div>
  );
}

interface RowHandlers {
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onStopLive: (id: string) => void;
  onRemove: (id: string) => void;
  onOpenFile: (id: string) => void;
  onShowInFolder: (id: string) => void;
  onRedownload: (task: DownloadTask) => void;
}

interface RowProps extends RowHandlers {
  task: DownloadTask;
  selected: boolean;
  position: number | undefined;
  onSelect: (id: string) => void;
  t: Translator;
  language: Language;
}

function Row({ task, selected, position, onSelect, t, language, onPause, onResume, onCancel, onStopLive, onRemove, onOpenFile, onShowInFolder, onRedownload }: RowProps) {
  const title = taskTitle(task);
  const tag = statusTag(task, t);
  const live = Boolean(task.options.isLive);
  // Stop or cancel was asked: the engine is closing the file.
  const closing = task.speed === t('SAVING');
  const percent = `${Math.round(task.progress)}${language === 'fr' ? ' %' : '%'}`;
  const speed = prettyUnits(liveSpeed(task.speed || ''), language);

  let big = '—';
  let sub = '';
  if (task.status === 'downloading') {
    big = live ? prettyUnits(task.size, language) || '—' : percent;
    sub = [speed, task.eta].filter(Boolean).join(' · ') || t('CALCULATING');
  } else if (task.status === 'pending') {
    sub = position !== undefined ? t('QUEUE_POSITION').replace('{n}', String(position + 1)) : speed || t('STATUS_QUEUED');
  } else if (task.status === 'paused') {
    big = percent;
    sub = prettyUnits(task.size, language);
  } else {
    big = task.status === 'completed' ? prettyUnits(task.size, language) || t('ROW_DONE') : '—';
    sub = whenLabel(task.finishedAt || task.createdAt, language);
  }

  const details = task.status === 'error'
    ? errorText(task, t)
    : [hostOf(task.url), qualityLabel(task, t)].filter(Boolean).join(' · ');

  return (
    <li
      onClick={() => onSelect(task.id)}
      className={cx('grid grid-cols-[76px_minmax(0,1fr)_minmax(96px,148px)_auto] items-center gap-3 px-3.5 py-2 border-b border-line transition-colors', selected ? 'bg-raised shadow-[inset_2px_0_0_var(--accent)]' : 'hover:bg-panel')}
    >
      <Thumb task={task} className="w-[76px] h-[43px]" />

      <div className="min-w-0">
        <button type="button" aria-pressed={selected} onClick={() => onSelect(task.id)} title={title} className="block max-w-full truncate text-left font-semibold text-ink rounded-sm">
          {title}
        </button>
        <div className={cx('flex items-center gap-1.5 text-xs mt-px', task.status === 'error' ? 'text-err' : 'text-ink2')}>
          {tag && <Tag tone={tag.tone}>{tag.tone === 'live' && <span className="w-1.5 h-1.5 rounded-full bg-live" />}{tag.text}</Tag>}
          <span className="truncate" title={details}>{details}</span>
        </div>
        <ProgressLine task={task} />
      </div>

      <div className="text-right min-w-0">
        <div className="text-sm font-semibold text-ink truncate">{big}</div>
        <div className="text-xs text-ink2 truncate" title={sub}>{sub}</div>
      </div>

      <div className="flex gap-0.5 justify-end w-[58px]" onClick={event => event.stopPropagation()}>
        {(task.status === 'downloading' || task.status === 'pending') && !closing && (
          live
            ? <IconButton label={t('ROW_STOP_KEEP')} onClick={() => onStopLive(task.id)}><Square /></IconButton>
            : <>
                <IconButton label={t('PAUSE_BTN')} onClick={() => onPause(task.id)}><Pause /></IconButton>
                <IconButton label={t('CANCEL_BTN')} onClick={() => onCancel(task.id)}><X /></IconButton>
              </>
        )}
        {task.status === 'paused' && (
          <>
            <IconButton label={t('RESUME_BTN')} onClick={() => onResume(task.id)}><Play /></IconButton>
            <IconButton label={t('REMOVE_BTN')} onClick={() => onRemove(task.id)}><Trash2 /></IconButton>
          </>
        )}
        {task.status === 'completed' && (
          <>
            <IconButton label={t('OPEN_FILE')} onClick={() => onOpenFile(task.id)} disabled={!task.destination}><ExternalLink /></IconButton>
            <IconButton label={t('SHOW_IN_FOLDER')} onClick={() => onShowInFolder(task.id)} disabled={!task.destination}><FolderOpen /></IconButton>
          </>
        )}
        {task.status === 'error' && (
          <>
            <IconButton label={t('REDOWNLOAD')} onClick={() => onRedownload(task)}><RotateCcw /></IconButton>
            <IconButton label={t('HISTORY_REMOVE_KEEP_FILE')} onClick={() => onRemove(task.id)}><Trash2 /></IconButton>
          </>
        )}
      </div>
    </li>
  );
}

interface DownloadListProps extends RowHandlers {
  tasks: DownloadTask[];
  queueOrder: string[];
  /** True outside the scheduled hours: nothing new starts. */
  queueHeld: boolean;
  settings: AppSettings | null;
  statusFilter: StatusFilter;
  category: CategoryChoice;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onClearFinished: () => void;
  t: Translator;
  language: Language;
}

const KIND_TABS: Array<{ id: TaskKind | 'all'; label: string }> = [
  { id: 'all', label: 'KIND_ALL' },
  { id: 'media', label: 'KIND_MEDIA' },
  { id: 'file', label: 'KIND_FILE' },
  { id: 'torrent', label: 'KIND_TORRENT' },
];

/** Every download in one list: lives, videos, files and torrents, running or done. */
export default function DownloadList({ tasks, queueOrder, queueHeld, settings, statusFilter, category, selectedId, onSelect, onClearFinished, t, language, ...handlers }: DownloadListProps) {
  const [kind, setKind] = useState<TaskKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const inScope = tasks
    .filter(task => statusFilter === 'all' || statusGroup(task) === statusFilter)
    .filter(task => category === 'all' || taskCategory(task) === category);
  const needle = query.trim().toLowerCase();
  const shown = sortTasks(
    inScope
      .filter(task => kind === 'all' || taskKind(task) === kind)
      .filter(task => !needle || [taskTitle(task), task.url, task.destination].some(value => (value || '').toLowerCase().includes(needle))),
    queueOrder,
  );
  const position = new Map(queueOrder.map((id, index) => [id, index]));

  const running = tasks.filter(task => task.status === 'downloading' && isPausable(task));
  const paused = tasks.filter(task => task.status === 'paused');
  const finished = tasks.filter(task => statusGroup(task) === 'done').length;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="@container flex items-center gap-1 px-3.5 py-2 border-b border-line">
        <div role="tablist" aria-label={t('KIND_LABEL')} className="flex gap-0.5 shrink-0">
          {KIND_TABS.map(tab => {
            const count = tab.id === 'all' ? inScope.length : inScope.filter(task => taskKind(task) === tab.id).length;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={kind === tab.id}
                onClick={() => setKind(tab.id)}
                className={cx('h-7 px-2.5 rounded-md text-[13px] whitespace-nowrap transition-colors', kind === tab.id ? 'bg-raised text-ink font-semibold' : 'text-ink2 hover:text-ink')}
              >
                {t(tab.label)}{tab.id !== 'all' && count > 0 && <span className="ml-1.5 text-xs text-ink3 font-normal">{count}</span>}
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex items-center gap-1.5 min-w-0">
          <label className="flex items-center gap-1.5 h-7 w-44 min-w-20 shrink px-2 rounded-md border border-line bg-panel focus-within:border-accent">
            <Search className="w-3.5 h-3.5 text-ink3 shrink-0" />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t('LIST_SEARCH')}
              aria-label={t('HISTORY_SEARCH')}
              className="flex-1 min-w-0 bg-transparent text-xs text-ink placeholder:text-ink3 focus:outline-none"
            />
          </label>
          {running.length > 0 ? (
            <Button size="sm" variant="ghost" title={t('LIST_PAUSE_ALL')} aria-label={t('LIST_PAUSE_ALL')} className="shrink-0" onClick={() => running.forEach(task => handlers.onPause(task.id))}><Pause className="w-3.5 h-3.5" /><span className="hidden @2xl:inline">{t('LIST_PAUSE_ALL')}</span></Button>
          ) : paused.length > 0 ? (
            <Button size="sm" variant="ghost" title={t('LIST_RESUME_ALL')} aria-label={t('LIST_RESUME_ALL')} className="shrink-0" onClick={() => paused.forEach(task => handlers.onResume(task.id))}><Play className="w-3.5 h-3.5" /><span className="hidden @2xl:inline">{t('LIST_RESUME_ALL')}</span></Button>
          ) : null}
          {finished > 0 && (confirmClear ? (
            <Button size="sm" variant="danger" onClick={() => { setConfirmClear(false); onClearFinished(); }}>{t('LIST_CLEAR_CONFIRM')}</Button>
          ) : (
            <IconButton label={t('LIST_CLEAR_FINISHED')} onClick={() => setConfirmClear(true)}><Eraser /></IconButton>
          ))}
        </div>
      </div>

      {queueHeld && (
        <p role="status" className="flex items-center gap-2 px-3.5 py-1.5 border-b border-line bg-accent-soft text-xs text-ink">
          <Clock className="w-3.5 h-3.5 text-accent shrink-0" />
          {t('QUEUE_HELD').replace('{start}', settings?.scheduleStart || '').replace('{stop}', settings?.scheduleStop || '')}
        </p>
      )}

      {tasks.length === 0 ? (
        <div className="flex-1 grid place-items-center p-8">
          <div className="max-w-sm text-center">
            <Logo className="w-10 h-10 text-accent mx-auto" />
            <h2 className="mt-3 text-base font-semibold text-ink">{t('EMPTY_TITLE')}</h2>
            <p className="mt-1 text-ink2">{t('EMPTY_BODY')}</p>
            <ul className="mt-4 space-y-1.5 text-xs text-ink2 text-left inline-block">
              <li className="flex gap-2"><kbd className="px-1.5 rounded border border-line text-[11px] font-sans text-ink3">{shortcut('V')}</kbd>{t('EMPTY_TIP_PASTE')}</li>
              <li className="flex gap-2"><Magnet className="w-4 h-4 text-ink3 shrink-0" />{t('EMPTY_TIP_DROP')}</li>
              <li className="flex gap-2"><Radio className="w-4 h-4 text-ink3 shrink-0" />{t('EMPTY_TIP_WATCH')}</li>
            </ul>
          </div>
        </div>
      ) : shown.length === 0 ? (
        <p className="flex-1 grid place-items-center p-8 text-ink2">{t('HISTORY_NO_MATCH')}</p>
      ) : (
        <ul className="flex-1 min-h-0 overflow-y-auto" aria-label={t('LIST_LABEL')}>
          {shown.map(task => (
            <Row
              key={task.id}
              task={task}
              selected={task.id === selectedId}
              position={task.status === 'pending' ? position.get(task.id) : undefined}
              onSelect={id => onSelect(id === selectedId ? null : id)}
              t={t}
              language={language}
              {...handlers}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
