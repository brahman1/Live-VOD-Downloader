export function liveAddress(url: string): string;
export function channelKey(url: string): string;
export function autoRecorded(lists: { main?: string[]; previous?: string[]; max: number; free: boolean }): Set<string>;
