import { ReactNode, useState } from 'react';
import { ChevronDown, ChevronUp, ChevronsUp, Copy, Check, ExternalLink, Fingerprint, FolderOpen, Loader2, Pause, Play, RotateCcw, Scissors, Square, Trash2, X } from 'lucide-react';
import { ChecksumResult, DownloadTask } from '../types';
import { Translator, Language, QueueDirection } from '../App';
import { hostOf, prettyUnits, taskTitle, whenLabel } from '../taskDisplay';
import TwitchReport, { isTwitchTask } from './TwitchReport';
import { ProgressLine, Thumb, errorText, isPausable, qualityLabel, statusTag } from './DownloadList';
import { Button, IconButton, Tag, cx } from './ui';

const VIDEO_FILE = /\.(mp4|mkv|webm|mov|m4v|avi|flv|ts)$/i;

function Card({ title, value, children }: { title: string; value?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-2.5">
      <h3 className="flex justify-between gap-2 text-xs font-semibold text-ink2 mb-2">
        {title}
        {value !== undefined && <span className="text-ink">{value}</span>}
      </h3>
      {children}
    </section>
  );
}

/** Hash of a downloaded file, compared with the value published by the site if pasted. */
function ChecksumCard({ task, t }: { task: DownloadTask; t: Translator }) {
  const [expected, setExpected] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ChecksumResult | null>(null);

  const verify = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await window.electronAPI.verifyChecksum(task.id, expected.trim()));
    } catch {
      setResult({ success: false, error: 'CHECKSUM_FAILED' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('CHECKSUM_VERIFY')}>
      <div className="flex gap-1.5">
        <label className="flex-1 min-w-0 flex items-center gap-1.5 h-7 px-2 rounded-md border border-line bg-panel focus-within:border-accent">
          <Fingerprint className="w-3.5 h-3.5 text-ink3 shrink-0" />
          <input
            value={expected}
            onChange={event => setExpected(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') verify(); }}
            placeholder={t('CHECKSUM_PLACEHOLDER')}
            aria-label={t('CHECKSUM_EXPECTED')}
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent text-xs font-mono text-ink placeholder:text-ink3 focus:outline-none"
          />
        </label>
        <Button size="sm" onClick={verify} disabled={busy}>
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {expected.trim() ? t('CHECKSUM_COMPARE') : t('CHECKSUM_COMPUTE')}
        </Button>
      </div>
      {result && (result.success ? (
        <div role="status" className="mt-2 text-xs space-y-1">
          {result.match !== null && result.match !== undefined && (
            <p className={cx('font-semibold', result.match ? 'text-ok' : 'text-err')}>{result.match ? t('CHECKSUM_MATCH') : t('CHECKSUM_MISMATCH')}</p>
          )}
          <p className="font-mono text-ink2 break-all selectable"><span className="font-semibold uppercase">{result.algo}</span> {result.actual}</p>
        </div>
      ) : (
        <p role="alert" className="mt-2 text-xs font-semibold text-err">{t(`ERR_${result.error}`)}</p>
      ))}
    </Card>
  );
}

/** Speed of the last minute or so. */
function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const step = 280 / Math.max(1, values.length - 1);
  const points = values.map((value, index) => `${(index * step).toFixed(1)} ${(42 - (value / max) * 38).toFixed(1)}`).join(' L');
  return (
    <svg viewBox="0 0 280 46" preserveAspectRatio="none" className="block w-full h-11" aria-hidden="true">
      <path d={`M${points} L280 46 L0 46 Z`} fill="var(--accent-soft)" />
      <path d={`M${points}`} fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

interface DetailPanelProps {
  task: DownloadTask;
  /** Place among the waiting downloads, when it is one of them. */
  position: number | undefined;
  queueLength: number;
  speedHistory: number[];
  onClose: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onStopLive: (id: string) => void;
  onRemove: (id: string) => void;
  onOpenFile: (id: string) => void;
  onShowInFolder: (id: string) => void;
  onRedownload: (task: DownloadTask) => void;
  onCut: (task: DownloadTask) => void;
  onMove: (id: string, direction: QueueDirection) => void;
  onReencode: (id: string) => Promise<boolean>;
  t: Translator;
  language: Language;
}

/** Everything about the selected download, and every action on it. */
export default function DetailPanel({ task, position, queueLength, speedHistory, onClose, onPause, onResume, onCancel, onStopLive, onRemove, onOpenFile, onShowInFolder, onRedownload, onCut, onMove, onReencode, t, language }: DetailPanelProps) {
  const [copied, setCopied] = useState(false);
  const title = taskTitle(task);
  const tag = statusTag(task, t);
  const live = Boolean(task.options.isLive);
  const active = task.status === 'downloading' || task.status === 'pending';
  const closing = task.speed === t('SAVING');
  const folder = task.destination ? task.destination.replace(/[\\/][^\\/]*$/, '') : task.options.outputFolder || '';
  const speed = prettyUnits((task.speed || '').replace(/\s*\((Live|Direct)\)/, ''), language);

  const copyLink = async () => {
    await navigator.clipboard.writeText(task.url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const facts: Array<[string, string]> = [
    [t('DETAIL_SOURCE'), hostOf(task.url)],
    [t('DETAIL_FOLDER'), folder],
    [t('DETAIL_SIZE'), prettyUnits(task.size, language)],
    [t('DETAIL_FORMAT'), qualityLabel(task, t)],
    [t('DETAIL_ADDED'), whenLabel(task.createdAt, language)],
    [t('DETAIL_FINISHED'), task.status === 'completed' || task.status === 'error' ? whenLabel(task.finishedAt, language) : ''],
  ];

  return (
    <aside aria-label={t('DETAIL_LABEL')} className="w-[288px] shrink-0 border-l border-line bg-panel flex flex-col min-h-0 max-[1079px]:absolute max-[1079px]:inset-y-0 max-[1079px]:right-0 max-[1079px]:z-20 max-[1079px]:shadow-2xl">
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
        <div className="flex items-start gap-2">
          <h2 className="flex-1 min-w-0 text-sm font-semibold text-ink break-words selectable line-clamp-3" title={title}>{title}</h2>
          <IconButton label={t('DETAIL_CLOSE')} onClick={onClose} className="-mt-1 -mr-1.5"><X /></IconButton>
        </div>

        {task.options.thumbnail && <Thumb task={task} className="w-full aspect-video" />}

        <div>
          <div className="flex items-center gap-1.5 text-xs text-ink2">
            {tag && <Tag tone={tag.tone}>{tag.text}</Tag>}
            {task.status === 'downloading' && <span className="truncate">{[live ? '' : `${Math.round(task.progress)} %`, speed, task.eta].filter(Boolean).join(' · ')}</span>}
            {task.status === 'completed' && !tag && <span className="text-ok font-semibold">{t('ROW_DONE')}</span>}
          </div>
          <ProgressLine task={task} />
        </div>

        {task.status === 'error' && <p role="alert" className="text-xs text-err">{errorText(task, t)}</p>}
        {task.status === 'paused' && (
          <p className="text-xs text-ink2">{task.interrupted ? t('PAUSE_INTERRUPTED') : isPausable(task) ? t('PAUSE_VIDEO_WARNING') : t('PAUSE_WARNING')}</p>
        )}

        {position !== undefined && (
          <div className="flex items-center gap-1" role="group" aria-label={t('QUEUE_POSITION').replace('{n}', String(position + 1))}>
            <span className="flex-1 text-xs text-ink2">{t('QUEUE_POSITION').replace('{n}', String(position + 1))}</span>
            <IconButton label={t('MOVE_TOP')} onClick={() => onMove(task.id, 'top')} disabled={position === 0}><ChevronsUp /></IconButton>
            <IconButton label={t('MOVE_UP')} onClick={() => onMove(task.id, 'up')} disabled={position === 0}><ChevronUp /></IconButton>
            <IconButton label={t('MOVE_DOWN')} onClick={() => onMove(task.id, 'down')} disabled={position === queueLength - 1}><ChevronDown /></IconButton>
          </div>
        )}

        <dl className="grid grid-cols-[76px_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
          {facts.filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-ink3">{label}</dt>
              <dd className="text-ink truncate selectable" title={value}>{value}</dd>
            </div>
          ))}
        </dl>

        <div className="flex items-center gap-1.5 h-7 pl-2 pr-0.5 rounded-md border border-line bg-surface">
          <span className="flex-1 min-w-0 truncate text-xs text-ink2 selectable" title={task.url}>{task.url}</span>
          <IconButton label={t('DETAIL_COPY_LINK')} onClick={copyLink} className="w-6 h-6">{copied ? <Check className="text-ok" /> : <Copy />}</IconButton>
        </div>

        {task.segments && task.segments.length > 0 && task.status === 'downloading' && (
          <Card title={t('DETAIL_CONNECTIONS')} value={task.connections ? t('DETAIL_ACTIVE').replace('{n}', String(task.connections)) : undefined}>
            <div className="grid grid-cols-8 gap-1" aria-hidden="true">
              {task.segments.slice(0, 32).map((done, index) => (
                <div key={index} className="relative h-5 rounded bg-track overflow-hidden">
                  <div className="absolute inset-x-0 bottom-0 bg-accent transition-[height] duration-500" style={{ height: `${Math.min(100, Math.max(0, done * 100))}%` }} />
                </div>
              ))}
            </div>
          </Card>
        )}

        {task.status === 'downloading' && speedHistory.length > 1 && (
          <Card title={t('DETAIL_SPEED')} value={speed}>
            <Sparkline values={speedHistory} />
          </Card>
        )}

        {isTwitchTask(task) && <TwitchReport task={task} onReencode={onReencode} t={t} />}

        {task.status === 'completed' && task.destination && <ChecksumCard key={task.id} task={task} t={t} />}
      </div>

      <div className="grid grid-cols-2 gap-1.5 p-3 border-t border-line">
        {active && !closing && isPausable(task) && <Button onClick={() => onPause(task.id)}><Pause className="w-3.5 h-3.5" />{t('PAUSE_BTN')}</Button>}
        {active && !closing && (live
          ? <Button className="col-span-2" onClick={() => onStopLive(task.id)}><Square className="w-3.5 h-3.5" />{t('ROW_STOP_KEEP')}</Button>
          : <Button onClick={() => onCancel(task.id)}><X className="w-3.5 h-3.5" />{t('CANCEL_BTN')}</Button>)}
        {task.status === 'paused' && <Button variant="primary" onClick={() => onResume(task.id)}><Play className="w-3.5 h-3.5" />{t('RESUME_BTN')}</Button>}
        {task.status === 'completed' && task.destination && (
          <>
            <Button variant="primary" onClick={() => onOpenFile(task.id)}><ExternalLink className="w-3.5 h-3.5" />{t('DETAIL_OPEN')}</Button>
            <Button onClick={() => onShowInFolder(task.id)}><FolderOpen className="w-3.5 h-3.5" />{t('DETAIL_SHOW')}</Button>
            {VIDEO_FILE.test(task.destination) && <Button onClick={() => onCut(task)}><Scissors className="w-3.5 h-3.5" />{t('DETAIL_CUT')}</Button>}
          </>
        )}
        {(task.status === 'completed' || task.status === 'error') && <Button onClick={() => onRedownload(task)}><RotateCcw className="w-3.5 h-3.5" />{t('DETAIL_AGAIN')}</Button>}
        {!active && <Button variant="danger" onClick={() => onRemove(task.id)} title={task.status === 'paused' ? undefined : t('HISTORY_REMOVE_KEEP_FILE')}><Trash2 className="w-3.5 h-3.5" />{t('DETAIL_REMOVE')}</Button>}
      </div>
    </aside>
  );
}
