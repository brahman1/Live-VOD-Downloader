import React, { useState } from 'react';
import { trialText } from '../plan';
import { KeyRound, ExternalLink, Loader2, AlertCircle, X, CheckCircle2 } from 'lucide-react';
import { Translator } from '../App';
import { Button, Dialog, IconButton, Logo } from './ui';

interface Props {
  t: Translator;
  onClose: () => void;
  onSuccess: (status: string) => void;
  status: string;
  trialDaysLeft: number;
}

export default function LicenseModal({ t, onClose, onSuccess, status, trialDaysLeft }: Props) {
  const [key, setKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');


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

  // Frees this PC's place on the licence, to use the key on another one.
  const handleRelease = async () => {
    setLoading(true);
    setError('');
    const result = await (window as any).electronAPI?.releaseLicense?.();
    setLoading(false);
    if (result?.success) onClose();
    else setError(t('ERR_LICENSE_OFFLINE'));
  };

  // With a licence on this PC, the window shows it instead of asking for a key.
  const licensed = status === 'PRO' || status === 'ELITE';
  const errorLine = error && (
    <p role="alert" className="flex items-start gap-1.5 text-xs font-semibold text-err">
      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" /> {error}
    </p>
  );

  const handleBuy = () => {
    const api = (window as any).electronAPI;
    if (api && api.buyLicense) {
      api.buyLicense();
    }
  };

  return (
    <Dialog title={licensed ? t('LICENSE_YOURS') : t('ACTIVATE_PRO')} onClose={onClose} width="max-w-md">
      <div className="p-4 space-y-4">
        <div className="flex items-start gap-3">
          <Logo className="w-7 h-7 text-accent shrink-0" />
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-semibold text-ink">{licensed ? t('LICENSE_YOURS') : t('ACTIVATE_PRO')}</h2>
            <p className="text-xs mt-0.5 text-ink2">
              {t('YOUR_PLAN')}{' '}
              <span className="font-semibold text-ink">
                {status === 'TRIAL' ? `${t('PLAN_TRIAL')} · ${trialText(t, trialDaysLeft)}` : status === 'FREE' ? t('PLAN_FREE') : t(`VERSION_${status}`)}
              </span>
            </p>
          </div>
          <IconButton label={t('DETAIL_CLOSE_SHORT')} onClick={onClose} className="-mt-1 -mr-1"><X /></IconButton>
        </div>

        {licensed ? (
          <div role="status" className="flex items-start gap-2.5 p-3 rounded-lg border border-ok/30 bg-ok/10">
            <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-px" />
            <div className="text-xs">
              <p className="font-semibold text-ink">{t('LICENSE_ACTIVE_HERE').replace('{plan}', t(`VERSION_${status}`))}</p>
              <p className="mt-0.5 text-ink2">{t('PLAN_PRO_DESC')}</p>
            </div>
          </div>
        ) : (
        <>
        {status === 'FREE' && <p className="text-xs text-ink2">{t('TRIAL_OVER')}</p>}
        <dl className="text-xs space-y-1.5">
          <div><dt className="font-semibold text-ink">{t('PLAN_FREE')}</dt><dd className="text-ink2">{t('PLAN_FREE_DESC')}</dd></div>
          <div><dt className="font-semibold text-ink">{t('PLAN_PRO')}</dt><dd className="text-ink2">{t('PLAN_PRO_DESC')}</dd></div>
        </dl>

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
          {errorLine}
        </form>
        </>
        )}

        <div className="pt-3 border-t border-line space-y-2">
          {licensed && errorLine}
          {licensed
            ? <Button className="w-full" onClick={handleRelease} disabled={loading} title={t('LICENSE_RELEASE_HINT')}>{t('LICENSE_RELEASE')}</Button>
            : <Button className="w-full" onClick={handleBuy}>{t('BUY_PRO')} <ExternalLink className="w-3.5 h-3.5" /></Button>}
        </div>
      </div>
    </Dialog>
  );
}
