import { useEffect, useMemo, useState } from 'react';
import { DownloadCloud, X, Search, Loader2, Cookie } from 'lucide-react';
import { BrowserLinks } from '../types';
import { Translator } from '../App';

// Same family of extensions the app routes to aria2: preselected on "download all".
const FILE_LINK = /\.(zip|rar|7z|gz|tgz|bz2|xz|zst|tar|cab|exe|msi|msix|dmg|pkg|deb|rpm|apk|appimage|iso|img|bin|mp4|mkv|webm|avi|mov|wmv|flv|m4v|mp3|m4a|flac|wav|ogg|opus|aac|pdf|epub|docx?|xlsx?|pptx?|csv|torrent|jpe?g|png|gif|webp)(?:$|[?#])/i;

function formatSize(bytes: number | null) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function labelOf(link: BrowserLinks['links'][number]) {
  if (link.fileName) return link.fileName;
  if (link.text) return link.text;
  try {
    const url = new URL(link.url);
    return decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || url.hostname);
  } catch {
    return link.url;
  }
}

interface LinksModalProps {
  data: BrowserLinks | null;
  onClose: () => void;
  onConfirm: (data: BrowserLinks, selected: BrowserLinks['links']) => Promise<void>;
  t: Translator;
}

/** Links from the browser are never downloaded silently: the user picks them here. */
export default function LinksModal({ data, onClose, onConfirm, t }: LinksModalProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data) return;
    setFilter('');
    setBusy(false);
    // A captured download or a single link is preselected; on a whole page only the files are.
    const initial = data.source === 'page' ? data.links.filter(link => FILE_LINK.test(link.url)) : data.links;
    setSelected(new Set(initial.map(link => link.url)));
  }, [data]);

  const visible = useMemo(() => {
    if (!data) return [];
    const needle = filter.trim().toLowerCase();
    return needle
      ? data.links.filter(link => `${link.url} ${link.text} ${link.fileName}`.toLowerCase().includes(needle))
      : data.links;
  }, [data, filter]);

  if (!data) return null;

  const toggle = (url: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(url)) next.delete(url); else next.add(url);
    return next;
  });
  const allVisibleSelected = visible.length > 0 && visible.every(link => selected.has(link.url));
  const toggleVisible = () => setSelected(prev => {
    const next = new Set(prev);
    for (const link of visible) {
      if (allVisibleSelected) next.delete(link.url); else next.add(link.url);
    }
    return next;
  });
  const chosen = data.links.filter(link => selected.has(link.url));
  const confirm = async () => {
    if (chosen.length === 0 || busy) return;
    setBusy(true);
    try {
      await onConfirm(data, chosen);
    } finally {
      setBusy(false);
    }
  };
  const title = { download: 'LINKS_TITLE_DOWNLOAD', link: 'LINKS_TITLE_LINK', page: 'LINKS_TITLE_PAGE' }[data.source];
  let host = '';
  try { host = data.pageUrl ? new URL(data.pageUrl).hostname : ''; } catch { /* no page */ }

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="links-modal-title">
      <div className="bg-white w-full max-w-2xl max-h-[85vh] rounded-3xl overflow-hidden shadow-2xl flex flex-col">
        <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-6 flex items-center gap-4 relative">
          <button onClick={onClose} aria-label={t('DISMISS')} className="absolute top-4 right-4 text-white/70 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
          <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center shrink-0">
            <DownloadCloud className="w-6 h-6 text-white" />
          </div>
          <div className="min-w-0">
            <h2 id="links-modal-title" className="text-xl font-bold text-white">{t(title)}</h2>
            <p className="text-indigo-100 text-sm mt-0.5 truncate">
              {host ? `${t('LINKS_FROM')} ${host} · ` : ''}{t('LINKS_COUNT').replace('{n}', String(data.links.length))}
            </p>
          </div>
        </div>

        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
          {data.links.length > 1 && (
            <>
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t('LINKS_FILTER')}
                  aria-label={t('LINKS_FILTER')}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <button onClick={toggleVisible} className="px-3 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-sm font-bold text-slate-700 cursor-pointer">
                {allVisibleSelected ? t('LINKS_SELECT_NONE') : t('LINKS_SELECT_ALL')}
              </button>
            </>
          )}
          {data.cookies && (
            <span className="flex items-center gap-1.5 text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
              <Cookie className="w-3.5 h-3.5" /> {t('LINKS_WITH_COOKIES')}
            </span>
          )}
        </div>

        <ul className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {visible.map(link => (
            <li key={link.url}>
              <label className="flex items-start gap-3 px-5 py-3 hover:bg-slate-50 cursor-pointer">
                <input type="checkbox" checked={selected.has(link.url)} onChange={() => toggle(link.url)} className="mt-1 w-4 h-4 accent-indigo-600" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-slate-800 truncate">{labelOf(link)}</span>
                  <span className="block text-xs text-slate-500 truncate" title={link.url}>{link.url}</span>
                </span>
                {link.size && <span className="text-xs font-semibold text-slate-500 shrink-0">{formatSize(link.size)}</span>}
              </label>
            </li>
          ))}
          {visible.length === 0 && <li className="px-5 py-8 text-center text-sm text-slate-500">{t('LINKS_NONE_MATCH')}</li>}
        </ul>

        <div className="p-4 border-t border-slate-100 flex items-center justify-end gap-3">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 cursor-pointer">{t('LINKS_CANCEL')}</button>
          <button
            onClick={confirm}
            disabled={chosen.length === 0 || busy}
            className="flex items-center gap-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black shadow-md cursor-pointer"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {t('LINKS_DOWNLOAD_N').replace('{n}', String(chosen.length))}
          </button>
        </div>
      </div>
    </div>
  );
}
