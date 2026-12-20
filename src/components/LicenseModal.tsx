import React, { useState } from 'react';
import { KeyRound, ExternalLink, Loader2, AlertCircle, X } from 'lucide-react';
import { Translator } from '../App';
import { Button, Dialog, IconButton, Logo, cx } from './ui';

interface Props {
  t: Translator;
  onClose: () => void;
  onSuccess: (status: string) => void;
  remainingDownloads?: number;
}

export default function LicenseModal({ t, onClose, onSuccess, remainingDownloads = 10 }: Props) {
  const [key, setKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const isExhausted = remainingDownloads <= 0;

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return;
    
    setLoading(true);
    setError('');

    try {
      const api = (window as any).electronAPI;
      if (api) {
        const result = await api.activateLicense(key.trim());
        if (result.valid) {
          onSuccess(result.status);
        } else {
          setError(result.error ? t(`ERR_${result.error}`) : t('INVALID_LICENSE'));
        }
      }
    } catch (e: any) {
      setError(e.message || t('INVALID_LICENSE'));
    } finally {
      setLoading(false);
    }
  };

  const handleBuy = (plan: 'pro' | 'elite' = 'pro') => {
    const api = (window as any).electronAPI;
    if (api && api.buyLicense) {
      api.buyLicense(plan);
    }
  };

  return (
    <Dialog title={t('ACTIVATE_PRO')} onClose={isExhausted ? () => {} : onClose} width="max-w-md">
      <div className="p-4 space-y-4">
        <div className="flex items-start gap-3">
          <Logo className="w-7 h-7 text-accent shrink-0" />
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-semibold text-ink">{t('ACTIVATE_PRO')}</h2>
            <p className={cx('text-xs mt-0.5', isExhausted ? 'text-err font-semibold' : 'text-ink2')}>
              {isExhausted ? t('TRIAL_EXHAUSTED') : t('TRIAL_DOWNLOADS_LEFT').replace('{count}', String(remainingDownloads))}
            </p>
          </div>
          <IconButton label={t('DETAIL_CLOSE_SHORT')} onClick={onClose} className="-mt-1 -mr-1"><X /></IconButton>
        </div>

        {isExhausted && <p className="text-xs text-ink2">{t('TRIAL_EXHAUSTED_DESC')}</p>}

        <form onSubmit={handleVerify} className="space-y-2">
          <label htmlFor="license-key" className="flex items-center gap-1.5 text-xs font-semibold text-ink2">
            <KeyRound className="w-3.5 h-3.5" /> {t('LICENSE_KEY')}
          </label>
          <div className="flex gap-2">
            <input
              id="license-key"
              type="text"
              value={key}
              onChange={event => setKey(event.target.value)}
              placeholder={t('LICENSE_PLACEHOLDER')}
              spellCheck={false}
              autoFocus
              className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-panel border border-line text-[13px] font-mono text-ink placeholder:text-ink3 placeholder:font-sans focus:outline-none focus:border-accent"
            />
            <Button type="submit" variant="primary" className="h-9" disabled={!key.trim() || loading}>
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {t('VERIFY')}
            </Button>
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-xs font-semibold text-err">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" /> {error}
            </p>
          )}
        </form>

        <div className="pt-3 border-t border-line">
          <p className="text-xs text-ink2 mb-2">{t('BUY_UNLIMITED_LICENSE')}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => handleBuy('pro')}>PRO <ExternalLink className="w-3.5 h-3.5" /></Button>
            <Button onClick={() => handleBuy('elite')}>ELITE <ExternalLink className="w-3.5 h-3.5" /></Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
