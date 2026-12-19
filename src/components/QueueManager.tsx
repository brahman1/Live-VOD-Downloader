import { useState } from 'react';
import { DownloadTask, AppSettings } from '../types';
import { XCircle, Play, AlertCircle, HardDrive, ShieldAlert, WifiOff, FileVideo, Pause, AlertTriangle, Lock, Trash2, ChevronUp, ChevronDown, ChevronsUp, Clock } from 'lucide-react';
import { Translator, QueueDirection } from '../App';
import CategoryFilter, { CategoryChoice, taskCategory } from './CategoryFilter';
import { taskTitle } from '../taskDisplay';
import { isTwitchTask } from './TwitchReport';

interface QueueManagerProps {
  tasks: DownloadTask[];
  onCancel: (id: string) => void;
  onStopLive: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, direction: QueueDirection) => void;
  /** Waiting ids in the order they will start. */
  queueOrder: string[];
  /** True outside the scheduled hours: nothing new starts. */
  queueHeld: boolean;
  settings: AppSettings | null;
  t: Translator;
}

/** Running first, then waiting in start order, then paused (newest first). */
function sortForQueue(tasks: DownloadTask[], queueOrder: string[]) {
  const position = new Map(queueOrder.map((id, index) => [id, index]));
  const rank = (task: DownloadTask) => {
    if (task.status === 'paused') return 2;
    return position.has(task.id) ? 1 : 0;
  };
  return tasks.slice().sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    if (rank(a) === 1) return position.get(a.id)! - position.get(b.id)!;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}

// Lives restart from "now" when resumed, so they get Stop & save instead of pause.
const isPausable = (task: DownloadTask) => !task.options.isLive;

/** IDM-style view of which parts of the file are already downloaded. */
function SegmentBar({ segments }: { segments: number[] }) {
  return (
    <div className="flex gap-px h-2.5 rounded overflow-hidden bg-slate-100 border border-slate-200" aria-hidden="true">
      {segments.map((done, index) => (
        <div
          key={index}
          className="flex-1 bg-cyan-500 transition-opacity duration-500"
          style={{ opacity: 0.12 + done * 0.88 }}
        />
      ))}
    </div>
  );
}

