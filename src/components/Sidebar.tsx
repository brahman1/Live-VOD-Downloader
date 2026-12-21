import { ReactNode } from 'react';
import { trialText } from '../plan';
import { Archive, ArrowDown, Check, Clock, File, FileText, Film, Image, List, Music, Package, Radio, Settings as SettingsIcon, Wrench } from 'lucide-react';
import { DownloadCategory, DownloadTask } from '../types';
import { ChannelSummary } from './SocialHub';
import { Translator } from '../App';
import { CATEGORIES, CategoryChoice, taskCategory } from '../categories';
import { StatusFilter } from './DownloadList';
import { statusGroup } from '../taskDisplay';
import { APP_NAME, Button, Logo, cx } from './ui';

export type View = 'downloads' | 'channels' | 'tools' | 'settings';

const CATEGORY_ICONS: Record<DownloadCategory, typeof Film> = {
  video: Film, music: Music, documents: FileText, compressed: Archive, programs: Package, images: Image, other: File,
};

function NavItem({ active, onClick, icon, children, count }: { active: boolean; onClick: () => void; icon: ReactNode; children: ReactNode; count?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'w-full flex items-center gap-2.5 h-[30px] px-2 rounded-md text-left transition-colors [&>svg]:w-4 [&>svg]:h-4 [&>svg]:shrink-0',
        active ? 'bg-accent-soft text-ink font-semibold [&>svg]:text-accent' : 'text-ink2 hover:bg-raised hover:text-ink',
      )}
    >
      {icon}
      <span className="flex-1 min-w-0 truncate">{children}</span>
      {count !== undefined && count !== 0 && <span className="text-xs text-ink3 font-normal">{count}</span>}
    </button>
  );
}

interface SidebarProps {
  view: View;
  statusFilter: StatusFilter;
  category: CategoryChoice;
  onShowDownloads: (status: StatusFilter, category: CategoryChoice) => void;
  onView: (view: View) => void;
  tasks: DownloadTask[];
  channels: ChannelSummary[];
  licenseStatus: string;
  trialDaysLeft: number;
  onOpenLicense: () => void;
  t: Translator;
}

export default function Sidebar({ view, statusFilter, category, onShowDownloads, onView, tasks, channels, licenseStatus, trialDaysLeft, onOpenLicense, t }: SidebarProps) {
  const onDownloads = view === 'downloads';
  const count = (group: StatusFilter) => tasks.filter(task => group === 'all' || statusGroup(task) === group).length;
  const byCategory = new Map<DownloadCategory, number>();
  for (const task of tasks) byCategory.set(taskCategory(task), (byCategory.get(taskCategory(task)) || 0) + 1);
  // Live channels first; the full list is on the Channels screen.
  const shownChannels = [...channels].sort((a, b) => Number(b.live) - Number(a.live)).slice(0, 6);

  const statuses: Array<{ id: StatusFilter; label: string; icon: ReactNode }> = [
    { id: 'all', label: t('NAV_ALL'), icon: <List /> },
    { id: 'active', label: t('NAV_ACTIVE'), icon: <ArrowDown /> },
    { id: 'waiting', label: t('NAV_WAITING'), icon: <Clock /> },
    { id: 'done', label: t('NAV_DONE'), icon: <Check /> },
  ];

  return (
    <nav aria-label={t('NAV_LABEL')} className="w-[204px] shrink-0 bg-sidebar border-r border-line flex flex-col p-2.5 min-h-0">
      <div className="sidebar-head app-drag flex items-center gap-2 px-2 pt-1 pb-3.5 text-[19px] font-semibold tracking-tight text-ink">
        <Logo className="w-6 h-6 text-accent" /> {APP_NAME}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto space-y-0.5 -mx-1 px-1">
        {statuses.map(item => (
          <NavItem
            key={item.id}
            active={onDownloads && category === 'all' && statusFilter === item.id}
            onClick={() => onShowDownloads(item.id, 'all')}
            icon={item.icon}
            count={count(item.id)}
          >
            {item.label}
          </NavItem>
        ))}

        {byCategory.size > 1 && (
          <>
            <h2 className="px-2 pt-4 pb-1 text-[11px] font-semibold text-ink3">{t('CATEGORIES')}</h2>
            {CATEGORIES.filter(id => byCategory.has(id)).map(id => {
              const Icon = CATEGORY_ICONS[id];
              return (
                <NavItem key={id} active={onDownloads && category === id} onClick={() => onShowDownloads('all', id)} icon={<Icon />} count={byCategory.get(id)}>
                  {t(`CAT_${id.toUpperCase()}`)}
                </NavItem>
              );
            })}
          </>
        )}

        <h2 className="px-2 pt-4 pb-1 text-[11px] font-semibold text-ink3">{t('NAV_WATCH_GROUP')}</h2>
        <NavItem active={view === 'channels'} onClick={() => onView('channels')} icon={<Radio />} count={channels.length}>
          {t('NAV_CHANNELS')}
        </NavItem>
        {shownChannels.map(channel => (
          <button
            key={channel.id}
            type="button"
            onClick={() => onView('channels')}
            className="w-full flex items-center gap-2.5 h-[26px] px-2 rounded-md text-left text-xs text-ink2 hover:bg-raised hover:text-ink"
          >
            <span className={cx('w-1.5 h-1.5 mx-[5px] rounded-full shrink-0', channel.live ? 'bg-live ring-[3px] ring-live/20' : 'bg-ink3')} />
            <span className="flex-1 min-w-0 truncate">{channel.name}</span>
            {channel.live && <span className="text-[11px] text-live font-semibold">{t('LIVE')}</span>}
          </button>
        ))}
      </div>

      <div className="pt-2 space-y-0.5">
        <NavItem active={view === 'tools'} onClick={() => onView('tools')} icon={<Wrench />}>{t('TAB_TOOLS')}</NavItem>
        <NavItem active={view === 'settings'} onClick={() => onView('settings')} icon={<SettingsIcon />}>{t('SETTINGS_TITLE')}</NavItem>

        {licenseStatus === 'FREE' || licenseStatus === 'TRIAL' ? (
          <div className="mt-2 p-2.5 rounded-lg border border-line bg-surface">
            <p className="text-xs font-semibold text-ink">{t(licenseStatus === 'TRIAL' ? 'PLAN_TRIAL' : 'PLAN_FREE')}</p>
            <p className="text-xs text-ink2">{licenseStatus === 'TRIAL' ? trialText(t, trialDaysLeft) : t('PLAN_FREE_DESC')}</p>
            <Button variant={licenseStatus === 'TRIAL' ? 'secondary' : 'primary'} size="sm" className="w-full mt-2" onClick={onOpenLicense}>{t('PLAN_ACTIVATE')}</Button>
          </div>
        ) : (
          <button type="button" onClick={onOpenLicense} className="px-2 pt-2 text-left text-[11px] text-ink3 hover:text-ink2 rounded">{t(`VERSION_${licenseStatus}`)}</button>
        )}
      </div>
    </nav>
  );
}
