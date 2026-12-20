import { DownloadCategory, DownloadTask } from './types';

export const CATEGORIES: DownloadCategory[] = ['video', 'music', 'documents', 'compressed', 'programs', 'images', 'other'];

export type CategoryChoice = DownloadCategory | 'all';

/** Category of a task; tasks saved before categories existed are guessed. */
export function taskCategory(task: DownloadTask): DownloadCategory {
  if (task.options.category) return task.options.category;
  if (task.options.engine === 'aria2') return 'other';
  return task.options.format === 'audio' ? 'music' : 'video';
}
