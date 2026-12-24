import { ReactNode, useEffect, useState } from 'react';
import { FolderOpen, Loader2, Plus, Trash2 } from 'lucide-react';
import { Language, Translator } from '../App';
import { AppSettings, BridgeStatus, SiteRule, AccountStatus } from '../types';
import { APP_NAME, Button, IconButton, Segmented, Tag, cx } from './ui';

interface SettingsProps {
  language: Language;
  setLanguage: (lang: Language) => void;
  settings: AppSettings | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings | undefined>;
  t: Translator;
  outputFolder: string;
  setOutputFolder: (folder: string) => void;
  defaultFolder: string;
  /** Free plan: some settings are capped or ignored. */
  isFree?: boolean;
  appUpdate?: any;
  setAppUpdate?: any;
  appVersion?: string;
  /** Opens the session's log, for a problem report. */
  onOpenLogs?: () => void;
}

type Part = Pick<SettingsProps, 'settings' | 'onUpdateSettings' | 't' | 'isFree'>;

const FIELD = 'h-8 px-2.5 rounded-lg bg-surface border border-line text-[13px] text-ink placeholder:text-ink3 focus:outline-none focus:border-accent disabled:opacity-50';

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-sm font-semibold text-ink">{title}</h2>
      {hint && <p className="text-xs text-ink2 mt-0.5">{hint}</p>}
      <div className="mt-2 rounded-xl border border-line bg-panel divide-y divide-line">{children}</div>
    </section>
  );
}

/** One setting: what it is on the left, its control on the right. */
function Row({ label, hint, error, children, stacked }: { label: string; hint?: string; error?: boolean; children: ReactNode; stacked?: boolean }) {
  return (
    <label className={cx('flex gap-x-6 gap-y-2 px-3.5 py-2.5', stacked ? 'flex-col' : 'items-center justify-between')}>
      <span className="min-w-0">
        <span className="block font-semibold text-ink">{label}</span>
        {hint && <span className={cx('block text-xs', error ? 'text-err font-semibold' : 'text-ink2')}>{hint}</span>}
      </span>
      <span className={cx('shrink-0', stacked && 'w-full')}>{children}</span>
    </label>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <Row label={label} hint={hint}>
      <input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} className="w-4 h-4 accent-accent cursor-pointer" />
    </Row>
  );
}

function GeneralSettings({ language, setLanguage, settings, onUpdateSettings, t, outputFolder, setOutputFolder, defaultFolder }: SettingsProps) {
  const chooseFolder = async () => {
    const folder = await window.electronAPI?.selectFolder();
    if (folder) {
      setOutputFolder(folder);
      localStorage.setItem('customOutputFolder', folder);
    }
  };
  return (
    <Section title={t('SETTINGS_GENERAL')}>
      {settings && (
        <div className="flex items-center justify-between gap-6 px-3.5 py-2.5">
          <span className="min-w-0">
            <span className="block font-semibold text-ink">{t('THEME')}</span>
            <span className="block text-xs text-ink2">{t('THEME_HINT')}</span>
          </span>
          <Segmented
            label={t('THEME')}
            value={settings.theme}
            onChange={theme => onUpdateSettings({ theme })}
            options={(['system', 'light', 'dark'] as const).map(value => ({ value, label: t(`THEME_${value}`) }))}
          />
        </div>
      )}
      <Row label={t('LANGUAGE')}>
        <select value={language} onChange={event => setLanguage(event.target.value as Language)} className={FIELD}>
          <option value="en">English</option>
          <option value="fr">Français</option>
        </select>
      </Row>
      <div className="flex items-center justify-between gap-6 px-3.5 py-2.5">
        <span className="min-w-0">
          <span className="block font-semibold text-ink">{t('DOWNLOAD_FOLDER_TITLE')}</span>
          <span className="block text-xs text-ink2 truncate selectable" title={outputFolder || defaultFolder}>{outputFolder || defaultFolder}</span>
        </span>
        <Button onClick={chooseFolder}><FolderOpen className="w-3.5 h-3.5" />{t('CHANGE_FOLDER')}</Button>
      </div>
    </Section>
  );
}

