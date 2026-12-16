import type { SyncSchedule } from '../../shared/types.js';
import type { TodayBriefDatabase } from '../db/database.js';

export function computeNextSyncAt(
  intervalMinutes: number,
  nowMs: number = Date.now(),
): string | null {
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
    return null;
  }
  return new Date(nowMs + Math.round(intervalMinutes) * 60_000).toISOString();
}

export function resolveSyncSchedule(
  db: TodayBriefDatabase,
  nowMs: number = Date.now(),
): SyncSchedule {
  const stored = db.getSyncSchedule();

  if (stored.interval_minutes <= 0) {
    if (stored.next_sync_at !== null || stored.interval_minutes !== 0) {
      return db.saveSyncSchedule({ interval_minutes: 0, next_sync_at: null });
    }
    return { interval_minutes: 0, next_sync_at: null };
  }

  if (stored.next_sync_at) {
    const nextMs = Date.parse(stored.next_sync_at);
    if (Number.isFinite(nextMs) && nextMs > nowMs) {
      return stored;
    }
  }

  const intervalMs = stored.interval_minutes * 60_000;
  let latestSyncedMs: number | null = null;
  for (const state of db.getSyncStates()) {
    if (!state.last_synced_at) continue;
    const ms = Date.parse(state.last_synced_at);
    if (Number.isFinite(ms) && (latestSyncedMs === null || ms > latestSyncedMs)) {
      latestSyncedMs = ms;
    }
  }

  const nextMs =
    latestSyncedMs !== null && latestSyncedMs + intervalMs > nowMs
      ? latestSyncedMs + intervalMs
      : nowMs + intervalMs;

  return db.saveSyncSchedule({
    interval_minutes: stored.interval_minutes,
    next_sync_at: new Date(nextMs).toISOString(),
  });
}

export function updateSyncScheduleInterval(
  db: TodayBriefDatabase,
  intervalMinutes: number,
  nowMs: number = Date.now(),
): SyncSchedule {
  return db.saveSyncSchedule({
    interval_minutes: intervalMinutes,
    next_sync_at: computeNextSyncAt(intervalMinutes, nowMs),
  });
}

export function advanceSyncScheduleAfterSync(
  db: TodayBriefDatabase,
  nowMs: number = Date.now(),
): SyncSchedule {
  const current = db.getSyncSchedule();
  return db.saveSyncSchedule({
    interval_minutes: current.interval_minutes,
    next_sync_at: computeNextSyncAt(current.interval_minutes, nowMs),
  });
}

export class SyncScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private isRunning = false;
  private stopped = false;

  constructor(
    private readonly db: TodayBriefDatabase,
    private readonly runSync: () => Promise<void>,
    private readonly graceMs: number = 2500,
  ) {}

  public start(): void {
    this.stopped = false;
    const schedule = resolveSyncSchedule(this.db);
    this.reschedule(schedule);
  }

  public reschedule(schedule: SyncSchedule): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.stopped || schedule.interval_minutes <= 0 || !schedule.next_sync_at) {
      return;
    }

    const targetMs = Date.parse(schedule.next_sync_at);
    if (!Number.isFinite(targetMs)) {
      return;
    }

    const delayMs = Math.max(0, targetMs - Date.now()) + this.graceMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.executeScheduledSync();
    }, delayMs);
  }

  public stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async executeScheduledSync(): Promise<void> {
    if (this.stopped || this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      await this.runSync();
    } catch (err) {
      console.error('[todaybrief] Auto-sync error:', err);
    } finally {
      this.isRunning = false;
      if (!this.stopped) {
        const nextSchedule = advanceSyncScheduleAfterSync(this.db);
        this.reschedule(nextSchedule);
      }
    }
  }
}
