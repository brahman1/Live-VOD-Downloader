import { useState } from 'react';
import { CheckCircle2, AlertTriangle, XOctagon, Loader2, Clapperboard, RefreshCw } from 'lucide-react';
import { DownloadTask, TwitchCheck } from '../types';
import { Translator } from '../App';

const ICONS = {
  ok: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
  usable: <CheckCircle2 className="w-4 h-4 text-cyan-600" />,
  warn: <AlertTriangle className="w-4 h-4 text-amber-600" />,
  fail: <XOctagon className="w-4 h-4 text-rose-600" />,
};

const STATES = {
  ready: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  check: 'bg-amber-50 border-amber-200 text-amber-900',
  incompatible: 'bg-rose-50 border-rose-200 text-rose-800',
};

export const isTwitchTask = (task: DownloadTask) => Boolean(task.twitchReport) || (task.options.outputProfile === 'twitch' && !task.options.isLive && task.options.engine !== 'aria2' && task.options.format !== 'audio' && task.options.format !== 'video_only');

/** Message for an error of the "Ready for Twitch" mode, or null when it is not one. */
export function twitchErrorText(errorMsg: string, t: Translator): string | null {
  const [code, ...params] = errorMsg.split('|');
  const fill = (key: string) => params.reduce((text, value, index) => text.replace(`{${index}}`, value), t(key));
  switch (code) {
    case 'TWITCH_NO_H264': return fill('ERR_TWITCH_NO_H264');
    case 'TWITCH_DISK_SPACE': return fill('ERR_TWITCH_DISK_SPACE');
    case 'TWITCH_INCOMPATIBLE': return t('ERR_TWITCH_INCOMPATIBLE');
    case 'TWITCH_PREPARE_FAILED': return t('ERR_TWITCH_PREPARE_FAILED');
    case 'TWITCH_SOURCE_MISSING': return t('ERR_TWITCH_SOURCE_MISSING');
    case 'TWITCH_NO_ENCODER': return t('ERR_TWITCH_NO_ENCODER');
    case 'YTDLP_403': return fill('ERR_YTDLP_403');
    case 'DISK_FULL': return t('DISK_FULL');
    default: return null;
  }
}

function checkText(check: TwitchCheck, t: Translator) {
  // "Compliant", "Usable" and "To check" only have a meaning of their own for keyframes.
  if (check.id === 'keyframes') return `${check.value} · ${t(`TWITCH_KEYFRAMES_${check.level}`)}`;
  if (check.level === 'fail' && !check.value) return t(`TWITCH_FAIL_${check.id}`);
  return check.value || t('TWITCH_CHECK_OK');
}

interface TwitchPanelProps {
  task: DownloadTask;
  onReencode: (id: string) => Promise<boolean>;
  t: Translator;
}

/** Result of the final control, with re-encoding or a yt-dlp update when they can help. */
export default function TwitchReport({ task, onReencode, t }: TwitchPanelProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const { twitchReport: report, errorMsg = '' } = task;
  const canReencode = report?.canReencode || (task.status === 'error' && errorMsg.startsWith('TWITCH_NO_H264'));
  const is403 = task.status === 'error' && errorMsg.startsWith('YTDLP_403');
  if (!report && !canReencode && !is403) return null;

  const reasons = report ? report.checks.filter(c => c.level === 'warn' || c.level === 'fail') : [];

  const reencode = async () => {
    setBusy(true);
    setMessage('');
    if (!await onReencode(task.id)) setMessage(t('ERR_TWITCH_SOURCE_MISSING'));
    setBusy(false);
  };

  const updateTool = async () => {
    setBusy(true);
    setMessage('');
    const result = await window.electronAPI.updateYtDlp().catch(() => null);
    setMessage(!result?.success ? t('YTDLP_UPDATE_FAILED') : t(result.updated ? 'YTDLP_UPDATED' : 'YTDLP_UP_TO_DATE').replace('{0}', result.version));
    setBusy(false);
  };

  return (
    <section aria-label={t('TWITCH_REPORT')} className={`rounded-xl border p-3 space-y-2 ${report ? STATES[report.state] : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
      {report && (
        <>
          <h5 className="flex items-center gap-2 text-sm font-black">
            <Clapperboard className="w-4 h-4" /> {t(`TWITCH_STATE_${report.state}`)}
          </h5>
          {reasons.length > 0 && (
            <ul className="text-xs font-semibold space-y-1">
              {reasons.map(c => <li key={c.id}>{t(`TWITCH_WHY_${c.id}`).replace('{0}', c.value || '?')}</li>)}
            </ul>
          )}
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2 bg-white/70 rounded-lg p-2 text-xs text-slate-700">
            {report.checks.map(c => (
              <div key={c.id} className="flex items-center gap-2 min-w-0">
                {ICONS[c.level]}
                <dt className="font-bold shrink-0">{t(`TWITCH_CHECK_${c.id}`)}</dt>
                <dd className="truncate" title={checkText(c, t)}>{checkText(c, t)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {canReencode && (
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={reencode} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold cursor-pointer">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clapperboard className="w-3.5 h-3.5" />} {t('TWITCH_REENCODE')}
          </button>
          <span className="text-xs text-slate-600">{t('TWITCH_REENCODE_HINT')}</span>
        </div>
      )}
      {is403 && (
        <button onClick={updateTool} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold cursor-pointer">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} {t('YTDLP_UPDATE')}
        </button>
      )}
      {message && <p role="status" className="text-xs font-bold">{message}</p>}
    </section>
  );
}