function DownloadNetworkSettings({ settings, onUpdateSettings, t, isFree }: Part) {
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


  return (
    <Section title={t('DOWNLOADS_NETWORK_TITLE')}>
      <Row label={`${t('MAX_CONCURRENT_LABEL')} : ${isFree ? Math.min(settings.maxConcurrent, 2) : settings.maxConcurrent}`} hint={t(isFree ? 'MAX_CONCURRENT_FREE_HINT' : 'MAX_CONCURRENT_HINT')}>
        <input type="range" min={1} max={isFree ? 2 : 10} value={isFree ? Math.min(settings.maxConcurrent, 2) : settings.maxConcurrent} onChange={event => onUpdateSettings({ maxConcurrent: Number(event.target.value) })} className="w-44 accent-accent cursor-pointer" />
      </Row>
      <Row label={t('SPEED_LIMIT_LABEL')} hint={t('SPEED_LIMIT_HINT')}>
        <input
          type="number"
          min={0}
          step={100}
          inputMode="numeric"
          value={speedDraft}
          onChange={event => setSpeedDraft(event.target.value)}
          onBlur={() => onUpdateSettings({ speedLimitKBps: Number(speedDraft) || 0 })}
          className={`${FIELD} w-28 text-right`}
        />
      </Row>
      <Row label={t('PROXY_LABEL')} hint={proxyRejected ? t('PROXY_INVALID') : t('PROXY_HINT')} error={proxyRejected}>
        <input
          type="text"
          placeholder="socks5://127.0.0.1:1080"
          value={proxyDraft}
          onChange={event => { setProxyDraft(event.target.value); setProxyRejected(false); }}
          onBlur={saveProxy}
          aria-invalid={proxyRejected}
          spellCheck={false}
          className={cx(FIELD, 'w-60', proxyRejected && 'border-err')}
        />
      </Row>
      <Row label={t('OUTPUT_FORMAT')} hint={t('OUTPUT_FORMAT_HINT')}>
        <select value={settings.outputProfile} onChange={event => onUpdateSettings({ outputProfile: event.target.value as AppSettings['outputProfile'] })} className={FIELD}>
          <option value="best">{t('PROFILE_best')}</option>
          <option value="twitch">{t('PROFILE_twitch')}</option>
        </select>
      </Row>
      <Row label={`${t('TWITCH_BITRATE_LABEL')} : ${settings.twitchBitrateKbps} kb/s`} hint={t('TWITCH_BITRATE_HINT')}>
        <input type="range" min={1500} max={6000} step={250} value={settings.twitchBitrateKbps} onChange={event => onUpdateSettings({ twitchBitrateKbps: Number(event.target.value) })} className="w-44 accent-accent cursor-pointer" />
      </Row>
    </Section>
  );
}

