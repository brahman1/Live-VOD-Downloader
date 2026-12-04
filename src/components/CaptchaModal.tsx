import { ShieldAlert, CheckCircle, X } from 'lucide-react';

interface CaptchaModalProps {
  isOpen: boolean;
  onClose: () => void;
  siteUrl: string;
}

export default function CaptchaModal({ isOpen, onClose, siteUrl }: CaptchaModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-300">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 flex flex-col gap-6 relative">
        <button 
          onClick={onClose}
          className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800">Vérification de Sécurité</h3>
            <p className="text-sm text-slate-500">Le site nécessite une validation humaine (Captcha)</p>
          </div>
        </div>

        <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-4 text-sm text-amber-900 leading-relaxed">
          <p>
            Une sécurité (Cloudflare ou TikTok) a été détectée sur <span className="font-semibold">{siteUrl}</span>. 
            La session Chromium intégrée a été ouverte pour enregistrer le jeton de sécurité.
          </p>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
          >
            Fermer
          </button>
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl font-semibold bg-gradient-to-r from-cyan-600 to-cyan-500 text-white shadow-lg shadow-cyan-500/25 hover:opacity-95 transition-all flex items-center gap-2"
          >
            <CheckCircle className="w-4 h-4" />
            C'est validé !
          </button>
        </div>
      </div>
    </div>
  );
}
