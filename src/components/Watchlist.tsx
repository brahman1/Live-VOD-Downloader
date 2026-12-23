import { Radio, Trash2 } from 'lucide-react';
import { Translator } from '../App';
import { WatchItem } from '../types';
import { IconButton } from './ui';

/**
 * Channels added to the first watch list (checked by the main process every
 * 3 minutes). They keep working; new channels go to the main list, so this
 * section only shows while it still holds something.
 */
export default function Watchlist({ items, isRecorded, onChange, t }: { items: WatchItem[]; isRecorded: (url: string) => boolean; onChange: (items: WatchItem[]) => void; t: Translator }) {
  if (items.length === 0) return null;

  const remove = async (item: WatchItem) => {
    const list = await window.electronAPI?.removeFromWatchlist?.(item.id || item.url);
    if (list) onChange(list);
  };

  return (
    <section>
      <h2 className="text-sm font-semibold text-ink">{t('CH_LEGACY_TITLE')}</h2>
      <p className="text-xs text-ink2 mt-0.5">{t('CH_LEGACY_HINT')}</p>
      <ul className="mt-2 divide-y divide-line border border-line rounded-xl overflow-hidden bg-panel">
        {items.map(item => (
          <li key={item.id || item.url} className="flex items-center gap-3 px-3 py-2">
            <Radio className="w-4 h-4 text-ink3 shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-ink truncate">{item.name || item.url}</span>
              <span className="block text-xs text-ink2 truncate">
                {item.url}
                {isRecorded(item.url) ? '' : ` · ${t('CH_LEGACY_OFF')}`}
                {item.lastRecordingAt ? ` · ${t('DVR_LAST_RECORDING')} ${new Date(item.lastRecordingAt).toLocaleString()}` : ''}
              </span>
            </span>
            <IconButton label={t('DVR_REMOVE')} onClick={() => remove(item)}><Trash2 /></IconButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
