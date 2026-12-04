import { useState } from 'react';
import { Globe2, Loader2 } from 'lucide-react';
import { BrowserLinks } from '../types';
import { Translator } from '../App';

interface SiteGrabberProps {
  t: Translator;
  onLinks: (data: BrowserLinks) => void;
}

/** Lists the files linked from a page (and its sub-pages) for the link picker. */
export default function SiteGrabber({ t, onLinks }: SiteGrabberProps) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [depth, setDepth] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const grab = async () => {
    const target = url.trim();
    if (!/^https?:\/\//i.test(target) || busy) {
      setError(t('GRAB_INVALID_URL'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await window.electronAPI?.grabSite?.(target, { depth });
      if (result?.success && result.data) {
        onLinks(result.data);
      } else {
        setError(t(`ERR_${result?.error || 'GRAB_FAILED'}`));
      }
    } catch {
      setError(t('ERR_GRAB_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-3xl shadow-sm">
      <button
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between text-left cursor-pointer"
      >
        <span className="flex items-center gap-3 text-lg font-black text-slate-900">
          <Globe2 className="w-5 h-5 text-indigo-600" /> {t('GRAB_TITLE')}
        </span>
        <span className="text-xs font-bold text-slate-500">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-slate-500 font-medium">{t('GRAB_DESC')}</p>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') grab(); }}
            placeholder="https://example.com/downloads/"
            aria-label={t('GRAB_TITLE')}
            className="w-full bg-slate-50 border border-slate-300 rounded-xl py-2.5 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
              {t('GRAB_DEPTH')}
              <select
                value={depth}
                onChange={(e) => setDepth(e.target.value === '2' ? 2 : 1)}
                className="bg-slate-50 border border-slate-300 rounded-lg py-1.5 px-2 text-sm font-semibold"
              >
                <option value="1">{t('GRAB_DEPTH_1')}</option>
                <option value="2">{t('GRAB_DEPTH_2')}</option>
              </select>
            </label>
            <button
              onClick={grab}
              disabled={!url.trim() || busy}
              className="flex items-center gap-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black shadow-md cursor-pointer"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {busy ? t('GRAB_RUNNING') : t('GRAB_START')}
            </button>
          </div>
          {error && <p role="alert" className="text-sm font-bold text-rose-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
