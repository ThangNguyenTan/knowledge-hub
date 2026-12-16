import { Check, ChevronDown, Clock, RefreshCw, X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { jiraCanonicalKey } from '../../shared/canonical.js';
import { MAX_SYNC_INTERVAL_MINUTES, type SyncSchedule } from '../../shared/types.js';
import { formatCountdown, formatLiveElapsed } from '../lib/format.js';
import { ButtonGroup } from './ButtonGroup.js';

interface SyncPreset {
  minutes: number;
  label: string;
}

const SYNC_PRESETS: SyncPreset[] = [
  { minutes: 0, label: 'Off (Manual only)' },
  { minutes: 5, label: 'Every 5 minutes' },
  { minutes: 10, label: 'Every 10 minutes' },
  { minutes: 15, label: 'Every 15 minutes' },
  { minutes: 30, label: 'Every 30 minutes' },
  { minutes: 60, label: 'Every 1 hour' },
  { minutes: 120, label: 'Every 2 hours' },
];

interface SyncSchedulePopoverProps {
  lastSyncedAt: string | null;
  schedule: SyncSchedule | null;
  isSyncing: boolean;
  isSaving: boolean;
  pinnedTickets: string[];
  isSyncingTicket: boolean;
  onSyncNow: () => void;
  onSelectInterval: (minutes: number) => void;
  onSyncTicket: (
    ticketId: string,
  ) => Promise<{ ok: boolean; clusterKey?: string; error?: string }>;
  onUnpinTicket: (ticketKey: string) => void;
  onSelectCluster: (clusterKey: string) => void;
}

export function SyncSchedulePopover({
  lastSyncedAt,
  schedule,
  isSyncing,
  isSaving,
  pinnedTickets,
  isSyncingTicket,
  onSyncNow,
  onSelectInterval,
  onSyncTicket,
  onUnpinTicket,
  onSelectCluster,
}: SyncSchedulePopoverProps) {
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [customMinutes, setCustomMinutes] = useState('15');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [ticketIdInput, setTicketIdInput] = useState('');
  const [ticketSyncError, setTicketSyncError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const intervalMinutes = schedule?.interval_minutes ?? 15;
  const isEnabled = intervalMinutes > 0 && Boolean(schedule?.next_sync_at);

  useEffect(() => {
    if (!isEnabled && !open) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [isEnabled, open, schedule?.next_sync_at]);

  useEffect(() => {
    if (!open) return;
    setCustomMinutes(intervalMinutes > 0 ? String(intervalMinutes) : '15');
    setValidationError(null);
    setTicketSyncError(null);

    function onPointerDown(e: MouseEvent): void {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, intervalMinutes]);

  const countdownLabel = isSyncing
    ? 'Syncing'
    : isEnabled
      ? formatCountdown(schedule?.next_sync_at ?? null, nowMs)
      : 'Off';

  const lastSyncedLabel = formatLiveElapsed(lastSyncedAt, nowMs);

  function handlePresetSelect(minutes: number): void {
    setValidationError(null);
    onSelectInterval(minutes);
    setOpen(false);
  }

  function handleCustomSubmit(e: FormEvent): void {
    e.preventDefault();
    const trimmed = customMinutes.trim();
    const parsed = Number(trimmed);
    if (
      !trimmed ||
      !Number.isFinite(parsed) ||
      !Number.isInteger(parsed) ||
      parsed < 1 ||
      parsed > MAX_SYNC_INTERVAL_MINUTES
    ) {
      setValidationError(`Enter whole minutes (1–${MAX_SYNC_INTERVAL_MINUTES})`);
      return;
    }
    setValidationError(null);
    onSelectInterval(parsed);
    setOpen(false);
  }

  async function handleTicketSyncSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = ticketIdInput.trim();
    if (!trimmed) {
      setTicketSyncError('Enter a Jira ticket ID (e.g. SCOWFM-1234)');
      return;
    }
    setTicketSyncError(null);
    const res = await onSyncTicket(trimmed);
    if (res.ok) {
      setTicketIdInput('');
      setOpen(false);
    } else {
      setTicketSyncError(res.error ?? 'Failed to sync ticket');
    }
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <ButtonGroup variant="primary" shape="pill" ariaLabel="Sync controls">
        <button
          type="button"
          data-tb-group-item="true"
          onClick={onSyncNow}
          disabled={isSyncing}
          aria-keyshortcuts="r"
          title={
            lastSyncedAt
              ? `Sync now (r) · Last synced ${lastSyncedLabel}`
              : 'Sync now (r)'
          }
          className="inline-flex h-8 items-center gap-1.5 rounded-l-full pl-3 pr-2.5 text-xs font-medium hover:bg-[var(--tb-accent-strong)] disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>Sync</span>
        </button>

        <button
          type="button"
          data-tb-group-item="true"
          onClick={() => setOpen((v) => !v)}
          disabled={isSaving}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label="Configure auto-sync schedule"
          title={
            isEnabled
              ? `Next auto-sync in ${countdownLabel} (click to customize)`
              : 'Auto-sync is off (click to customize)'
          }
          className="inline-flex h-8 items-center gap-1 rounded-r-full bg-black/10 pl-2.5 pr-3 font-mono text-[11px] tabular-nums text-[var(--tb-on-primary)]/95 hover:bg-black/20 hover:text-[var(--tb-on-primary)] disabled:opacity-50 transition-colors"
        >
          <Clock className="h-3 w-3 shrink-0" />
          <span>{countdownLabel}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-80" />
        </button>
      </ButtonGroup>

      {open && (
        <div
          role="dialog"
          aria-label="Auto-sync schedule"
          className="tb-fade-in absolute right-0 mt-1.5 w-64 rounded-[14px] bg-[var(--tb-surface)] text-[var(--tb-ink)] shadow-[var(--tb-shadow-overlay)] z-50 overflow-hidden p-2 space-y-2"
        >
          <div className="px-2 py-1 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
                Auto-Sync
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[var(--tb-ink-secondary)]">
                {isEnabled ? `in ${countdownLabel}` : 'Off'}
              </span>
            </div>
            <div
              title={
                lastSyncedAt
                  ? `Last synced at ${new Date(lastSyncedAt).toLocaleString()}`
                  : 'Not synced yet'
              }
              className="flex items-center justify-between"
            >
              <span className="font-mono text-[10px] text-[var(--tb-ink-muted)]">
                Last synced
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[var(--tb-ink-secondary)]">
                {lastSyncedLabel}
              </span>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleTicketSyncSubmit(e)}
            className="rounded-[10px] bg-[var(--tb-canvas)] px-2.5 py-2 space-y-1.5"
          >
            <label
              htmlFor="tb-popover-sync-ticket"
              className="block font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]"
            >
              Sync ticket on demand
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="tb-popover-sync-ticket"
                type="text"
                value={ticketIdInput}
                onChange={(e) => {
                  setTicketIdInput(e.target.value);
                  if (ticketSyncError) setTicketSyncError(null);
                }}
                placeholder="e.g. SCOWFM-1234"
                className="h-7 w-full rounded-[7px] bg-[var(--tb-surface)] px-2.5 font-mono text-xs text-[var(--tb-ink)] placeholder:text-[var(--tb-ink-faint)] shadow-[var(--tb-shadow-control)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSyncingTicket}
                className="inline-flex h-7 shrink-0 items-center rounded-[7px] bg-[var(--tb-accent)] px-2.5 text-[11px] font-medium text-[var(--tb-on-primary)] hover:bg-[var(--tb-accent-strong)] disabled:opacity-50 transition-colors"
              >
                {isSyncingTicket ? '...' : 'Sync'}
              </button>
            </div>
            {ticketSyncError && (
              <p className="font-mono text-[10px] text-[var(--tb-accent-strong)]">
                {ticketSyncError}
              </p>
            )}
            {pinnedTickets.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {pinnedTickets.slice(0, 6).map((key) => (
                  <span
                    key={key}
                    className="inline-flex items-center rounded-[6px] bg-[var(--tb-surface)] font-mono text-[10px] text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectCluster(jiraCanonicalKey(key));
                        setOpen(false);
                      }}
                      className="px-1.5 py-0.5 hover:text-[var(--tb-ink)]"
                    >
                      {key}
                    </button>
                    <button
                      type="button"
                      onClick={() => onUnpinTicket(key)}
                      aria-label={`Unpin ${key}`}
                      className="px-1 py-0.5 text-[var(--tb-ink-muted)] hover:text-[var(--tb-accent-strong)]"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </form>

          <div className="space-y-0.5">
            {SYNC_PRESETS.map((preset) => {
              const active = intervalMinutes === preset.minutes;
              return (
                <button
                  key={preset.minutes}
                  type="button"
                  onClick={() => handlePresetSelect(preset.minutes)}
                  className={`flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[var(--tb-inset)] font-medium text-[var(--tb-ink)]'
                      : 'text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-canvas)] hover:text-[var(--tb-ink)]'
                  }`}
                >
                  <span>{preset.label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--tb-accent-text)]" />}
                </button>
              );
            })}
          </div>

          <form
            onSubmit={handleCustomSubmit}
            className="rounded-[10px] bg-[var(--tb-canvas)] px-2.5 py-2 space-y-1.5"
          >
            <label
              htmlFor="tb-custom-sync-minutes"
              className="block font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]"
            >
              Custom minutes
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="tb-custom-sync-minutes"
                type="number"
                min={1}
                max={MAX_SYNC_INTERVAL_MINUTES}
                step={1}
                value={customMinutes}
                onChange={(e) => {
                  setCustomMinutes(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                className="h-7 w-full rounded-[7px] bg-[var(--tb-surface)] px-2.5 font-mono text-xs tabular-nums text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex h-7 shrink-0 items-center rounded-[7px] bg-[var(--tb-accent)] px-2.5 text-[11px] font-medium text-[var(--tb-on-primary)] hover:bg-[var(--tb-accent-strong)] disabled:opacity-50 transition-colors"
              >
                Set
              </button>
            </div>
            {validationError && (
              <p className="font-mono text-[10px] text-[var(--tb-accent-strong)]">
                {validationError}
              </p>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
