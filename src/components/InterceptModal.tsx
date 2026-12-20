import { DownloadCloud, ShieldAlert, X } from "lucide-react";
import { Translator } from "../App";
import { Button, Dialog, IconButton } from './ui';

type InterceptedStream = {
  url: string;
  pageUrl?: string;
  mode?: 'page' | 'direct';
  cookies: string;
  headers?: Record<string, string>;
  isLive: boolean;
};

interface InterceptModalProps {
  data: InterceptedStream | null;
  onClose: () => void;
  onDownload: (data: InterceptedStream) => void;
  t: Translator;
}

/** A stream or video page sent by the browser extension, confirmed by the user. */
export default function InterceptModal({ data, onClose, onDownload, t }: InterceptModalProps) {
  if (!data) return null;
  const direct = data.mode === 'direct';
  const shownUrl = direct ? data.url : (data.pageUrl || data.url);
  const kind = direct
    ? (data.isLive ? t('INTERCEPT_KIND_DIRECT_LIVE') : t('INTERCEPT_KIND_DIRECT_VOD'))
    : (data.isLive ? t('INTERCEPT_KIND_PAGE_LIVE') : t('INTERCEPT_KIND_PAGE_VOD'));

  return (
    <Dialog title={t('INTERCEPT_TITLE')} onClose={onClose} width="max-w-lg">
      <div className="p-4 space-y-3">
        <div className="flex items-start gap-3">
          <DownloadCloud className="w-5 h-5 text-accent shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-semibold text-ink">{t('INTERCEPT_TITLE')}</h2>
            <p className="text-xs text-ink2 mt-0.5">{t('INTERCEPT_SUBTITLE')}</p>
          </div>
          <IconButton label={t('DISMISS')} onClick={onClose} className="-mt-1 -mr-1"><X /></IconButton>
        </div>

        <p className="flex gap-2 text-xs text-ink2"><ShieldAlert className="w-4 h-4 shrink-0 text-accent" />{direct ? t('INTERCEPT_DIRECT_HINT') : t('INTERCEPT_PAGE_HINT')}</p>

        <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs rounded-lg border border-line bg-panel p-3">
          <dt className="text-ink3">{direct ? t('INTERCEPT_STREAM') : t('INTERCEPT_PAGE')}</dt>
          <dd className="text-ink truncate selectable" title={shownUrl}>{shownUrl}</dd>
          <dt className="text-ink3">{t('INTERCEPT_KIND')}</dt>
          <dd className="text-ink">{kind}</dd>
          <dt className="text-ink3">{t('INTERCEPT_COOKIES')}</dt>
          <dd className="text-ink">{data.cookies ? t('INTERCEPT_COOKIES_YES') : t('INTERCEPT_COOKIES_NO')}</dd>
        </dl>

        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onClose}>{t('INTERCEPT_IGNORE')}</Button>
          <Button variant="primary" onClick={() => { onDownload(data); onClose(); }}>{t('INTERCEPT_DOWNLOAD')}</Button>
        </div>
      </div>
    </Dialog>
  );
}
