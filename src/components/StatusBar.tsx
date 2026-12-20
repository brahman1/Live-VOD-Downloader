import { ArrowDown, Clock, Gauge, HardDrive, Terminal } from 'lucide-react';
import { AppSettings, DownloadTask } from '../types';
import { Translator, Language } from '../App';
import { formatBytes, parseRate, statusGroup } from '../taskDisplay';

interface StatusBarProps {
  tasks: DownloadTask[];
  settings: AppSettings | null;
  queueHeld: boolean;
  /** Free bytes on the drive of the download folder; null when unknown. */
  freeSpace: number | null;
  folder: string;
  logCount: number;
  appVersion: string;
  onOpenLogs: () => void;
  onOpenSettings: () => void;
  t: Translator;
  language: Language;
}

const ITEM = 'flex items-center gap-1.5 whitespace-nowrap [&>svg]:w-3.5 [&>svg]:h-3.5 [&>svg]:shrink-0';
const LINK = `${ITEM} rounded px-1 -mx-1 hover:text-ink hover:bg-raised`;

/** What the app is doing right now, always in view. */
export default function StatusBar({ tasks, settings, queueHeld, freeSpace, folder, logCount, appVersion, onOpenLogs, onOpenSettings, t, language }: StatusBarProps) {
  const active = tasks.filter(task => statusGroup(task) === 'active');
  const waiting = tasks.filter(task => statusGroup(task) === 'waiting').length;
  const rate = active.reduce((sum, task) => sum + parseRate(task.speed), 0);
  const drive = /^[a-z]:/i.test(folder) ? folder.slice(0, 2).toUpperCase() : '';

  return (
    <footer className="h-[30px] shrink-0 flex items-center gap-4 px-3.5 bg-sidebar border-t border-line text-xs text-ink2 overflow-hidden">
      <span className={`${ITEM} font-semibold text-ink`}>
        <ArrowDown className="text-accent" /> {formatBytes(rate, language)}/s
      </span>
      <span className={ITEM}>
        {t('STATUS_COUNTS').replace('{active}', String(active.length)).replace('{waiting}', String(waiting))}
      </span>
      {settings && (
        <button type="button" onClick={onOpenSettings} className={LINK}>
          <Gauge />
          {settings.speedLimitKBps > 0
            ? t('STATUS_LIMIT').replace('{0}', `${formatBytes(settings.speedLimitKBps * 1024, language)}/s`)
            : t('STATUS_NO_LIMIT')}
        </button>
      )}
      {settings?.scheduleEnabled && (
        <button type="button" onClick={onOpenSettings} className={`${LINK} ${queueHeld ? 'text-warn' : ''}`}>
          <Clock />
          {t(queueHeld ? 'STATUS_SCHEDULE_HELD' : 'STATUS_SCHEDULE').replace('{start}', settings.scheduleStart).replace('{stop}', settings.scheduleStop)}
        </button>
      )}

      <span className="flex-1" />

      <button type="button" onClick={onOpenLogs} className={LINK}>
        <Terminal /> {t('STATUS_LOGS')}{logCount > 0 && <span className="text-ink3">{logCount}</span>}
      </button>
      {freeSpace !== null && (
        <span className={ITEM} title={folder}>
          <HardDrive /> {t(drive ? 'STATUS_FREE_ON' : 'STATUS_FREE').replace('{0}', formatBytes(freeSpace, language)).replace('{1}', drive)}
        </span>
      )}
      <span className="text-ink3 whitespace-nowrap">v{appVersion}</span>
    </footer>
  );
}