function AutomationSettings({ settings, onUpdateSettings, t, isFree }: Part) {
  if (!settings) return null;
  return (
    <Section title={t('AUTOMATION_TITLE')}>
      <Toggle label={t('ORGANIZE_BY_CATEGORY')} hint={t('ORGANIZE_BY_CATEGORY_HINT')} checked={settings.organizeByCategory} onChange={value => onUpdateSettings({ organizeByCategory: value })} />
      <Toggle label={t('CLIPBOARD_MONITOR')} hint={t('CLIPBOARD_MONITOR_HINT')} checked={settings.clipboardMonitor} onChange={value => onUpdateSettings({ clipboardMonitor: value })} />
      <Toggle label={t('NOTIFICATIONS')} hint={t('NOTIFICATIONS_HINT')} checked={settings.notifications} onChange={value => onUpdateSettings({ notifications: value })} />
      <Toggle label={t('CLOSE_TO_TRAY')} hint={t('CLOSE_TO_TRAY_HINT')} checked={settings.closeToTray} onChange={value => onUpdateSettings({ closeToTray: value })} />
      <Toggle label={t('LAUNCH_AT_STARTUP')} hint={t('LAUNCH_AT_STARTUP_HINT')} checked={settings.launchAtStartup} onChange={value => onUpdateSettings({ launchAtStartup: value })} />
      <Toggle label={t('SCHEDULE_ENABLED')} hint={t(isFree ? 'SCHEDULE_FREE_HINT' : 'SCHEDULE_ENABLED_HINT')} checked={settings.scheduleEnabled} onChange={value => onUpdateSettings({ scheduleEnabled: value })} />
      {settings.scheduleEnabled && (
        <div className="flex flex-wrap items-center justify-end gap-3 px-3.5 py-2.5">
          <label className="flex items-center gap-2 text-ink2">
            {t('SCHEDULE_START')}
            <input type="time" value={settings.scheduleStart} onChange={event => event.target.value && onUpdateSettings({ scheduleStart: event.target.value })} className={FIELD} />
          </label>
          <label className="flex items-center gap-2 text-ink2">
            {t('SCHEDULE_STOP')}
            <input type="time" value={settings.scheduleStop} onChange={event => event.target.value && onUpdateSettings({ scheduleStop: event.target.value })} className={FIELD} />
          </label>
        </div>
      )}
      {settings.scheduleEnabled && !isFree && (
        <Toggle label={t('SCHEDULE_LIVES')} hint={t('SCHEDULE_LIVES_HINT')} checked={settings.liveOutsideSchedule} onChange={value => onUpdateSettings({ liveOutsideSchedule: value })} />
      )}
      <Row label={t('AFTER_DONE')} hint={t('AFTER_DONE_HINT')}>
        <select value={settings.afterDone} onChange={event => onUpdateSettings({ afterDone: event.target.value as 'none' | 'sleep' | 'shutdown' })} className={FIELD}>
          <option value="none">{t('AFTER_DONE_NONE')}</option>
          <option value="sleep">{t('AFTER_DONE_SLEEP')}</option>
          <option value="shutdown">{t('AFTER_DONE_SHUTDOWN')}</option>
        </select>
      </Row>
    </Section>
  );
}

const RULE_BROWSERS = ['chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi'];

