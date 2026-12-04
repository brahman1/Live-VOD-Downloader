import { DownloadCloud, ShieldAlert, X } from "lucide-react";
import { Translator } from "../App";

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
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in" role="dialog" aria-modal="true" aria-labelledby="intercept-title">
      <div className="bg-white w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200">
        <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-6 flex items-center gap-4 relative">
          <button
            onClick={onClose}
            aria-label={t('DISMISS')}
            className="absolute top-4 right-4 text-white/70 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center shrink-0">
            <DownloadCloud className="w-6 h-6 text-white" />
          </div>
          <div>
            <h2 id="intercept-title" className="text-xl font-bold text-white">{t('INTERCEPT_TITLE')}</h2>
            <p className="text-indigo-100 text-sm mt-0.5">{t('INTERCEPT_SUBTITLE')}</p>
          </div>
        </div>

        <div className="p-6">
          <div className="bg-indigo-50 text-indigo-900 p-4 rounded-xl border border-indigo-100 flex gap-3 text-sm mb-6">
            <ShieldAlert className="w-5 h-5 shrink-0 text-indigo-500" />
            <p>{direct ? t('INTERCEPT_DIRECT_HINT') : t('INTERCEPT_PAGE_HINT')}</p>
          </div>

          <div className="space-y-4 mb-6">
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">{direct ? t('INTERCEPT_STREAM') : t('INTERCEPT_PAGE')}</label>
              <div className="bg-slate-50 px-3 py-2 rounded-lg text-sm text-slate-700 truncate border border-slate-200" title={shownUrl}>
                {shownUrl}
              </div>
            </div>

            <div className="flex gap-4">
              <div className="flex-1">
                <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">{t('INTERCEPT_KIND')}</label>
                <div className="bg-slate-50 px-3 py-2 rounded-lg text-sm font-medium text-slate-700 border border-slate-200">
                  {kind}
                </div>
              </div>
              <div className="flex-1">
                <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">{t('INTERCEPT_COOKIES')}</label>
                <div className="bg-emerald-50 px-3 py-2 rounded-lg text-sm font-medium text-emerald-700 border border-emerald-200 flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  {data.cookies ? t('INTERCEPT_COOKIES_YES') : t('INTERCEPT_COOKIES_NO')}
                </div>
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 py-3 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors"
            >
              {t('INTERCEPT_IGNORE')}
            </button>
            <button
              onClick={() => {
                onDownload(data);
                onClose();
              }}
              className="flex-1 py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-indigo-200 transition-all active:scale-[0.98]"
            >
              {t('INTERCEPT_DOWNLOAD')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
