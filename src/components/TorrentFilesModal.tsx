import { useEffect, useMemo, useState } from 'react';
import { Magnet, Search, X } from 'lucide-react';
import { Translator } from '../App';
import { Button } from './ui';

export interface TorrentFile {
  /** aria2 file index (1-based). */
  index: number;
  /** Path inside the torrent, with "/" separators. */
  path: string;
  length: number;
}

export interface TorrentFileChoice {
  id: string;
  name: string;
  files: TorrentFile[];
}

interface TorrentFilesModalProps {
  choice: TorrentFileChoice | null;
  onConfirm: (id: string, indexes: number[]) => Promise<{ success: boolean; error?: string }>;
  onCancelDownload: (id: string) => void;
  t: Translator;
}

const TYPES: { key: string; label: string; pattern: RegExp }[] = [
  { key: 'video', label: 'TORRENT_TYPE_VIDEO', pattern: /\.(mp4|mkv|avi|mov|webm|m4v|wmv|flv|ts|m2ts)$/i },
  { key: 'audio', label: 'TORRENT_TYPE_AUDIO', pattern: /\.(mp3|flac|m4a|aac|ogg|opus|wav|wma)$/i },
  { key: 'subtitles', label: 'TORRENT_TYPE_SUBTITLES', pattern: /\.(srt|ass|ssa|vtt|sub|idx)$/i },
  { key: 'images', label: 'TORRENT_TYPE_IMAGES', pattern: /\.(jpe?g|png|gif|webp|bmp|tiff?)$/i },
  { key: 'documents', label: 'TORRENT_TYPE_DOCUMENTS', pattern: /\.(pdf|epub|txt|nfo|docx?|md|html?)$/i },
  { key: 'archives', label: 'TORRENT_TYPE_ARCHIVES', pattern: /\.(zip|rar|7z|tar|gz|iso|img)$/i },
];

function formatSize(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(unit === 0 ? 0 : value < 10 ? 2 : 1)} ${units[unit]}`;
}

/** A torrent with several files: the user ticks the ones to download before it starts. */
export default function TorrentFilesModal({ choice, onConfirm, onCancelDownload, t }: TorrentFilesModalProps) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Everything is ticked at first, like the other torrent clients.
  useEffect(() => {
    setSelected(new Set(choice ? choice.files.map(file => file.index) : []));
    setFilter('');
    setError('');
    setBusy(false);
  }, [choice?.id]);

  const files = useMemo(() => (choice ? [...choice.files].sort((a, b) => a.path.localeCompare(b.path)) : []), [choice]);
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle ? files.filter(file => file.path.toLowerCase().includes(needle)) : files;
  }, [files, filter]);
  const presentTypes = useMemo(() => TYPES.filter(type => files.some(file => type.pattern.test(file.path))), [files]);

  if (!choice) return null;

  const selectedSize = files.filter(file => selected.has(file.index)).reduce((sum, file) => sum + file.length, 0);
  const toggle = (index: number) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(index)) next.delete(index); else next.add(index);
    return next;
  });
  const setMany = (indexes: number[], on: boolean) => setSelected(prev => {
    const next = new Set(prev);
    for (const index of indexes) { if (on) next.add(index); else next.delete(index); }
    return next;
  });
  const onlyType = (pattern: RegExp) => setSelected(new Set(files.filter(file => pattern.test(file.path)).map(file => file.index)));

  const confirm = async () => {
    if (!selected.size) return;
    setBusy(true);
    setError('');
    const result = await onConfirm(choice.id, [...selected]);
    setBusy(false);
    if (!result.success) setError(t(`TORRENT_ERR_${result.error || 'UNKNOWN'}`));
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="torrent-files-title">
      <div className="bg-surface border border-line w-full max-w-2xl rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        <div className="px-4 py-3 border-b border-line flex items-start gap-3 shrink-0">
          <Magnet className="w-5 h-5 text-accent shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h2 id="torrent-files-title" className="text-base font-semibold text-ink">{t('TORRENT_FILES_TITLE')}</h2>
            <p className="text-ink2 text-xs mt-0.5 truncate" title={choice.name}>
              {choice.name ? `${choice.name} · ` : ''}{t('TORRENT_FILES_COUNT').replace('{count}', String(files.length))}
            </p>
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-line space-y-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setMany(shown.map(file => file.index), true)} className="h-7 px-2.5 rounded-md text-xs font-semibold border border-line bg-surface hover:bg-raised text-ink">{t('TORRENT_SELECT_ALL')}</button>
            <button onClick={() => setMany(shown.map(file => file.index), false)} className="h-7 px-2.5 rounded-md text-xs font-semibold border border-line bg-surface hover:bg-raised text-ink">{t('TORRENT_SELECT_NONE')}</button>
            {presentTypes.length > 1 && <span className="text-xs text-ink3 ml-1">{t('TORRENT_ONLY')}</span>}
            {presentTypes.length > 1 && presentTypes.map(type => (
              <button key={type.key} onClick={() => onlyType(type.pattern)} className="h-7 px-2.5 rounded-md text-xs font-semibold bg-accent-soft hover:bg-raised text-accent">
                {t(type.label)}
              </button>
            ))}
          </div>
          {files.length > 12 && (
            <label className="flex items-center gap-2 bg-panel border border-line rounded-lg px-3 py-2">
              <Search className="w-4 h-4 text-ink3" />
              <input value={filter} onChange={e => setFilter(e.target.value)} placeholder={t('TORRENT_FILTER')} aria-label={t('TORRENT_FILTER')} className="flex-1 bg-transparent outline-none text-[13px] text-ink placeholder:text-ink3" />
              {filter && <button onClick={() => setFilter('')} aria-label={t('DISMISS')}><X className="w-4 h-4 text-ink3" /></button>}
            </label>
          )}
        </div>

        <ul className="overflow-y-auto flex-1 px-3 py-2" aria-label={t('TORRENT_FILES_TITLE')}>
          {shown.map(file => {
            const slash = file.path.lastIndexOf('/');
            const folder = slash >= 0 ? file.path.slice(0, slash + 1) : '';
            const base = slash >= 0 ? file.path.slice(slash + 1) : file.path;
            return (
              <li key={file.index}>
                <label className="flex items-center gap-3 px-3 py-1.5 rounded-lg hover:bg-panel cursor-pointer">
                  <input type="checkbox" checked={selected.has(file.index)} onChange={() => toggle(file.index)} className="w-4 h-4 accent-accent shrink-0" />
                  <span className="flex-1 min-w-0 text-[13px] truncate" title={file.path}>
                    {folder && <span className="text-ink3">{folder}</span>}
                    <span className="text-ink font-medium">{base}</span>
                  </span>
                  <span className="text-xs text-ink2 tabular-nums shrink-0">{formatSize(file.length)}</span>
                </label>
              </li>
            );
          })}
        </ul>

        <div className="px-4 py-3 border-t border-line shrink-0">
          {error && <p className="text-[13px] text-err mb-3" role="alert">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[13px] text-ink2 flex-1 min-w-[180px]" aria-live="polite">
              {t('TORRENT_SELECTED_SUMMARY').replace('{count}', String(selected.size)).replace('{size}', formatSize(selectedSize))}
            </p>
            <Button onClick={() => onCancelDownload(choice.id)}>{t('TORRENT_CANCEL_DOWNLOAD')}</Button>
            <Button variant="primary" onClick={confirm} disabled={!selected.size || busy}>{t('TORRENT_DOWNLOAD_SELECTION')}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