/** Per-site rules: download folder, connections per file, browser cookies. */
function SiteRulesSettings({ settings, onUpdateSettings, t }: Part) {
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
  const selectClass = 'h-7 px-1.5 rounded-md bg-surface border border-line text-xs text-ink';

  return (
    <Section title={t('RULES_TITLE')} hint={t('RULES_DESC')}>
      {rules.map((rule, index) => (
        <div key={rule.domain} className="flex flex-wrap items-center gap-2.5 px-3.5 py-2">
          <span className="font-semibold text-ink min-w-[140px]">{rule.domain}</span>
          <Button size="sm" onClick={() => chooseFolder(index)} title={rule.folder || t('RULES_DEFAULT_FOLDER')} className="max-w-[220px]">
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{rule.folder || t('RULES_DEFAULT_FOLDER')}</span>
          </Button>
          {rule.folder && <Button size="sm" variant="ghost" onClick={() => update(index, { folder: '' })}>{t('RULES_RESET_FOLDER')}</Button>}
          <label className="flex items-center gap-1.5 text-xs text-ink2">
            {t('CONNECTIONS')}
            <select value={rule.connections} onChange={event => update(index, { connections: Number(event.target.value) })} className={selectClass}>
              <option value={0}>{t('RULES_AUTO')}</option>
              {[1, 2, 4, 8, 16].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-ink2">
            {t('RULES_COOKIES')}
            <select value={rule.cookieBrowser} onChange={event => update(index, { cookieBrowser: event.target.value })} className={selectClass}>
              <option value="">{t('RULES_NO_COOKIES')}</option>
              {RULE_BROWSERS.map(browser => <option key={browser} value={browser}>{browser.charAt(0).toUpperCase() + browser.slice(1)}</option>)}
            </select>
          </label>
          <IconButton label={t('REMOVE_BTN')} onClick={() => save(rules.filter((_, i) => i !== index))} className="ml-auto"><Trash2 /></IconButton>
        </div>
      ))}
      <div className="px-3.5 py-2.5">
        <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); add(); }}>
          <input
            value={domain}
            onChange={event => { setDomain(event.target.value); setRejected(false); }}
            placeholder="example.com"
            aria-label={t('RULES_DOMAIN')}
            spellCheck={false}
            className={`flex-1 min-w-[200px] ${FIELD}`}
          />
          <Button type="submit" disabled={!domain.trim()}><Plus className="w-3.5 h-3.5" />{t('RULES_ADD')}</Button>
        </form>
        {rejected && <p role="alert" className="text-xs font-semibold text-err mt-2">{t('RULES_INVALID')}</p>}
      </div>
    </Section>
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
    <Section title={t('ACCOUNTS_TITLE')} hint={t('ACCOUNTS_DESC')}>
      {accounts.map(entry => (
        <div key={entry.site} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
          <span className="font-semibold text-ink w-20">{entry.label}</span>
          <span role="status">
            <Tag tone={entry.signedIn ? 'ok' : 'muted'}>
              {entry.signedIn
                ? (entry.account ? t('ACCOUNT_SIGNED_IN_AS').replace('{account}', entry.account) : t('ACCOUNT_SIGNED_IN'))
                : t('ACCOUNT_SIGNED_OUT')}
            </Tag>
          </span>
          <span className="flex-1" />
          {busy === entry.site && <span className="text-xs text-ink2">{t('SIGN_IN_WAITING')}</span>}
          {entry.signedIn
            ? <Button onClick={() => signOut(entry.site)}>{t('ACCOUNT_SIGN_OUT')}</Button>
            : <Button variant="primary" onClick={() => signIn(entry.site)} disabled={busy !== null}>{t('SIGN_IN_TO').replace('{site}', entry.label)}</Button>}
        </div>
      ))}
      <div className="px-3.5 py-2.5 text-xs text-ink2 space-y-1">
        <p>{t('ACCOUNTS_PRIVACY')}</p>
        <p>{t('ACCOUNTS_SECONDARY')}</p>
      </div>
      <details className="px-3.5 py-2.5 text-xs text-ink2">
        <summary className="font-semibold hover:text-ink">{t('COOKIES_FLOW_TITLE')}</summary>
        <ol className="list-decimal pl-5 mt-2 space-y-1">
          <li>{t('COOKIES_FLOW_1')}</li>
          <li>{t('COOKIES_FLOW_2')}</li>
          <li>{t('COOKIES_FLOW_3')}</li>
        </ol>
        <p className="mt-2">{t('COOKIES_FLOW_PERM')}</p>
      </details>
    </Section>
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
  // Where the extension shipped with the app is, once known.
  const [folder, setFolder] = useState<string | null>(null);
  const [showInstall, setShowInstall] = useState(false);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    window.electronAPI?.extensionFolder?.().then(result => setFolder(result.success ? result.path || null : null)).catch(() => {});
  }, []);
  const act = async (action: 'open' | 'copy' | 'copy-address') => {
    await window.electronAPI?.extensionFolder?.(action);
    if (action !== 'open') {
      setCopied(action);
      setTimeout(() => setCopied(''), 2000);
    }
  };
  const secondsLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000)) : 0;
  // Browsers linked by themselves through the native channel (no code needed).
  const [linkedBrowsers, setLinkedBrowsers] = useState(0);
  useEffect(() => {
    window.electronAPI?.nativeStatus?.().then(result => setLinkedBrowsers(result.browsers)).catch(() => {});
    return window.electronAPI?.onNativeStatus?.(result => setLinkedBrowsers(result.browsers));
  }, []);

  return (
    <Section title={t('BRIDGE_TITLE')} hint={t('BRIDGE_DESC')}>
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
        <span role="status" className="flex flex-wrap gap-2">
          <Tag tone={status?.port ? 'ok' : 'err'}>{status?.port ? t('BRIDGE_LISTENING').replace('{port}', String(status.port)) : t('BRIDGE_OFF')}</Tag>
          {linkedBrowsers > 0
            ? <Tag tone="accent">{t(linkedBrowsers > 1 ? 'BRIDGE_LINKED_MANY' : 'BRIDGE_LINKED').replace('{n}', String(linkedBrowsers))}</Tag>
            : <Tag tone={status?.paired ? 'accent' : 'muted'}>{status?.paired ? t('BRIDGE_PAIRED') : t('BRIDGE_NOT_PAIRED')}</Tag>}
        </span>
        <span className="flex-1" />
        {!pairing && status?.paired && linkedBrowsers === 0 && <Button onClick={revoke}>{t('BRIDGE_REVOKE')}</Button>}
        {!pairing && linkedBrowsers === 0 && <Button variant="primary" onClick={generate} disabled={!status?.port}>{status?.paired ? t('BRIDGE_PAIR_ANOTHER') : t('BRIDGE_GENERATE')}</Button>}
      </div>
      {linkedBrowsers > 0 && <p className="px-3.5 pb-2.5 text-xs text-ink2">{t('BRIDGE_LINKED_DESC')}</p>}
      {!status?.paired && linkedBrowsers === 0 && folder && (
        <div className="px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="flex-1 min-w-48 text-xs text-ink2">{t('EXT_INSTALL_DESC')}</p>
            <Button onClick={() => setShowInstall(value => !value)} aria-expanded={showInstall}>{t('EXT_INSTALL')}</Button>
          </div>
          {showInstall && (
            <ol className="mt-3 space-y-2.5 text-[13px] text-ink list-decimal pl-5">
              <li>
                {t('EXT_STEP_1')}{' '}
                <code className="px-1.5 py-0.5 rounded bg-raised font-mono text-xs select-all">chrome://extensions</code>{' '}
                <Button size="sm" onClick={() => act('copy-address')}>{copied === 'copy-address' ? t('EXT_COPIED') : t('EXT_COPY_ADDRESS')}</Button>
              </li>
              <li>{t('EXT_STEP_2')}</li>
              <li>
                {t('EXT_STEP_3')}
                <span className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="min-w-0 px-1.5 py-0.5 rounded bg-raised font-mono text-xs break-all select-all">{folder}</code>
                  <Button size="sm" onClick={() => act('copy')}>{copied === 'copy' ? t('EXT_COPIED') : t('EXT_COPY_PATH')}</Button>
                  <Button size="sm" onClick={() => act('open')}>{t('EXT_OPEN_FOLDER')}</Button>
                </span>
              </li>
              <li>{t('EXT_STEP_4')}</li>
            </ol>
          )}
          {showInstall && <p className="mt-2.5 text-xs text-ink3">{t('EXT_NOTE')}</p>}
        </div>
      )}
      {pairing && (
        <div className="flex flex-wrap items-center gap-4 px-3.5 py-3">
          <span className="text-lg font-semibold tracking-[0.3em] text-ink font-mono select-all" aria-label={t('BRIDGE_CODE')}>{pairing.code}</span>
          <span className="text-xs text-ink2">{t('BRIDGE_CODE_HINT').replace('{s}', String(secondsLeft))}</span>
        </div>
      )}
    </Section>
  );
}

