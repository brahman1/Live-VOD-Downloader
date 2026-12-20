import { useState } from 'react';
import { Globe2, Loader2 } from 'lucide-react';
import { BrowserLinks } from '../types';
import { Translator } from '../App';
import { Button } from './ui';

interface SiteGrabberProps {
  t: Translator;
  onLinks: (data: BrowserLinks) => void;
}

/** Lists the files linked from a page (and its sub-pages) for the link picker. */
export default function SiteGrabber({ t, onLinks }: SiteGrabberProps) {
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
    <section className="rounded-xl border border-line bg-panel p-4 space-y-3">
      <div className="flex items-start gap-3">
        <Globe2 className="w-5 h-5 text-accent shrink-0 mt-0.5" />
        <div>
          <h2 className="text-sm font-semibold text-ink">{t('GRAB_TITLE')}</h2>
          <p className="text-xs text-ink2">{t('GRAB_DESC')}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={url}
          onChange={event => setUrl(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') grab(); }}
          placeholder="https://example.com/downloads/"
          aria-label={t('GRAB_TITLE')}
          spellCheck={false}
          className="flex-1 min-w-[240px] h-8 px-2.5 rounded-lg bg-surface border border-line text-[13px] text-ink placeholder:text-ink3 focus:outline-none focus:border-accent"
        />
        <label className="flex items-center gap-2 text-xs text-ink2">
          {t('GRAB_DEPTH')}
          <select value={depth} onChange={event => setDepth(event.target.value === '2' ? 2 : 1)} className="h-8 px-2 rounded-lg bg-surface border border-line text-xs text-ink">
            <option value="1">{t('GRAB_DEPTH_1')}</option>
            <option value="2">{t('GRAB_DEPTH_2')}</option>
          </select>
        </label>
        <Button variant="primary" onClick={grab} disabled={!url.trim() || busy}>
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {busy ? t('GRAB_RUNNING') : t('GRAB_START')}
        </Button>
      </div>
      {error && <p role="alert" className="text-xs font-semibold text-err">{error}</p>}
    </section>
  );
}
