import { useEffect, useState } from 'react';
import { Server, KeySquare, Cloud, CheckCircle2, Globe, Gauge } from 'lucide-react';
import { Language, Translator } from '../App';
import { AppSettings } from '../types';

interface SettingsProps {
  language: Language;
  setLanguage: (lang: Language) => void;
  settings: AppSettings | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings | undefined>;
  t: Translator;
  outputFolder: string;
  setOutputFolder: (folder: string) => void;
  defaultFolder: string;
  appUpdate?: any;
  setAppUpdate?: any;
  appVersion?: string;
}

function DownloadNetworkSettings({ settings, onUpdateSettings, t }: Pick<SettingsProps, 'settings' | 'onUpdateSettings' | 't'>) {
  const [speedDraft, setSpeedDraft] = useState('');
  const [proxyDraft, setProxyDraft] = useState('');
  const [proxyRejected, setProxyRejected] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setSpeedDraft(String(settings.speedLimitKBps));
    setProxyDraft(settings.proxy);
  }, [settings]);

  if (!settings) return null;

  const saveProxy = async () => {
    const proxy = proxyDraft.trim();
    if (proxy === settings.proxy) return;
    const saved = await onUpdateSettings({ proxy });
    // The main process ignores malformed proxies and keeps the previous value.
    setProxyRejected(Boolean(saved) && saved!.proxy !== proxy);
  };

  const inputClass = 'w-full bg-slate-50 border border-slate-300 rounded-xl py-2.5 px-4 text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all font-semibold text-sm';

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
      <div className="flex items-start gap-4 mb-5">
        <div className="p-3 bg-purple-50 rounded-xl border border-purple-100">
          <Gauge className="w-6 h-6 text-purple-600" />
        </div>
        <div className="flex-1">
          <h3 className="text-lg font-bold text-slate-900">{t('DOWNLOADS_NETWORK_TITLE')}</h3>
          <p className="text-sm text-slate-500 font-medium">{t('DOWNLOADS_NETWORK_DESC')}</p>
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-3">
        <label className="block">
          <span className="text-sm font-bold text-slate-800">{t('MAX_CONCURRENT_LABEL')} : {settings.maxConcurrent}</span>
          <input
            type="range"
            min={1}
            max={10}
            value={settings.maxConcurrent}
            onChange={(e) => onUpdateSettings({ maxConcurrent: Number(e.target.value) })}
            className="w-full mt-3 accent-indigo-600 cursor-pointer"
          />
          <span className="text-xs text-slate-500">{t('MAX_CONCURRENT_HINT')}</span>
        </label>

        <label className="block">
          <span className="text-sm font-bold text-slate-800">{t('SPEED_LIMIT_LABEL')}</span>
          <input
            type="number"
            min={0}
            step={100}
            inputMode="numeric"
            value={speedDraft}
            onChange={(e) => setSpeedDraft(e.target.value)}
            onBlur={() => onUpdateSettings({ speedLimitKBps: Number(speedDraft) || 0 })}
            className={`${inputClass} mt-2`}
          />
          <span className="text-xs text-slate-500">{t('SPEED_LIMIT_HINT')}</span>
        </label>

        <label className="block">
          <span className="text-sm font-bold text-slate-800">{t('PROXY_LABEL')}</span>
          <input
            type="text"
            placeholder="socks5://127.0.0.1:1080"
            value={proxyDraft}
            onChange={(e) => { setProxyDraft(e.target.value); setProxyRejected(false); }}
            onBlur={saveProxy}
            aria-invalid={proxyRejected}
            className={`${inputClass} mt-2 ${proxyRejected ? 'border-red-400' : ''}`}
          />
          <span className={`text-xs ${proxyRejected ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
            {proxyRejected ? t('PROXY_INVALID') : t('PROXY_HINT')}
          </span>
        </label>
      </div>
    </div>
  );
}

export default function Settings({ language, setLanguage, settings, onUpdateSettings, t, outputFolder, setOutputFolder, defaultFolder, appUpdate, setAppUpdate, appVersion = '1.2.0' }: SettingsProps) {
  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500 pb-20">
      
      {/* Language & Localisation */}
      <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
        <div className="flex items-start gap-4 mb-4">
          <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-100">
            <Globe className="w-6 h-6 text-indigo-600" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold text-slate-900">{t('LANGUAGE')}</h3>
            <p className="text-sm text-slate-500 font-medium">{t('LANGUAGE_DESC')}</p>
          </div>
        </div>
        <div className="mt-4 max-w-xs">
           <select 
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl py-3 px-4 text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all font-extrabold appearance-none hover:border-indigo-400 shadow-sm cursor-pointer"
           >
              <option value="en">🇬🇧 English</option>
              <option value="fr">🇫🇷 Français</option>
           </select>
        </div>
      </div>

      {/* Download Folder */}
      <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
        <div className="flex items-start gap-4 mb-4">
          <div className="p-3 bg-green-50 rounded-xl border border-green-100">
            <Cloud className="w-6 h-6 text-green-600" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold text-slate-900">{t('DOWNLOAD_FOLDER_TITLE') || 'Dossier de destination'}</h3>
            <p className="text-sm text-slate-500 font-medium">{t('DOWNLOAD_FOLDER_DESC') || 'Choisissez où enregistrer les vidéos et les lives'}</p>
          </div>
        </div>
        <div className="flex gap-4 items-center">
          <input 
            type="text" 
            readOnly 
            value={outputFolder || defaultFolder} 
            className="flex-1 bg-slate-50 border border-slate-300 rounded-xl py-3 px-4 text-slate-900 focus:outline-none transition-all font-medium text-sm"
          />
          <button 
            onClick={async () => {
               const folder = await window.electronAPI?.selectFolder();
               if (folder) {
                  setOutputFolder(folder);
                  localStorage.setItem('customOutputFolder', folder);
               }
            }}
            className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold shadow-md shadow-indigo-600/20 transition-all cursor-pointer"
          >
            {t('BROWSE') || 'Parcourir...'}
          </button>
        </div>
      </div>

      {/* Cloud Integration */}
      <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
        <div className="flex items-start gap-4 mb-4">
          <div className="p-3 bg-blue-50 rounded-xl border border-blue-100">
            <Cloud className="w-6 h-6 text-blue-600" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold text-slate-900">{t('CLOUD_SYNC_TITLE')}</h3>
            <p className="text-sm text-slate-500 font-medium">{t('CLOUD_SYNC_DESC')}</p>
          </div>
        </div>
        <div className="flex gap-4">
          <button disabled className="px-4 py-2 bg-slate-100 text-slate-400 rounded-xl text-sm border border-slate-200 font-bold opacity-60 cursor-not-allowed">
            {t('LINK_GDRIVE')}
          </button>
          <button disabled className="px-4 py-2 bg-slate-100 text-slate-400 rounded-xl text-sm border border-slate-200 font-bold opacity-60 cursor-not-allowed">
            {t('LINK_DROPBOX')}
          </button>
        </div>
      </div>

      {/* Cookies & Auth */}
      <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
        <div className="flex items-start gap-4 mb-4">
          <div className="p-3 bg-cyan-50 rounded-xl border border-cyan-100">
            <KeySquare className="w-6 h-6 text-cyan-600" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold text-slate-900">{t('COOKIES_AUTH_TITLE')}</h3>
            <p className="text-sm text-slate-500 font-medium">{t('COOKIES_AUTH_DESC')}</p>
          </div>
        </div>
        <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-2">
            <p className="text-sm font-bold text-slate-800">{t('COOKIES_FLOW_TITLE')}</p>
            <ol className="text-sm text-slate-600 font-medium list-decimal pl-5 space-y-1">
               <li>{t('COOKIES_FLOW_1')}</li>
               <li>{t('COOKIES_FLOW_2')}</li>
               <li>{t('COOKIES_FLOW_3')}</li>
            </ol>
            <div className="mt-4 flex items-center text-emerald-700 text-sm font-bold gap-2">
               <CheckCircle2 className="w-4 h-4 text-emerald-600" /> {t('COOKIES_FLOW_PERM')}
            </div>
        </div>
      </div>

      {/* Downloads & network */}
      <DownloadNetworkSettings settings={settings} onUpdateSettings={onUpdateSettings} t={t} />

      {/* App Version & Updates */}
      <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
        <div className="flex items-start gap-4 mb-4">
          <div className="p-3 bg-cyan-50 rounded-xl border border-cyan-100">
            <Server className="w-6 h-6 text-cyan-600" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold text-slate-900">À propos de l'application</h3>
            <p className="text-sm text-slate-500 font-medium">Version actuelle de Live & VOD Downloader</p>
          </div>
        </div>
        <div className="flex items-center justify-between bg-slate-50 p-4 rounded-xl border border-slate-200">
          <div>
            <div className="text-sm font-extrabold text-slate-900">Live & VOD Downloader</div>
            <div className="text-xs text-slate-500 font-medium mb-1">Version {appVersion} (Build 64-bit)</div>
          </div>
          <button 
            onClick={() => {
              if (setAppUpdate) {
                 setAppUpdate((prev: any) => ({ ...prev, notAvailable: false, rateLimited: false }));
              }
              (window.electronAPI as any)?.checkAppUpdate?.(true);
            }}
            disabled={appUpdate?.notAvailable || appUpdate?.rateLimited}
            className={`px-4 py-2 rounded-xl text-xs font-bold shadow-md transition-all cursor-pointer ${
              appUpdate?.rateLimited
                ? 'bg-amber-500 text-white shadow-amber-500/20 cursor-default'
                : appUpdate?.notAvailable 
                ? 'bg-emerald-500 text-white shadow-emerald-500/20 cursor-default'
                : 'bg-cyan-600 hover:bg-cyan-700 text-white shadow-cyan-600/20'
            }`}
          >
            {appUpdate?.rateLimited ? 'Trop de requêtes ⏱️' : appUpdate?.notAvailable ? 'À jour ✅' : 'Vérifier les mises à jour'}
          </button>
        </div>
      </div>

    </div>
  );
}