function AboutSettings({ appUpdate, setAppUpdate, appVersion, onOpenLogs, t }: Pick<SettingsProps, 'appUpdate' | 'setAppUpdate' | 'appVersion' | 'onOpenLogs' | 't'>) {
  const checked = appUpdate?.notAvailable || appUpdate?.rateLimited;
  const [checking, setChecking] = useState(false);
  // An answer ends the check; "Up to date" fades after a while so a later check means something.
  useEffect(() => {
    if (checked || appUpdate?.available) setChecking(false);
    if (!checked) return;
    const timer = setTimeout(() => setAppUpdate?.((prev: any) => ({ ...prev, notAvailable: false, rateLimited: false })), 8000);
    return () => clearTimeout(timer);
  }, [checked, appUpdate?.available, setAppUpdate]);
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setChecking(false), 20000);
    return () => clearTimeout(timer);
  }, [checking]);
  return (
    <Section title={t('ABOUT_TITLE')}>
      <div className="flex items-center justify-between gap-6 px-3.5 py-2.5">
        <span>
          <span className="block font-semibold text-ink">{APP_NAME}</span>
          <span className="block text-xs text-ink2">{t('ABOUT_VERSION').replace('{version}', String(appVersion))}</span>
        </span>
        <span className="flex items-center gap-3">
          {checked && <span role="status" className={cx('text-xs font-semibold', appUpdate?.rateLimited ? 'text-warn' : 'text-ok')}>{appUpdate?.rateLimited ? t('UPDATE_RATE_LIMITED') : t('UPDATE_UP_TO_DATE')}</span>}
          <Button
            disabled={checking}
            onClick={() => {
              setAppUpdate?.((prev: any) => ({ ...prev, notAvailable: false, rateLimited: false }));
              setChecking(true);
              (window.electronAPI as any)?.checkAppUpdate?.(true);
            }}
          >
            {checking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {checking ? t('UPDATE_CHECKING') : t('UPDATE_CHECK')}
          </Button>
        </span>
      </div>
      {/* The log is for a problem report, not for everyday use: it lives here, out of the main screen. */}
      {onOpenLogs && (
        <div className="flex items-center justify-between gap-6 px-3.5 py-2.5">
          <span>
            <span className="block font-semibold text-ink">{t('LOGS_ROW_TITLE')}</span>
            <span className="block text-xs text-ink2">{t('LOGS_ROW_DESC')}</span>
          </span>
          <Button onClick={onOpenLogs}>{t('LOGS_ROW_OPEN')}</Button>
        </div>
      )}
      {/* Always there, for whoever wants to give an opinion without waiting to be asked. */}
      <div className="flex items-center justify-between gap-6 px-3.5 py-2.5">
        <span>
          <span className="block font-semibold text-ink">{t('REVIEW_ROW_TITLE')}</span>
          <span className="block text-xs text-ink2">{t('REVIEW_ROW_DESC')}</span>
        </span>
        <Button onClick={() => (window.electronAPI as any)?.answerReviewPrompt?.('write')}>{t('REVIEW_WRITE')}</Button>
      </div>
    </Section>
  );
}

export default function Settings(props: SettingsProps) {
  const { settings, onUpdateSettings, t } = props;
  return (
    <div className="max-w-3xl space-y-6 pb-6">
      <h1 className="text-lg font-semibold text-ink">{t('SETTINGS_TITLE')}</h1>
      <GeneralSettings {...props} />
      <DownloadNetworkSettings settings={settings} onUpdateSettings={onUpdateSettings} t={t} isFree={props.isFree} />
      <AutomationSettings settings={settings} onUpdateSettings={onUpdateSettings} t={t} isFree={props.isFree} />
      <SiteRulesSettings settings={settings} onUpdateSettings={onUpdateSettings} t={t} />
      <AccountsSettings t={t} />
      <BrowserExtensionSettings t={t} />
      <AboutSettings appUpdate={props.appUpdate} setAppUpdate={props.setAppUpdate} appVersion={props.appVersion} onOpenLogs={props.onOpenLogs} t={t} />
    </div>
  );
}
