import { useEffect, useState } from 'react';
import { Server, KeySquare, Cloud, CheckCircle2, Globe, Gauge, CalendarClock, Puzzle, ListChecks, Trash2, FolderOpen, Plus, UserCheck } from 'lucide-react';
import { Language, Translator } from '../App';
import { AppSettings, BridgeStatus, SiteRule, AccountStatus } from '../types';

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

      <div className="grid gap-5 md:grid-cols-3 mt-6 pt-5 border-t border-slate-200">
        <label className="block md:col-span-2">
          <span className="text-sm font-bold text-slate-800">{t('OUTPUT_FORMAT')}</span>
          <select
            value={settings.outputProfile}
            onChange={(e) => onUpdateSettings({ outputProfile: e.target.value as AppSettings['outputProfile'] })}
            className={`${inputClass} mt-2 cursor-pointer`}
          >
            <option value="best">{t('PROFILE_best')}</option>
            <option value="twitch">{t('PROFILE_twitch')}</option>
          </select>
          <span className="text-xs text-slate-500">{t('OUTPUT_FORMAT_HINT')}</span>
        </label>
        <label className="block">
          <span className="text-sm font-bold text-slate-800">{t('TWITCH_BITRATE_LABEL')} : {settings.twitchBitrateKbps} kb/s</span>
          <input
            type="range"
            min={1500}
            max={6000}
            step={250}
            value={settings.twitchBitrateKbps}
            onChange={(e) => onUpdateSettings({ twitchBitrateKbps: Number(e.target.value) })}
            className="w-full mt-3 accent-indigo-600 cursor-pointer"
          />
          <span className="text-xs text-slate-500">{t('TWITCH_BITRATE_HINT')}</span>
        </label>
      </div>
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
      <span>
        <span className="block text-sm font-bold text-slate-800">{label}</span>
        <span className="block text-xs text-slate-500">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 w-5 h-5 accent-indigo-600 cursor-pointer shrink-0"
      />
    </label>
  );
}

function AutomationSettings({ settings, onUpdateSettings, t }: Pick<SettingsProps, 'settings' | 'onUpdateSettings' | 't'>) {
  if (!settings) return null;
  const inputClass = 'bg-slate-50 border border-slate-300 rounded-xl py-2 px-3 text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-semibold text-sm disabled:opacity-50';

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
      <div className="flex items-start gap-4 mb-2">
        <div className="p-3 bg-amber-50 rounded-xl border border-amber-100">
          <CalendarClock className="w-6 h-6 text-amber-600" />
        </div>
        <div className="flex-1">
          <h3 className="text-lg font-bold text-slate-900">{t('AUTOMATION_TITLE')}</h3>
          <p className="text-sm text-slate-500 font-medium">{t('AUTOMATION_DESC')}</p>
        </div>
      </div>

      <div className="divide-y divide-slate-100">
        <Toggle label={t('ORGANIZE_BY_CATEGORY')} hint={t('ORGANIZE_BY_CATEGORY_HINT')} checked={settings.organizeByCategory} onChange={(v) => onUpdateSettings({ organizeByCategory: v })} />
        <Toggle label={t('CLIPBOARD_MONITOR')} hint={t('CLIPBOARD_MONITOR_HINT')} checked={settings.clipboardMonitor} onChange={(v) => onUpdateSettings({ clipboardMonitor: v })} />
        <Toggle label={t('NOTIFICATIONS')} hint={t('NOTIFICATIONS_HINT')} checked={settings.notifications} onChange={(v) => onUpdateSettings({ notifications: v })} />
        <Toggle label={t('CLOSE_TO_TRAY')} hint={t('CLOSE_TO_TRAY_HINT')} checked={settings.closeToTray} onChange={(v) => onUpdateSettings({ closeToTray: v })} />
        <Toggle label={t('LAUNCH_AT_STARTUP')} hint={t('LAUNCH_AT_STARTUP_HINT')} checked={settings.launchAtStartup} onChange={(v) => onUpdateSettings({ launchAtStartup: v })} />
        <Toggle label={t('SCHEDULE_ENABLED')} hint={t('SCHEDULE_ENABLED_HINT')} checked={settings.scheduleEnabled} onChange={(v) => onUpdateSettings({ scheduleEnabled: v })} />

        <div className="flex flex-wrap items-center gap-4 py-3">
          <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
            {t('SCHEDULE_START')}
            <input type="time" value={settings.scheduleStart} disabled={!settings.scheduleEnabled}
              onChange={(e) => e.target.value && onUpdateSettings({ scheduleStart: e.target.value })} className={inputClass} />
          </label>
          <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
            {t('SCHEDULE_STOP')}
            <input type="time" value={settings.scheduleStop} disabled={!settings.scheduleEnabled}
              onChange={(e) => e.target.value && onUpdateSettings({ scheduleStop: e.target.value })} className={inputClass} />
          </label>
        </div>

        <label className="flex flex-wrap items-center justify-between gap-4 py-3">
          <span>
            <span className="block text-sm font-bold text-slate-800">{t('AFTER_DONE')}</span>
            <span className="block text-xs text-slate-500">{t('AFTER_DONE_HINT')}</span>
          </span>
          <select
            value={settings.afterDone}
            onChange={(e) => onUpdateSettings({ afterDone: e.target.value as 'none' | 'sleep' | 'shutdown' })}
            className={`${inputClass} cursor-pointer`}
          >
            <option value="none">{t('AFTER_DONE_NONE')}</option>
            <option value="sleep">{t('AFTER_DONE_SLEEP')}</option>
            <option value="shutdown">{t('AFTER_DONE_SHUTDOWN')}</option>
          </select>
        </label>
      </div>
    </div>
  );
}

