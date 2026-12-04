import { DownloadTask } from './types';

/** Best human-readable name: known title, then file name, then the URL. */
export function taskTitle(task: Pick<DownloadTask, 'title' | 'destination' | 'url'>): string {
  if (task.title && task.title.trim()) return task.title.trim();
  if (task.destination) {
    const fileName = task.destination.split(/[\\/]/).pop();
    if (fileName) return fileName;
  }
  return task.url;
}
