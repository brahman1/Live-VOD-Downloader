/**
 * The watch of the main list of channels, for as long as the app runs.
 *
 * Every channel is asked at each interval, also one that is live or being recorded: this is how
 * the end of a live, then the next one, are seen. What to record is decided by the main process
 * (electron/live-recorder.js); nothing here has to be remembered from one check to the next.
 */
export interface WatchPatch {
  status: 'waiting' | 'live' | 'error' | 'checking';
  recordingTaskId?: string;
  lastChecked?: string;
}

interface Watched {
  id: string;
  url: string;
  status: string;
  recordingTaskId?: string;
}

interface Answer {
  state: 'live' | 'offline' | 'unknown' | 'recording';
  liveId?: string;
  id?: string;
}

export interface WatchLinks<T extends Watched> {
  /** The list as it is now. */
  channels: () => T[];
  update: (id: string, patch: WatchPatch) => void;
  check: (url: string) => Promise<Answer>;
  /** Asks for a recording; gives its id, or nothing when it is refused. */
  record: (channel: T, liveId?: string) => Promise<string | undefined>;
  /** Whether the user and the plan let this channel record by itself. */
  records: (channel: T) => boolean;
  clock?: () => string;
}

export class ChannelWatch<T extends Watched> {
  private checking = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private links: WatchLinks<T>) {}

  /** Checks one channel; does nothing while a check of it is still running. */
  async check(id: string): Promise<void> {
    const { channels, update, check, record, records, clock = () => new Date().toLocaleTimeString() } = this.links;
    const channel = channels().find(item => item.id === id);
    if (!channel || this.checking.has(id)) return;
    this.checking.add(id);
    try {
      // A channel known to be live stays shown as live while it is asked again.
      if (channel.status !== 'live') update(id, { status: 'checking', recordingTaskId: channel.recordingTaskId });
      let patch: WatchPatch = { status: 'error' };
      try {
        const answer = await check(channel.url);
        if (answer.state === 'recording') patch = { status: 'live', recordingTaskId: answer.id };
        else if (answer.state === 'offline') patch = { status: 'waiting' };
        else if (answer.state === 'live') {
          patch = { status: 'live' };
          // As it is now: turned off, or removed, while the site was answering?
          const now = channels().find(item => item.id === id);
          if (now && records(now)) patch.recordingTaskId = await record(now, answer.liveId);
        }
      } catch { /* shown as a failed check, tried again at the next interval */ }
      update(id, { recordingTaskId: undefined, ...patch, lastChecked: clock() });
    } finally {
      this.checking.delete(id);
    }
  }

  checkAll(): void {
    for (const channel of this.links.channels()) void this.check(channel.id);
  }

  /** A download has ended. After a completed recording its channel is checked at once: it may be live again. */
  ended(taskId: string, completed: boolean): void {
    const channel = this.links.channels().find(item => item.recordingTaskId === taskId);
    if (!channel) return;
    this.links.update(channel.id, { status: 'waiting', recordingTaskId: undefined });
    // After a failure the next interval is soon enough.
    if (completed) void this.check(channel.id);
  }

  /** Checks all channels at this interval, until stop() or another start(). */
  start(intervalMs: number): void {
    this.stop();
    this.timer = setInterval(() => this.checkAll(), intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Checks running now (for the tests: it must come back to 0). */
  get busy(): number {
    return this.checking.size;
  }
}
