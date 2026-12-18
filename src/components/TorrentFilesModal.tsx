import { useEffect, useMemo, useState } from 'react';
import { Magnet, Search, X } from 'lucide-react';
import { Translator } from '../App';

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
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in" role="dialog" aria-modal="true" aria-labelledby="torrent-files-title">
      <div className="bg-white w-full max-w-2xl rounded-3xl overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 p-6 flex items-center gap-4 relative shrink-0">
          <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center shrink-0">
            <Magnet className="w-6 h-6 text-white" />
          </div>
          <div className="min-w-0">
            <h2 id="torrent-files-title" className="text-xl font-bold text-white">{t('TORRENT_FILES_TITLE')}</h2>
            <p className="text-emerald-50 text-sm mt-0.5 truncate" title={choice.name}>
              {choice.name ? `${choice.name} · ` : ''}{t('TORRENT_FILES_COUNT').replace('{count}', String(files.length))}
            </p>
          </div>
        </div>

        <div className="p-5 border-b border-slate-100 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setMany(shown.map(file => file.index), true)} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700">{t('TORRENT_SELECT_ALL')}</button>
            <button onClick={() => setMany(shown.map(file => file.index), false)} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700">{t('TORRENT_SELECT_NONE')}</button>
            {presentTypes.length > 1 && <span className="text-xs text-slate-400 ml-1">{t('TORRENT_ONLY')}</span>}
            {presentTypes.length > 1 && presentTypes.map(type => (
              <button key={type.key} onClick={() => onlyType(type.pattern)} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200">
                {t(type.label)}
              </button>
            ))}
          </div>
          {files.length > 12 && (
            <label className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              <Search className="w-4 h-4 text-slate-400" />
              <input value={filter} onChange={e => setFilter(e.target.value)} placeholder={t('TORRENT_FILTER')} aria-label={t('TORRENT_FILTER')} className="flex-1 bg-transparent outline-none text-sm" />
              {filter && <button onClick={() => setFilter('')} aria-label={t('DISMISS')}><X className="w-4 h-4 text-slate-400" /></button>}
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
                <label className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-slate-50 cursor-pointer">
                  <input type="checkbox" checked={selected.has(file.index)} onChange={() => toggle(file.index)} className="w-4 h-4 accent-emerald-600 shrink-0" />
                  <span className="flex-1 min-w-0 text-sm truncate" title={file.path}>
                    {folder && <span className="text-slate-400">{folder}</span>}
                    <span className="text-slate-800 font-medium">{base}</span>
                  </span>
                  <span className="text-xs text-slate-500 tabular-nums shrink-0">{formatSize(file.length)}</span>
                </label>
              </li>
            );
          })}
        </ul>

        <div className="p-5 border-t border-slate-100 shrink-0">
          {error && <p className="text-sm text-red-600 mb-3" role="alert">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-slate-600 flex-1 min-w-[180px]" aria-live="polite">
              {t('TORRENT_SELECTED_SUMMARY').replace('{count}', String(selected.size)).replace('{size}', formatSize(selectedSize))}
            </p>
            <button onClick={() => onCancelDownload(choice.id)} className="py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm">
              {t('TORRENT_CANCEL_DOWNLOAD')}
            </button>
            <button
              onClick={confirm}
              disabled={!selected.size || busy}
              className="py-2.5 px-5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl text-sm shadow-lg shadow-emerald-200"
            >
              {t('TORRENT_DOWNLOAD_SELECTION')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
