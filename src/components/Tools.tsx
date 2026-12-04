import { useEffect, useState } from 'react';
import { Radar, Trash2, Plus, Radio } from 'lucide-react';
import { Translator } from '../App';
import { WatchItem } from '../types';
import VideoMaker from './VideoMaker';

interface ToolsProps {
  t: Translator;
  outputFolder: string;
  cutInput: { path: string; nonce: number } | null;
}

/** Channels checked every few minutes: a live is recorded as soon as it starts. */
function Watchlist({ t, outputFolder }: Pick<ToolsProps, 't' | 'outputFolder'>) {
  const [items, setItems] = useState<WatchItem[]>([]);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    window.electronAPI?.getWatchlist?.().then(setItems).catch(() => {});
    return window.electronAPI?.onWatchlistUpdated?.(setItems);
  }, []);

  const add = async () => {
    const target = url.trim();
    if (!target) return;
    const result = await window.electronAPI?.addToWatchlist?.({ url: target, name: name.trim(), outputFolder });
    if (!result) return;
    setItems(result.list);
    if (result.success) {
      setUrl('');
      setName('');
      setError('');
    } else {
      setError(t(`ERR_${result.error}`));
    }
  };

  const remove = async (item: WatchItem) => {
    const list = await window.electronAPI?.removeFromWatchlist?.(item.id || item.url);
    if (list) setItems(list);
  };

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-3xl shadow-sm space-y-5">
      <div className="flex items-start gap-4">
        <div className="p-3 bg-red-50 rounded-xl border border-red-100">
          <Radar className="w-6 h-6 text-red-600" />
        </div>
        <div>
          <h3 className="text-lg font-bold text-slate-900">{t('DVR_TITLE')}</h3>
          <p className="text-sm text-slate-500 font-medium">{t('DVR_DESC')}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
          placeholder="https://www.twitch.tv/…"
          aria-label={t('DVR_URL')}
          className="flex-[2] min-w-[220px] bg-slate-50 border border-slate-300 rounded-xl py-2.5 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30"
        />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
          placeholder={t('DVR_NAME')}
          aria-label={t('DVR_NAME')}
          className="flex-1 min-w-[140px] bg-slate-50 border border-slate-300 rounded-xl py-2.5 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30"
        />
        <button
          onClick={add}
          disabled={!url.trim()}
          className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black cursor-pointer"
        >
          <Plus className="w-4 h-4" /> {t('DVR_ADD')}
        </button>
      </div>
      {error && <p role="alert" className="text-sm font-bold text-rose-600">{error}</p>}

      {items.length === 0 ? (
        <p className="text-sm text-slate-500 text-center py-4">{t('DVR_EMPTY')}</p>
      ) : (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
          {items.map(item => (
            <li key={item.id || item.url} className="flex items-center gap-3 px-4 py-3">
              <Radio className="w-4 h-4 text-red-500 shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-bold text-slate-800 truncate">{item.name || item.url}</span>
                <span className="block text-xs text-slate-500 truncate">
                  {item.url}
                  {item.lastRecordingAt ? ` · ${t('DVR_LAST_RECORDING')} ${new Date(item.lastRecordingAt).toLocaleString()}` : ''}
                </span>
              </span>
              <button onClick={() => remove(item)} aria-label={t('DVR_REMOVE')} title={t('DVR_REMOVE')} className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer">
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">{t('DVR_NOTE')}</p>
    </div>
  );
}

export default function Tools({ t, outputFolder, cutInput }: ToolsProps) {
  return (
    <div className="space-y-6 max-w-4xl animate-in fade-in slide-in-from-bottom-2 duration-500">
      <Watchlist t={t} outputFolder={outputFolder} />
      <VideoMaker t={t} initialInput={cutInput} />
    </div>
  );
}
