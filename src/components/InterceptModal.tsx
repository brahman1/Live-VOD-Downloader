
import { DownloadCloud, ShieldAlert, X } from "lucide-react";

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
}

export default function InterceptModal({ data, onClose, onDownload }: InterceptModalProps) {
  if (!data) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in">
      <div className="bg-white w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200">
        <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-6 flex items-center gap-4 relative">
          <button 
            onClick={onClose}
            className="absolute top-4 right-4 text-white/70 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center shrink-0">
            <DownloadCloud className="w-6 h-6 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">Flux Vidéo Détecté !</h2>
            <p className="text-indigo-100 text-sm mt-0.5">IDM Bridge (Extension Navigateur)</p>
          </div>
        </div>

        <div className="p-6">
          <div className="bg-indigo-50 text-indigo-900 p-4 rounded-xl border border-indigo-100 flex gap-3 text-sm mb-6">
            <ShieldAlert className="w-5 h-5 shrink-0 text-indigo-500" />
            <p>{data.mode === 'direct'
              ? 'Flux direct choisi dans l’extension. Il sera utilisé uniquement après votre confirmation.'
              : 'La page vidéo sera transmise à yt-dlp, qui choisira le meilleur flux pour la plateforme.'}</p>
          </div>

          <div className="space-y-4 mb-6">
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">{data.mode === 'direct' ? 'Flux intercepté' : 'Page vidéo'}</label>
              <div className="bg-slate-50 px-3 py-2 rounded-lg text-sm text-slate-700 truncate border border-slate-200" title={data.mode === 'direct' ? data.url : (data.pageUrl || data.url)}>
                {data.mode === 'direct' ? data.url : (data.pageUrl || data.url)}
              </div>
            </div>
            
            <div className="flex gap-4">
              <div className="flex-1">
                <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Type de flux</label>
                <div className="bg-slate-50 px-3 py-2 rounded-lg text-sm font-medium text-slate-700 border border-slate-200">
                  {data.mode === 'direct' ? (data.isLive ? 'Flux direct live' : 'Flux direct VOD') : (data.isLive ? 'Live (yt-dlp)' : 'VOD (yt-dlp)')}
                </div>
              </div>
              <div className="flex-1">
                <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Cookies inclus</label>
                <div className="bg-emerald-50 px-3 py-2 rounded-lg text-sm font-medium text-emerald-700 border border-emerald-200 flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                  {data.cookies ? 'Oui' : 'Non requis / indisponible'}
                </div>
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 py-3 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors"
            >
              Ignorer
            </button>
            <button
              onClick={() => {
                onDownload(data);
                onClose();
              }}
              className="flex-1 py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-indigo-200 transition-all active:scale-[0.98]"
            >
              Télécharger
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

