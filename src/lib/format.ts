export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'never';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'unknown';

  const diffSec = Math.round((Date.now() - ms) / 1000);
  if (diffSec < 60) return `${Math.max(1, diffSec)}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays}d ago`;
}

/**
 * Formats elapsed time since `iso` with 1-second resolution for live-ticking UI labels.
 */
export function formatLiveElapsed(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return 'never';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'unknown';

  const totalSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (totalSec < 60) return `${totalSec}s ago`;

  const totalMin = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (totalSec < 3600) {
    return `${totalMin}m ${String(secs).padStart(2, '0')}s ago`;
  }

  const totalHr = Math.floor(totalSec / 3600);
  const mins = totalMin % 60;
  if (totalHr < 48) {
    return `${totalHr}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s ago`;
  }

  const days = Math.floor(totalHr / 24);
  const hrs = totalHr % 24;
  return `${days}d ${hrs}h ago`;
}

export function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function isSnoozedCluster(userState: string, snoozedUntil: string | null): boolean {
  if (userState !== 'snoozed') return false;
  if (!snoozedUntil) return true;
  const ms = Date.parse(snoozedUntil);
  return Number.isNaN(ms) || ms > Date.now();
}

export function computeSnoozeUntil(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

export function formatCountdown(targetIso: string | null, nowMs: number = Date.now()): string {
  if (!targetIso) return 'Off';
  const targetMs = Date.parse(targetIso);
  if (Number.isNaN(targetMs)) return 'Off';

  const remainingSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  if (remainingSec < 60) return `${remainingSec}s`;

  const totalMin = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  if (remainingSec < 3600) {
    return `${totalMin}m ${String(secs).padStart(2, '0')}s`;
  }

  const hrs = Math.floor(remainingSec / 3600);
  const mins = totalMin % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

export function formatIntervalLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'Off';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded}m`;
  if (rounded % 60 === 0) return `${rounded / 60}h`;
  return `${Math.floor(rounded / 60)}h ${rounded % 60}m`;
}

export type SnoozePresetId = 'later_today' | 'tomorrow_morning' | 'next_monday';

export function computeSnoozePreset(
  preset: SnoozePresetId,
  now: Date = new Date(),
): string {
  if (preset === 'later_today') {
    return new Date(now.getTime() + 3 * 3_600_000).toISOString();
  }
  const target = new Date(now.getTime());
  if (preset === 'tomorrow_morning') {
    target.setDate(target.getDate() + 1);
  } else {
    const daysUntilMonday = ((8 - target.getDay()) % 7) || 7;
    target.setDate(target.getDate() + daysUntilMonday);
  }
  target.setHours(9, 0, 0, 0);
  return target.toISOString();
}

export function formatSnoozeLabel(iso: string | null): string {
  if (!iso) return 'Snoozed';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Snoozed';
  return d.toLocaleString([], {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