export default function QueueManager({ tasks: allTasks, onCancel, onStopLive, onPause, onResume, onRemove, onMove, queueOrder, queueHeld, settings, t }: QueueManagerProps) {
  const [category, setCategory] = useState<CategoryChoice>('all');
  const tasks = sortForQueue(
    category === 'all' ? allTasks : allTasks.filter(task => taskCategory(task) === category),
    queueOrder
  );
  const waitingPosition = new Map(queueOrder.map((id, index) => [id, index]));


  const getHumanError = (errorMsg: string) => {
    if (errorMsg.includes('FREE_QUOTA_EXHAUSTED')) return { icon: <Lock/>, text: t('ERR_FREE_QUOTA'), color: 'text-purple-400' };
    if (errorMsg.includes('ARIA2_MISSING')) return { icon: <AlertCircle/>, text: t('ERR_ARIA2_MISSING'), color: 'text-red-400' };
    if (errorMsg.includes('ARIA2_PROXY_UNSUPPORTED')) return { icon: <ShieldAlert/>, text: t('ERR_ARIA2_PROXY'), color: 'text-amber-500' };
    if (errorMsg.includes('ARIA2_TORRENT_PROXY')) return { icon: <ShieldAlert/>, text: t('ERR_TORRENT_PROXY'), color: 'text-amber-500' };
    if (errorMsg.startsWith('ARIA2|32|')) return { icon: <AlertCircle/>, text: t('ERR_CHECKSUM_MISMATCH'), color: 'text-red-500' };
    if (errorMsg.startsWith('ARIA2')) return { icon: <AlertCircle/>, text: t('ERR_ARIA2_FAILED'), color: 'text-red-400' };
    if (errorMsg.includes('SUB_ONLY')) return { icon: <Lock/>, text: t('SUB_ONLY'), color: 'text-purple-400' };
    if (errorMsg.includes('RESTRICTED')) return { icon: <ShieldAlert/>, text: t('RESTRICTED'), color: 'text-orange-400' };
    if (errorMsg.includes('IP_BLOCKED')) return { icon: <ShieldAlert/>, text: t('IP_BLOCKED'), color: 'text-red-400' };
    if (errorMsg.includes('DISK_FULL')) return { icon: <HardDrive/>, text: t('DISK_FULL'), color: 'text-red-500' };
    if (errorMsg.includes('OFFLINE')) return { icon: <WifiOff/>, text: t('OFFLINE'), color: 'text-slate-400' };
    if (errorMsg.includes('FFMPEG_MISSING')) return { icon: <AlertCircle/>, text: t('FFMPEG_MISSING'), color: 'text-red-400' };
    if (errorMsg.includes('LIVE_START_TIMEOUT')) return { icon: <WifiOff/>, text: t('ERR_LIVE_START_TIMEOUT'), color: 'text-orange-500' };
    if (errorMsg.includes('NEEDS_COOKIES')) return { icon: <ShieldAlert/>, text: t('ERR_NEEDS_COOKIES'), color: 'text-amber-500' };
    if (errorMsg.includes('PLATFORM_BLOCKED')) return { icon: <Lock/>, text: t('ERR_PLATFORM_BLOCKED'), color: 'text-red-400' };
    if (errorMsg.includes('Annulé') || errorMsg.includes('CANCELED')) return { icon: <XCircle/>, text: t('CANCELED'), color: 'text-slate-400' };
    return { icon: <AlertCircle />, text: t('SYSTEM_ERROR'), color: 'text-red-400' };
  };

  if (allTasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-slate-500 animate-in fade-in bg-white border border-slate-200 rounded-3xl shadow-sm">
        <div className="w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center mb-6 border border-slate-200">
          <FileVideo className="w-10 h-10 text-slate-400" />
        </div>
        <h3 className="text-xl font-extrabold text-slate-800">{t('QUEUE_EMPTY')}</h3>
        <p className="text-sm mt-2 font-medium text-slate-500">{t('QUEUE_EMPTY_DESC')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in flex-1 overflow-y-auto pr-2 pb-20">
      <h2 className="text-xl font-black text-slate-900 mb-4">{t('ACTIVE_DOWNLOADS')}</h2>

      {queueHeld && (
        <div role="status" className="flex items-center gap-2 p-3 mb-2 bg-indigo-50 border border-indigo-200 rounded-xl text-sm font-bold text-indigo-800">
          <Clock className="w-4 h-4 shrink-0" />
          {t('QUEUE_HELD')
            .replace('{start}', settings?.scheduleStart || '')
            .replace('{stop}', settings?.scheduleStop || '')}
        </div>
      )}

      <CategoryFilter tasks={allTasks} value={category} onChange={setCategory} t={t} />

      {tasks.map((task) => (
        <div key={task.id} className="bg-white border border-slate-200/90 p-4 rounded-2xl flex flex-col gap-3 transition-all duration-300 shadow-sm hover:shadow-md hover:border-slate-300">

          {/* Top row: thumbnail + meta */}
          <div className="flex gap-4 items-start">
            {/* Thumbnail placeholder */}
            <div className="w-24 h-16 bg-slate-100 rounded-xl shrink-0 border border-slate-200 relative overflow-hidden flex items-center justify-center shadow-sm">
              <div className="absolute inset-0 bg-gradient-to-tr from-cyan-100/50 to-purple-100/50"></div>
              <Play className="w-5 h-5 text-slate-400" />
              {task.options.isLive && (
                <div className="absolute top-1 left-1 bg-red-500 px-1.5 py-0.5 rounded text-[10px] font-bold text-white shadow-md shadow-red-500/20">LIVE</div>
              )}
            </div>

            {/* URL + format meta */}
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-bold text-slate-900 truncate leading-relaxed" title={taskTitle(task)}>{taskTitle(task)}</h4>
              {taskTitle(task) !== task.url && (
                <p className="text-[11px] text-slate-400 truncate" title={task.url}>{task.url}</p>
              )}
              <div className="text-xs text-slate-500 flex gap-2 mt-1">
                <span className="capitalize">{task.options.engine === 'aria2' ? t('FILE_DOWNLOAD') : isTwitchTask(task) ? t('TWITCH_MODE') : task.options.format}</span>
                <span>•</span>
                <span>{task.options.ghostMode ? t('GHOST_ON') : t('GHOST_OFF')}</span>
              </div>
            </div>
          </div>

          {/* Control Buttons — always below, never overflow */}
          <div className="flex items-center gap-2">
            {(task.status === 'pending' || task.status === 'downloading' || task.status === 'paused') && !task.speed?.includes(t('SAVING')) && (
              <>
                {waitingPosition.has(task.id) && (
                  <div className="flex items-center gap-1 mr-1" role="group" aria-label={t('QUEUE_POSITION').replace('{n}', String(waitingPosition.get(task.id)! + 1))}>
                    <span className="text-[11px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md px-1.5 py-1">
                      #{waitingPosition.get(task.id)! + 1}
                    </span>
                    <button onClick={() => onMove(task.id, 'top')} disabled={waitingPosition.get(task.id) === 0} title={t('MOVE_TOP')} aria-label={t('MOVE_TOP')} className="p-1 rounded-md text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer">
                      <ChevronsUp className="w-4 h-4" />
                    </button>
                    <button onClick={() => onMove(task.id, 'up')} disabled={waitingPosition.get(task.id) === 0} title={t('MOVE_UP')} aria-label={t('MOVE_UP')} className="p-1 rounded-md text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer">
                      <ChevronUp className="w-4 h-4" />
                    </button>
                    <button onClick={() => onMove(task.id, 'down')} disabled={waitingPosition.get(task.id) === queueOrder.length - 1} title={t('MOVE_DOWN')} aria-label={t('MOVE_DOWN')} className="p-1 rounded-md text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer">
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {isPausable(task) && (
                  task.status !== 'paused' ? (
                    <button
                      onClick={() => onPause(task.id)}
                      className="flex items-center gap-1.5 py-1.5 px-3 bg-yellow-500/10 text-yellow-400 hover:bg-yellow-500/20 hover:text-yellow-300 rounded-lg transition-all duration-300 cursor-pointer group text-xs border border-transparent hover:border-yellow-500/30 hover:shadow-[0_5px_15px_rgba(234,179,8,0.3)] hover:-translate-y-0.5"
                      title={t('PAUSE_BTN')}
                    >
                      <Pause className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                      <span className="font-medium">{t('PAUSE_BTN')}</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => onResume(task.id)}
                      className="flex items-center gap-1.5 py-1.5 px-3 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 rounded-lg transition-all duration-300 cursor-pointer group text-xs border border-transparent hover:border-emerald-500/30 hover:shadow-[0_5px_15px_rgba(16,185,129,0.3)] hover:-translate-y-0.5"
                      title={t('RESUME_BTN')}
                    >
                      <Play className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                      <span className="font-medium">{t('RESUME_BTN')}</span>
                    </button>
                  )
                )}
                <button
                  onClick={() => task.options.isLive ? onStopLive(task.id) : onCancel(task.id)}
                  className="flex items-center gap-1.5 py-1.5 px-3 bg-red-500/10 text-red-400 hover:bg-red-500/20 hover:text-red-300 rounded-lg transition-all duration-300 cursor-pointer group text-xs border border-transparent hover:border-red-500/30 shadow-sm hover:shadow-[0_5px_15px_rgba(239,68,68,0.4)] hover:-translate-y-0.5"
                  title={task.options.isLive ? 'Stop & save' : t('CANCEL_BTN')}
                >
                  <XCircle className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                  <span className="font-medium">{task.options.isLive ? 'Stop & save' : t('CANCEL_BTN')}</span>
                </button>
              </>
            )}
            
            {(task.status === 'completed' || task.status === 'error' || task.status === 'pending' || task.status === 'downloading' || task.status === 'paused') && (
              <button
                onClick={() => onRemove(task.id)}
                className="flex items-center gap-1.5 py-1.5 px-3 bg-white text-slate-600 hover:bg-red-50 hover:text-red-600 rounded-lg transition-all duration-300 cursor-pointer group text-xs border border-slate-200 hover:border-red-200 shadow-sm"
                title={t('REMOVE_BTN')}
              >
                <Trash2 className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                <span className="font-bold">{t('REMOVE_BTN')}</span>
              </button>
            )}
          </div>

          {/* Dynamic Status Section */}
          {task.status === 'error' && (() => {
            const err = getHumanError(task.errorMsg || '');
            const isSubOnly = (task.errorMsg || '').includes('SUB_ONLY');
            return (
              <div className={`flex items-center gap-2 p-2 rounded-lg border ${isSubOnly ? 'bg-purple-500/10 border-purple-500/20' : 'bg-red-500/10 border-red-500/20'}`}>
                <span className={`[&>svg]:w-4 [&>svg]:h-4 ${err.color}`}>
                  {err.icon}
                </span>
                <span className={`text-xs ${err.color}`}>
                  {err.text}
                </span>
              </div>
            );
          })()}

          {task.status === 'completed' && (
            <div className="text-sm font-medium text-emerald-400 flex items-center gap-2">
              <div className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse"></div>
              {t('SUCCESS_MSG')}
            </div>
          )}

          {task.status === 'paused' && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-medium text-yellow-400">
                <span className="animate-pulse">{t('PAUSE_BTN')}...</span>
                <span>{task.progress}%</span>
              </div>
              <div className="flex items-center gap-2 p-2 bg-yellow-500/10 rounded-lg border border-yellow-500/20 shadow-[0_0_10px_rgba(234,179,8,0.1)]">
                <AlertTriangle className="w-4 h-4 text-yellow-500 shrink-0" />
                <span className="text-xs text-yellow-400">
                  {task.interrupted ? t('PAUSE_INTERRUPTED') : isPausable(task) ? t('PAUSE_VIDEO_WARNING') : t('PAUSE_WARNING')}
                </span>
              </div>
            </div>
          )}

          {(task.status === 'downloading' || task.status === 'pending') && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-bold text-cyan-600">
                <span className="animate-pulse">
                  {task.progress === 0 && /En attente|Queued|Connexion|Connecting|Flux détecté|Stream detected/.test(task.speed || '') ? task.speed : task.status === 'pending' ? t('STATUS_QUEUED') : t('RECORDING')}
                </span>
                <span>{task.progress}%</span>
              </div>
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200 shadow-inner">
                <div
                  className="bg-gradient-to-r from-cyan-500 to-purple-500 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${Math.max(5, task.progress)}%` }}
                />
              </div>
              {task.segments && task.segments.length > 0 && (
                <SegmentBar segments={task.segments} />
              )}
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>
                  {task.speed || t('CALCULATING')}
                  {task.connections ? ` · ${task.connections} ${t('CONNECTIONS')}` : ''}
                </span>
                <span>{task.size || '---'}</span>
                <span>{task.eta}</span>
              </div>
            </div>
          )}

        </div>
      ))}
    </div>
  );
}
