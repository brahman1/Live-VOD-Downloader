import { useEffect, useRef, useState } from 'react';
import { Check, Puzzle } from 'lucide-react';
import { Button } from './ui';

type Browser = { id: string; name: string; store?: string; direct?: boolean };
type Info = { success: boolean; path?: string; linked?: boolean; browsers?: Browser[] };

type InstallApi = {
  extensionInstall?: (action?: 'open', id?: string) => Promise<Info>;
  extensionFolder?: (action?: 'open' | 'copy' | 'copy-address') => Promise<{ success: boolean; path?: string }>;
  nativeStatus?: () => Promise<{ browsers: number; seen?: boolean }>;
  onNativeStatus?: (callback: (status: { browsers: number; seen?: boolean }) => void) => () => void;
};
const api = () => (window as unknown as { electronAPI?: InstallApi }).electronAPI;

/**
 * Installing the extension in the browser the user picks. Where the browser's store lists it
 * (Edge), the app opens that page and the user adds it there. Elsewhere the app starts the
 * browser with the address of its extensions page already copied, and the user loads the
 * extension shipped with the app (electron/browser-install.js says why); on macOS the browser
 * opens on that page by itself, and the address is only asked for when that failed. It then waits for the
 * extension to link itself, and says so. The same steps serve for a second browser later.
 */
export default function ExtensionInstall({ t, onLinked, onAlreadyLinked }: { t: (key: string) => string; onLinked?: () => void; onAlreadyLinked?: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [chosen, setChosen] = useState<Browser | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState('');
  const [linkedNow, setLinkedNow] = useState(false);
  // How many browsers were linked when this one was chosen: one more means it worked.
  const before = useRef(0);
  const count = useRef(0);
  const started = useRef(false);
  // The same for an extension that shows itself by the bridge alone (Safari, a pairing code).
  const seen = useRef(false);
  const seenBefore = useRef(false);
  // An extension installed before links a few seconds after the app opens: nothing to propose then.
  const already = useRef(onAlreadyLinked);
  already.current = onAlreadyLinked;

  useEffect(() => {
    api()?.extensionInstall?.().then(setInfo).catch(() => setInfo({ success: false }));
    api()?.nativeStatus?.().then(status => { count.current = status.browsers; seen.current = status.seen === true; }).catch(() => {});
    return api()?.onNativeStatus?.((status) => {
      count.current = status.browsers;
      seen.current = status.seen === true;
      if (!started.current) { if (status.browsers > 0 || seen.current) already.current?.(); return; }
      if (status.browsers > before.current || (seen.current && !seenBefore.current)) setLinkedNow(true);
    });
  }, []);
  useEffect(() => {
    if (linkedNow) onLinked?.();
  }, [linkedNow, onLinked]);

  const start = async (browser: Browser) => {
    started.current = true;
    before.current = count.current;
    seenBefore.current = seen.current;
    setLinkedNow(false);
    setChosen(browser);
    const result = await api()?.extensionInstall?.('open', browser.id).catch(() => null);
    setFailed(!result?.success);
  };
  const copy = async (what: 'copy' | 'copy-address') => {
    await api()?.extensionFolder?.(what);
    setCopied(what);
    setTimeout(() => setCopied(''), 2000);
  };

  if (!info) return null;
  if (!info.success) return <p className="text-xs text-ink2">{t('EXT_MISSING')}</p>;
  const browsers = info.browsers || [];

  return (
    <div className="text-[13px] text-ink">
      {browsers.length > 0 ? (
        <>
          <p className="text-xs text-ink2">{t(browsers.length > 1 ? 'EXT_CHOOSE_MANY' : 'EXT_CHOOSE_ONE')}</p>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t('EXT_CHOOSE_LABEL')}>
            {browsers.map(browser => (
              <Button
                key={browser.id}
                variant={chosen ? (chosen.id === browser.id ? 'primary' : undefined) : (browsers.length === 1 ? 'primary' : undefined)}
                aria-pressed={chosen?.id === browser.id}
                onClick={() => start(browser)}
              >
                <Puzzle className="w-3.5 h-3.5" />
                {browser.name}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <p className="text-xs text-ink2">{t('EXT_NO_BROWSER')}</p>
      )}

      {(chosen || browsers.length === 0) && (
        <div className="mt-3" aria-live="polite">
          {chosen && (
            <p className="text-xs text-ink2">
              {t(chosen.store ? (failed ? 'EXT_STORE_FAILED' : 'EXT_STORE_OPENED') : (failed ? 'EXT_OPEN_FAILED' : (chosen.direct ? 'EXT_OPENED_DIRECT' : 'EXT_OPENED'))).replace(/\{browser\}/g, chosen.name)}
            </p>
          )}
          {chosen && !failed && <p className="mt-1 text-xs text-ink3">{t('EXT_PROFILE_HINT')}</p>}
          {chosen?.store ? (
          <ol className="mt-2 space-y-2 list-decimal pl-5">
            {failed && (
              <li>
                {t('EXT_STORE_STEP_ADDRESS').replace('{browser}', chosen.name)}
                <span className="mt-1 block">
                  <code className="px-1.5 py-0.5 rounded bg-raised font-mono text-xs break-all select-all">{chosen.store}</code>
                </span>
              </li>
            )}
            <li>{t('EXT_STORE_STEP_GET')}</li>
            <li>{t('EXT_STORE_STEP_ADD')}</li>
          </ol>
          ) : (
          <ol className="mt-2 space-y-2 list-decimal pl-5">
            {!(chosen?.direct && !failed) && (
            <li>
              {t('EXT_STEP_ADDRESS')}
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <code className="px-1.5 py-0.5 rounded bg-raised font-mono text-xs select-all">chrome://extensions</code>
                <Button size="sm" onClick={() => copy('copy-address')}>{copied === 'copy-address' ? t('EXT_COPIED') : t('EXT_COPY_ADDRESS')}</Button>
              </span>
            </li>
            )}
            <li>{t('EXT_STEP_2')}</li>
            <li>
              {t('EXT_STEP_PATH')}
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <code className="min-w-0 px-1.5 py-0.5 rounded bg-raised font-mono text-xs break-all select-all">{info.path}</code>
                <Button size="sm" variant="primary" onClick={() => copy('copy')}>{copied === 'copy' ? t('EXT_COPIED') : t('EXT_COPY_PATH')}</Button>
              </span>
            </li>
            <li>{t('EXT_STEP_LOAD')}</li>
          </ol>
          )}
          <p className={`mt-3 flex items-center gap-1.5 text-xs ${linkedNow ? 'text-ok' : 'text-ink2'}`}>
            {linkedNow && <Check className="w-3.5 h-3.5" />}
            {linkedNow ? t('EXT_LINKED_NOW') : t('EXT_WAITING')}
          </p>
          {chosen && !linkedNow && (
            <div className="mt-2">
              <Button size="sm" onClick={() => start(chosen)}>{t('EXT_OPEN_AGAIN').replace('{browser}', chosen.name)}</Button>
            </div>
          )}
        </div>
      )}
      <p className="mt-3 text-xs text-ink3">{t('EXT_NOTE')}</p>
    </div>
  );
}
