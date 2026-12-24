/**
 * How many channels may have automatic recording on. Everything that turns it on goes through
 * here: a new channel, the switch of a channel, "Record all", an import.
 *
 * The limit only refuses to turn more channels on. It never turns one off, and never limits how
 * many channels the list holds: someone already above it keeps every channel they had on.
 */
import { autoRecorded, channelKey } from '../electron/watched-channels.js';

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

const ticked = (channels: AutoRecordChannel[]) => channels.filter(channel => channel.enabled).map(channel => channel.url);

/** Channels with automatic recording on, in both lists. The same channel, however written, counts once. */
export function autoRecordCount(channels: AutoRecordChannel[], { max, previousList = [] }: AutoRecordLimit): number {
  return autoRecorded({ main: ticked(channels), previous: previousList, max, free: false }).size;
}

/** How many more channels can be turned on: 0 at the limit and above it. */
export function autoRecordRoom(channels: AutoRecordChannel[], limit: AutoRecordLimit): number {
  return Math.max(0, limit.max - autoRecordCount(channels, limit));
}

/** Turns on the channels of `ids`, in that order, as far as the plan allows. */
export function turnOn<T extends AutoRecordChannel>(channels: T[], ids: string[], limit: AutoRecordLimit): { channels: T[]; turnedOn: string[]; refused: string[] } {
  const byId = new Map(channels.map(channel => [channel.id, channel]));
  const counted = autoRecorded({ main: ticked(channels), previous: limit.previousList, max: limit.max, free: false });
  const turnedOn: string[] = [];
  const refused: string[] = [];
  for (const id of new Set(ids)) {
    const channel = byId.get(id);
    if (!channel || channel.enabled) continue;
    const key = channelKey(channel.url);
    // Already counted (the previous list, or the same channel written differently): it adds none.
    if (!counted.has(key) && counted.size >= limit.max) { refused.push(id); continue; }
    counted.add(key);
    turnedOn.push(id);
  }
  const on = new Set(turnedOn);
  return { channels: on.size ? channels.map(channel => (on.has(channel.id) ? { ...channel, enabled: true } : channel)) : channels, turnedOn, refused };
}

/** The followed channels that are not in the list yet, all with automatic recording off. */
export function importedChannels<T extends { url: string }>(channels: { url: string }[], followed: T[]): (T & { enabled: false })[] {
  const known = new Set(channels.map(channel => channelKey(channel.url)));
  return followed.filter(channel => {
    const key = channelKey(channel.url);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  }).map(channel => ({ ...channel, enabled: false as const }));
}

/** The channels that record by themselves with this plan, both lists together (see watched-channels.js). */
export function recordingChannels(channels: AutoRecordChannel[], { max, previousList, free }: AutoRecordLimit & { free: boolean }): Set<string> {
  return autoRecorded({ main: ticked(channels), previous: previousList, max, free });
}

/** Whether this channel of the main list gets recorded when it is live. */
export function recordsItself(channels: AutoRecordChannel[], id: string, plan: AutoRecordLimit & { free: boolean }): boolean {
  const channel = channels.find(one => one.id === id);
  return Boolean(channel?.enabled) && recordingChannels(channels, plan).has(channelKey(channel!.url));
}
