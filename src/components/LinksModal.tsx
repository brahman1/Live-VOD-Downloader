import { useEffect, useMemo, useState } from 'react';
import { DownloadCloud, X, Search, Loader2, Cookie } from 'lucide-react';
import { BrowserLinks } from '../types';
import { Translator } from '../App';
import { Button, IconButton } from './ui';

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
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="links-modal-title">
      <div className="bg-surface border border-line w-full max-w-2xl max-h-[85vh] rounded-xl overflow-hidden shadow-2xl flex flex-col">
        <div className="px-4 py-3 border-b border-line flex items-start gap-3">
          <DownloadCloud className="w-5 h-5 text-accent shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <h2 id="links-modal-title" className="text-base font-semibold text-ink">{t(title)}</h2>
            <p className="text-ink2 text-xs mt-0.5 truncate">
              {host ? `${t('LINKS_FROM')} ${host} · ` : ''}{t('LINKS_COUNT').replace('{n}', String(data.links.length))}
            </p>
          </div>
          <IconButton label={t('DISMISS')} onClick={onClose} className="-mt-1 -mr-1"><X /></IconButton>
        </div>

        <div className="px-4 py-2.5 border-b border-line flex flex-wrap items-center gap-2">
          {data.links.length > 1 && (
            <>
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-ink3 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t('LINKS_FILTER')}
                  aria-label={t('LINKS_FILTER')}
                  className="w-full h-8 bg-panel border border-line rounded-lg pl-8 pr-3 text-[13px] text-ink placeholder:text-ink3 focus:outline-none focus:border-accent"
                />
              </div>
              <Button onClick={toggleVisible}>{allVisibleSelected ? t('LINKS_SELECT_NONE') : t('LINKS_SELECT_ALL')}</Button>
            </>
          )}
          {data.cookies && (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-warn bg-warn/14 rounded-md px-2 py-1">
              <Cookie className="w-3.5 h-3.5" /> {t('LINKS_WITH_COOKIES')}
            </span>
          )}
        </div>

        <ul className="flex-1 overflow-y-auto divide-y divide-line">
          {visible.map(link => (
            <li key={link.url}>
              <label className="flex items-start gap-3 px-4 py-2 hover:bg-panel cursor-pointer">
                <input type="checkbox" checked={selected.has(link.url)} onChange={() => toggle(link.url)} className="mt-1 w-4 h-4 accent-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-ink truncate">{labelOf(link)}</span>
                  <span className="block text-xs text-ink2 truncate" title={link.url}>{link.url}</span>
                </span>
                {link.size && <span className="text-xs font-semibold text-ink2 shrink-0">{formatSize(link.size)}</span>}
              </label>
            </li>
          ))}
          {visible.length === 0 && <li className="px-5 py-5 text-center text-[13px] text-ink2">{t('LINKS_NONE_MATCH')}</li>}
        </ul>

        <div className="px-4 py-3 border-t border-line flex items-center justify-end gap-2">
          <Button onClick={onClose}>{t('LINKS_CANCEL')}</Button>
          <Button variant="primary" onClick={confirm} disabled={chosen.length === 0 || busy}>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {t('LINKS_DOWNLOAD_N').replace('{n}', String(chosen.length))}
          </Button>
        </div>
      </div>
    </div>
  );
}
