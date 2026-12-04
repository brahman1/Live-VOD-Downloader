import { DownloadCategory, DownloadTask } from '../types';
import { Translator } from '../App';

export const CATEGORIES: DownloadCategory[] = ['video', 'music', 'documents', 'compressed', 'programs', 'images', 'other'];

export type CategoryChoice = DownloadCategory | 'all';

/** Category of a task; tasks saved before categories existed are guessed. */
export function taskCategory(task: DownloadTask): DownloadCategory {
  if (task.options.category) return task.options.category;
  if (task.options.engine === 'aria2') return 'other';
  return task.options.format === 'audio' ? 'music' : 'video';
}

interface CategoryFilterProps {
  tasks: DownloadTask[];
  value: CategoryChoice;
  onChange: (value: CategoryChoice) => void;
  t: Translator;
}

/** IDM-style category chips; only categories that have downloads are shown. */
export default function CategoryFilter({ tasks, value, onChange, t }: CategoryFilterProps) {
  const counts = new Map<DownloadCategory, number>();
  for (const task of tasks) {
    const category = taskCategory(task);
    counts.set(category, (counts.get(category) || 0) + 1);
  }
  const present = CATEGORIES.filter(category => counts.has(category));
  if (present.length < 2 && value === 'all') return null;

  const chip = (key: CategoryChoice, label: string, count: number) => (
    <button
      key={key}
      onClick={() => onChange(key)}
      aria-pressed={value === key}
      className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
        value === key ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400'
      }`}
    >
      {label} <span className="opacity-70">{count}</span>
    </button>
  );

  return (
    <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label={t('CATEGORIES')}>
      {chip('all', t('CAT_ALL'), tasks.length)}
      {present.map(category => chip(category, t(`CAT_${category.toUpperCase()}`), counts.get(category) || 0))}
    </div>
  );
}
