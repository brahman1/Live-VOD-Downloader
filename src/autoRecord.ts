/**
 * How many channels may have automatic recording on. Everything that turns it on goes through
 * here: a new channel, the switch of a channel, "Record all", an import.
 *
 * The limit only refuses to turn more channels on. It never turns one off, and never limits how
 * many channels the list holds: someone already above it keeps every channel they had on.
 */
export interface AutoRecordChannel {
  id: string;
  url: string;
  enabled: boolean;
}

export interface AutoRecordLimit {
  /** Channels the plan records automatically (electron/plan.js, maxChannels). */
  max: number;
  /** Addresses of the previous list, recorded by the main process: they count too. */
  previousList?: string[];
}

const sameAddress = (url: string) => url.trim().toLowerCase().replace(/\/+$/, '');

/** Channels with automatic recording on, in both lists. The same channel in both counts once. */
export function autoRecordCount(channels: AutoRecordChannel[], { max, previousList = [] }: AutoRecordLimit): number {
  const on = channels.filter(channel => channel.enabled);
  const known = new Set(on.map(channel => sameAddress(channel.url)));
  // The main process itself records no more than `max` channels of the previous list.
  return on.length + previousList.slice(0, max).filter(url => !known.has(sameAddress(url))).length;
}

/** How many more channels can be turned on: 0 at the limit and above it. */
export function autoRecordRoom(channels: AutoRecordChannel[], limit: AutoRecordLimit): number {
  return Math.max(0, limit.max - autoRecordCount(channels, limit));
}

/** Turns on the channels of `ids`, in that order, as far as the plan allows. */
export function turnOn<T extends AutoRecordChannel>(channels: T[], ids: string[], limit: AutoRecordLimit): { channels: T[]; turnedOn: string[]; refused: string[] } {
  const byId = new Map(channels.map(channel => [channel.id, channel]));
  const previous = new Set((limit.previousList || []).slice(0, limit.max).map(sameAddress));
  for (const channel of channels) if (channel.enabled) previous.delete(sameAddress(channel.url));
  const turnedOn: string[] = [];
  const refused: string[] = [];
  let room = autoRecordRoom(channels, limit);
  for (const id of new Set(ids)) {
    const channel = byId.get(id);
    if (!channel || channel.enabled) continue;
    // Already counted through the previous list: turning it on here adds no channel.
    const counted = previous.delete(sameAddress(channel.url));
    if (!counted && room === 0) { refused.push(id); continue; }
    if (!counted) room -= 1;
    turnedOn.push(id);
  }
  const on = new Set(turnedOn);
  return { channels: on.size ? channels.map(channel => (on.has(channel.id) ? { ...channel, enabled: true } : channel)) : channels, turnedOn, refused };
}

/** The followed channels that are not in the list yet, all with automatic recording off. */
export function importedChannels<T extends { url: string }>(channels: { url: string }[], followed: T[]): (T & { enabled: false })[] {
  const known = new Set(channels.map(channel => sameAddress(channel.url)));
  return followed.filter(channel => {
    const address = sameAddress(channel.url);
    if (known.has(address)) return false;
    known.add(address);
    return true;
  }).map(channel => ({ ...channel, enabled: false as const }));
}

/**
 * Whether a channel that is live gets recorded. The free version records its first channel only:
 * the others stay on from the trial and record again with Pro. With Pro, all of them record,
 * including those above the limit.
 */
export function recordsItself(channels: AutoRecordChannel[], id: string, { max, free }: { max: number; free: boolean }): boolean {
  const on = channels.filter(channel => channel.enabled);
  return (free ? on.slice(0, max) : on).some(channel => channel.id === id);
}