const RULE_BROWSERS = ['chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi'];

/** Per-site rules: download folder, connections per file, browser cookies. */
function SiteRulesSettings({ settings, onUpdateSettings, t }: Pick<SettingsProps, 'settings' | 'onUpdateSettings' | 't'>) {
  const [domain, setDomain] = useState('');
  const [rejected, setRejected] = useState(false);
  if (!settings) return null;
  const rules = settings.siteRules || [];
  const save = (next: SiteRule[]) => onUpdateSettings({ siteRules: next });
  const update = (index: number, patch: Partial<SiteRule>) => save(rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));

  const add = async () => {
    const value = domain.trim();
    if (!value) return;
    const saved = await save([...rules, { domain: value, folder: '', connections: 0, cookieBrowser: '' }]);
    // The main process drops invalid or duplicate domains.
    const added = Boolean(saved) && saved!.siteRules.length > rules.length;
    setRejected(!added);
    if (added) setDomain('');
  };
  const chooseFolder = async (index: number) => {
    const folder = await window.electronAPI?.selectFolder?.();
    if (folder) update(index, { folder });
  };
  const selectClass = 'bg-slate-50 border border-slate-300 rounded-lg py-1.5 px-2 text-xs font-semibold text-slate-800';

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
      <div className="flex items-start gap-4 mb-4">
        <div className="p-3 bg-teal-50 rounded-xl border border-teal-100">
          <ListChecks className="w-6 h-6 text-teal-600" />
        </div>
        <div className="flex-1">
          <h3 className="text-lg font-bold text-slate-900">{t('RULES_TITLE')}</h3>
          <p className="text-sm text-slate-500 font-medium">{t('RULES_DESC')}</p>
        </div>
      </div>

      {rules.length > 0 && (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl mb-4">
          {rules.map((rule, index) => (
            <li key={rule.domain} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span className="font-bold text-sm text-slate-900 min-w-[140px]">{rule.domain}</span>
              <button onClick={() => chooseFolder(index)} title={rule.folder || t('RULES_DEFAULT_FOLDER')}
                className="flex items-center gap-1.5 max-w-[220px] text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded-lg py-1.5 px-2 cursor-pointer hover:bg-slate-100">
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{rule.folder || t('RULES_DEFAULT_FOLDER')}</span>
              </button>
              {rule.folder && (
                <button onClick={() => update(index, { folder: '' })} className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer">{t('RULES_RESET_FOLDER')}</button>
              )}
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                {t('CONNECTIONS')}
                <select value={rule.connections} onChange={(e) => update(index, { connections: Number(e.target.value) })} className={selectClass}>
                  <option value={0}>{t('RULES_AUTO')}</option>
                  {[1, 2, 4, 8, 16].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                {t('RULES_COOKIES')}
                <select value={rule.cookieBrowser} onChange={(e) => update(index, { cookieBrowser: e.target.value })} className={selectClass}>
                  <option value="">{t('RULES_NO_COOKIES')}</option>
                  {RULE_BROWSERS.map(b => <option key={b} value={b}>{b.charAt(0).toUpperCase() + b.slice(1)}</option>)}
                </select>
              </label>
              <button onClick={() => save(rules.filter((_, i) => i !== index))} aria-label={t('REMOVE_BTN')} title={t('REMOVE_BTN')}
                className="ml-auto p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer">
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-3">
        <input
          value={domain}
          onChange={(e) => { setDomain(e.target.value); setRejected(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
          placeholder="example.com"
          aria-label={t('RULES_DOMAIN')}
          className="flex-1 min-w-[200px] bg-slate-50 border border-slate-300 rounded-xl py-2 px-3 text-sm font-semibold focus:outline-none focus:border-indigo-500"
        />
        <button onClick={add} disabled={!domain.trim()}
          className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black cursor-pointer">
          <Plus className="w-4 h-4" /> {t('RULES_ADD')}
        </button>
      </div>
      {rejected && <p role="alert" className="text-xs font-bold text-rose-600 mt-2">{t('RULES_INVALID')}</p>}
    </div>
  );
}

/** Pairs the browser extension with a one-time code; the extension then holds a token. */
function BrowserExtensionSettings({ t }: Pick<SettingsProps, 't'>) {
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());

  const refresh = () => window.electronAPI?.getBridgeStatus?.().then(setStatus).catch(() => {});
  useEffect(() => { refresh(); }, []);

  // While a code is shown: count down, and watch for the extension pairing with it.
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      window.electronAPI?.getBridgeStatus?.().then((next) => {
        setStatus(next);
        if (next.paired && !status?.paired) setPairing(null);
      }).catch(() => {});
      if (Date.now() > pairing.expiresAt) setPairing(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [pairing, status?.paired]);

  const generate = async () => {
    const code = await window.electronAPI?.createPairingCode?.();
    if (code) {
      setNow(Date.now());
      setPairing(code);
    }
  };
  const revoke = async () => {
    const next = await window.electronAPI?.revokeBridge?.();
    if (next) setStatus(next);
    setPairing(null);
  };
  const secondsLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000)) : 0;

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
      <div className="flex items-start gap-4 mb-4">
        <div className="p-3 bg-violet-50 rounded-xl border border-violet-100">
          <Puzzle className="w-6 h-6 text-violet-600" />
        </div>
        <div className="flex-1">
          <h3 className="text-lg font-bold text-slate-900">{t('BRIDGE_TITLE')}</h3>
          <p className="text-sm text-slate-500 font-medium">{t('BRIDGE_DESC')}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-4" role="status">
        <span className={`px-3 py-1 rounded-lg text-xs font-bold border ${status?.port ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
          {status?.port ? t('BRIDGE_LISTENING').replace('{port}', String(status.port)) : t('BRIDGE_OFF')}
        </span>
        <span className={`px-3 py-1 rounded-lg text-xs font-bold border ${status?.paired ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>
          {status?.paired ? t('BRIDGE_PAIRED') : t('BRIDGE_NOT_PAIRED')}
        </span>
      </div>

      {pairing ? (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-4">
          <span className="text-3xl font-black tracking-[0.3em] text-slate-900 font-mono select-all" aria-label={t('BRIDGE_CODE')}>{pairing.code}</span>
          <span className="text-sm text-slate-600 font-medium">
            {t('BRIDGE_CODE_HINT').replace('{s}', String(secondsLeft))}
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <button
            onClick={generate}
            disabled={!status?.port}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black cursor-pointer"
          >
            {status?.paired ? t('BRIDGE_PAIR_ANOTHER') : t('BRIDGE_GENERATE')}
          </button>
          {status?.paired && (
            <button onClick={revoke} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold border border-slate-300 cursor-pointer">
              {t('BRIDGE_REVOKE')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Accounts signed in from the app: used by yt-dlp for sub-only, members-only and age-gated videos. */
function AccountsSettings({ t }: Pick<SettingsProps, 't'>) {
  const [accounts, setAccounts] = useState<AccountStatus[]>([]);
  const [busy, setBusy] = useState<AccountStatus['site'] | null>(null);

  useEffect(() => { window.electronAPI?.getAccounts?.().then(setAccounts).catch(() => {}); }, []);

  const signIn = async (site: AccountStatus['site']) => {
    setBusy(site);
    try {
      const result = await window.electronAPI.signInAccount(site);
      setAccounts(result.accounts);
    } finally {
      setBusy(null);
    }
  };
  const signOut = async (site: AccountStatus['site']) => {
    setAccounts(await window.electronAPI.signOutAccount(site));
  };

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-2xl shadow-sm">
      <div className="flex items-start gap-4 mb-4">
        <div className="p-3 bg-violet-50 rounded-xl border border-violet-100">
          <UserCheck className="w-6 h-6 text-violet-600" />
        </div>
        <div className="flex-1">
          <h3 className="text-lg font-bold text-slate-900">{t('ACCOUNTS_TITLE')}</h3>
          <p className="text-sm text-slate-500 font-medium">{t('ACCOUNTS_DESC')}</p>
        </div>
      </div>
      <div className="space-y-3">
        {accounts.map(entry => (
          <div key={entry.site} className="flex flex-wrap items-center gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
            <span className="font-bold text-slate-900 w-24">{entry.label}</span>
            <span role="status" className={`px-3 py-1 rounded-lg text-xs font-bold border ${entry.signedIn ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
              {entry.signedIn
                ? (entry.account ? t('ACCOUNT_SIGNED_IN_AS').replace('{account}', entry.account) : t('ACCOUNT_SIGNED_IN'))
                : t('ACCOUNT_SIGNED_OUT')}
            </span>
            <div className="flex-1" />
            {busy === entry.site && <span className="text-xs text-slate-500">{t('SIGN_IN_WAITING')}</span>}
            {entry.signedIn ? (
              <button onClick={() => signOut(entry.site)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold border border-slate-300 cursor-pointer">
                {t('ACCOUNT_SIGN_OUT')}
              </button>
            ) : (
              <button onClick={() => signIn(entry.site)} disabled={busy !== null} className="px-4 py-2 bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white rounded-xl text-sm font-black cursor-pointer">
                {t('SIGN_IN_TO').replace('{site}', entry.label)}
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500 mt-3">{t('ACCOUNTS_PRIVACY')}</p>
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
            <h3 className="text-lg font-bold text-slate-900">{t('DOWNLOAD_FOLDER_TITLE')}</h3>
            <p className="text-sm text-slate-500 font-medium">{t('DOWNLOAD_FOLDER_DESC')}</p>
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
            {t('BROWSE')}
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

      {/* Organisation & automation */}
      <AutomationSettings settings={settings} onUpdateSettings={onUpdateSettings} t={t} />

      <SiteRulesSettings settings={settings} onUpdateSettings={onUpdateSettings} t={t} />

      <AccountsSettings t={t} />

      <BrowserExtensionSettings t={t} />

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
            {appUpdate?.rateLimited ? t('UPDATE_RATE_LIMITED') : appUpdate?.notAvailable ? t('UPDATE_UP_TO_DATE') : t('UPDATE_CHECK')}
          </button>
        </div>
      </div>

    </div>
  );
}
