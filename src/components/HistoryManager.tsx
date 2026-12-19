import { DownloadTask, ChecksumResult } from '../types';
import { useState } from 'react';
import { ShieldAlert, WifiOff, AlertTriangle, Lock, Trash2, FolderOpen, History, CheckCircle2, XOctagon, ExternalLink, RotateCcw, Search, Fingerprint, Scissors, Loader2 } from 'lucide-react';
import CategoryFilter, { CategoryChoice, taskCategory } from './CategoryFilter';
import { Translator } from '../App';
import { taskTitle } from '../taskDisplay';
import TwitchReport, { isTwitchTask, twitchErrorText } from './TwitchReport';

interface HistoryManagerProps {
  tasks: DownloadTask[];
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onOpenFile: (id: string) => void;
  onShowInFolder: (id: string) => void;
  onRedownload: (task: DownloadTask) => void;
  onCut: (task: DownloadTask) => void;
  onReencode: (id: string) => Promise<boolean>;
  t: Translator;
}

const VIDEO_FILE = /\.(mp4|mkv|webm|mov|m4v|avi|flv|ts)$/i;

/** Hash of a downloaded file, compared with the value published by the site if pasted. */
function ChecksumPanel({ task, t }: { task: DownloadTask; t: Translator }) {
  const [expected, setExpected] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ChecksumResult | null>(null);

  const verify = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await window.electronAPI.verifyChecksum(task.id, expected.trim()));
    } catch {
      setResult({ success: false, error: 'CHECKSUM_FAILED' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        <input
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') verify(); }}
          placeholder={t('CHECKSUM_PLACEHOLDER')}
          aria-label={t('CHECKSUM_EXPECTED')}
          spellCheck={false}
          className="flex-1 min-w-[200px] bg-white border border-slate-300 rounded-lg py-1.5 px-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
        />
        <button onClick={verify} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold cursor-pointer">
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {expected.trim() ? t('CHECKSUM_COMPARE') : t('CHECKSUM_COMPUTE')}
        </button>
      </div>
      {result && (result.success ? (
        <div role="status" className="text-xs space-y-1">
          {result.match !== null && result.match !== undefined && (
            <p className={`font-black ${result.match ? 'text-emerald-700' : 'text-rose-600'}`}>{result.match ? t('CHECKSUM_MATCH') : t('CHECKSUM_MISMATCH')}</p>
          )}
          <p className="font-mono text-slate-700 break-all select-all"><span className="font-bold uppercase">{result.algo}</span> {result.actual}</p>
        </div>
      ) : (
        <p role="alert" className="text-xs font-bold text-rose-600">{t(`ERR_${result.error}`)}</p>
      ))}
    </div>
  );
}

export default function HistoryManager({ tasks: allTasks, onRemove, onClearAll, onOpenFile, onShowInFolder, onRedownload, onCut, onReencode, t }: HistoryManagerProps) {
  const [query, setQuery] = useState('');
  const [checksumFor, setChecksumFor] = useState<string | null>(null);
  const [category, setCategory] = useState<CategoryChoice>('all');
  const needle = query.trim().toLowerCase();
  const tasks = allTasks
    .filter(task => category === 'all' || taskCategory(task) === category)
    .filter(task => !needle || [taskTitle(task), task.url, task.destination].some(v => (v || '').toLowerCase().includes(needle)))
    .sort((a, b) => (a.finishedAt || a.createdAt || 0) - (b.finishedAt || b.createdAt || 0));


  const getHumanError = (errorMsg: string) => {
    if (errorMsg.includes('FREE_QUOTA_EXHAUSTED')) return { icon: <Lock/>, text: t('ERR_FREE_QUOTA'), color: 'text-purple-400' };
    if (errorMsg.includes('LIVE_START_TIMEOUT')) return { icon: <WifiOff/>, text: t('ERR_LIVE_START_TIMEOUT'), color: 'text-orange-500' };
    if (errorMsg.includes('ARIA2_MISSING')) return { icon: <AlertTriangle/>, text: t('ERR_ARIA2_MISSING'), color: 'text-red-400' };
    if (errorMsg.includes('ARIA2_PROXY_UNSUPPORTED')) return { icon: <ShieldAlert/>, text: t('ERR_ARIA2_PROXY'), color: 'text-amber-500' };
    if (errorMsg.includes('ARIA2_TORRENT_PROXY')) return { icon: <ShieldAlert/>, text: t('ERR_TORRENT_PROXY'), color: 'text-amber-500' };
    if (errorMsg.startsWith('ARIA2|32|')) return { icon: <Fingerprint/>, text: t('ERR_CHECKSUM_MISMATCH'), color: 'text-red-500' };
    if (errorMsg.startsWith('ARIA2')) return { icon: <AlertTriangle/>, text: t('ERR_ARIA2_FAILED'), color: 'text-red-400' };
    if (errorMsg.includes('SUB_ONLY')) return { icon: <Lock/>, text: t('SUB_ONLY'), color: 'text-purple-400' };
    if (errorMsg.includes('RESTRICTED')) return { icon: <ShieldAlert/>, text: t('RESTRICTED'), color: 'text-orange-400' };
    if (errorMsg.includes('IP_BLOCKED')) return { icon: <ShieldAlert/>, text: t('IP_BLOCKED'), color: 'text-red-400' };
    if (errorMsg.includes('OFFLINE')) return { icon: <WifiOff/>, text: t('OFFLINE'), color: 'text-slate-400' };
    if (errorMsg.includes('Annulé') || errorMsg.includes('CANCELED')) return { icon: <XOctagon/>, text: t('CANCELED'), color: 'text-slate-400' };
    return { icon: <AlertTriangle />, text: t('SYSTEM_ERROR'), color: 'text-red-400' };
  };

  if (allTasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-slate-500 animate-in fade-in bg-white border border-slate-200 rounded-3xl shadow-sm">
        <div className="w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center mb-6 border border-slate-200">
          <History className="w-10 h-10 text-slate-400" />
        </div>
        <h3 className="text-xl font-extrabold text-slate-800">{t('HISTORY_EMPTY')}</h3>
        <p className="text-sm mt-2 font-medium text-slate-500">{t('HISTORY_EMPTY_DESC')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in flex-1 overflow-y-auto pr-2 pb-20">
      <div className="flex items-center justify-between mb-6">
         <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
           <History className="w-5 h-5 text-slate-500" /> {t('TAB_HISTORY')}
         </h2>
         <button onClick={onClearAll} className="px-4 py-2 bg-slate-100 text-slate-600 hover:text-red-600 rounded-xl text-xs font-bold transition-colors border border-slate-300 shadow-sm">
           {t('CLEAR_HISTORY')}
         </button>
      </div>

      <div className="relative mb-3">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('HISTORY_SEARCH')}
          aria-label={t('HISTORY_SEARCH')}
          className="w-full bg-white border border-slate-300 rounded-xl py-2.5 pl-9 pr-3 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        />
      </div>
      <CategoryFilter tasks={allTasks} value={category} onChange={setCategory} t={t} />

      {tasks.length === 0 && (
        <p className="text-sm text-slate-500 font-medium py-6 text-center">{t('HISTORY_NO_MATCH')}</p>
      )}

      {tasks.slice().reverse().map((task) => (
        <div key={task.id} className="bg-white border border-slate-200 p-4 rounded-2xl flex flex-col gap-3 transition-all duration-300 shadow-sm hover:shadow-md">

          <div className="flex gap-4 items-start">
            <div className={`w-16 h-12 rounded-xl shrink-0 border relative overflow-hidden flex items-center justify-center ${task.status === 'completed' ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-red-500/20 bg-red-500/5'}`}>
              {task.status === 'completed' ? <CheckCircle2 className="w-5 h-5 text-emerald-500" /> : <XOctagon className="w-5 h-5 text-red-500" />}
            </div>

            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-bold text-slate-900 truncate leading-relaxed" title={taskTitle(task)}>{taskTitle(task)}</h4>
              {taskTitle(task) !== task.url && (
                <p className="text-[11px] text-slate-400 truncate" title={task.url}>{task.url}</p>
              )}
              <div className="text-xs text-slate-500 flex gap-2 mt-1">
                <span className="capitalize">{task.options.engine === 'aria2' ? t('FILE_DOWNLOAD') : isTwitchTask(task) ? t('TWITCH_MODE') : task.options.format}</span>
                <span>•</span>
                <span>{task.options.ghostMode ? t('GHOST_ON') : t('GHOST_OFF')}</span>
                {task.size && (<><span>•</span><span>{task.size}</span></>)}
                {task.finishedAt && (<><span>•</span><span>{new Date(task.finishedAt).toLocaleString()}</span></>)}
              </div>
            </div>

            {task.status === 'completed' && task.destination && (
              <>
                <button
                  onClick={() => onOpenFile(task.id)}
                  className="p-2 text-slate-400 hover:bg-cyan-50 hover:text-cyan-700 rounded-lg transition-all duration-300"
                  title={t('OPEN_FILE')}
                  aria-label={t('OPEN_FILE')}
                >
                  <ExternalLink className="w-4 h-4" />
                </button>
                <button
                  onClick={() => onShowInFolder(task.id)}
                  className="p-2 text-slate-400 hover:bg-cyan-50 hover:text-cyan-700 rounded-lg transition-all duration-300"
                  title={t('SHOW_IN_FOLDER')}
                  aria-label={t('SHOW_IN_FOLDER')}
                >
                  <FolderOpen className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setChecksumFor(checksumFor === task.id ? null : task.id)}
                  className={`p-2 rounded-lg transition-all duration-300 ${checksumFor === task.id ? 'bg-indigo-50 text-indigo-700' : 'text-slate-400 hover:bg-indigo-50 hover:text-indigo-700'}`}
                  title={t('CHECKSUM_VERIFY')}
                  aria-label={t('CHECKSUM_VERIFY')}
                  aria-expanded={checksumFor === task.id}
                >
                  <Fingerprint className="w-4 h-4" />
                </button>
                {VIDEO_FILE.test(task.destination) && (
                  <button
                    onClick={() => onCut(task)}
                    className="p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 rounded-lg transition-all duration-300"
                    title={t('CUT_VIDEO')}
                    aria-label={t('CUT_VIDEO')}
                  >
                    <Scissors className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
            
            <button
                onClick={() => onRedownload(task)}
                className="p-2 text-slate-400 hover:bg-indigo-50 hover:text-indigo-700 rounded-lg transition-all duration-300"
                title={t('REDOWNLOAD')}
                aria-label={t('REDOWNLOAD')}
              >
                <RotateCcw className="w-4 h-4" />
            </button>
            <button
                onClick={() => onRemove(task.id)}
                className="p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 rounded-lg transition-all duration-300 group"
                title={t('HISTORY_REMOVE_KEEP_FILE')}
                aria-label={t('HISTORY_REMOVE_KEEP_FILE')}
              >
                <Trash2 className="w-4 h-4" />
            </button>
          </div>

          {isTwitchTask(task) && <TwitchReport task={task} onReencode={onReencode} t={t} />}

          {checksumFor === task.id && task.status === 'completed' && <ChecksumPanel task={task} t={t} />}

          <div className="mt-2">
            {task.status === 'error' ? (() => {
              const twitchError = isTwitchTask(task) ? twitchErrorText(task.errorMsg || '', t) : null;
              const err = twitchError ? { icon: <AlertTriangle/>, text: twitchError, color: 'text-red-600' } : getHumanError(task.errorMsg || '');
              return (
                <div className="flex items-center gap-2 p-2 rounded-lg border bg-red-500/10 border-red-500/20">
                  <span className={`[&>svg]:w-4 [&>svg]:h-4 ${err.color}`}>
                    {err.icon}
                  </span>
                  <span className={`text-xs ${err.color}`}>
                    {err.text}
                  </span>
                </div>
              );
            })() : (
               <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 rounded-lg text-xs font-mono text-slate-600 border border-slate-200 break-all shadow-sm">
                  <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                  {task.destination || task.options.outputFolder || t('DESTINATION_FOLDER')}
               </div>
            )}
          </div>
          
        </div>
      ))}
    </div>
  );
}
