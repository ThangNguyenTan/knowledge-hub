import { Cpu, Search, SlidersHorizontal, X } from 'lucide-react';
import type { RefObject } from 'react';
import type { SyncSchedule } from '../../shared/types.js';
import type { AccentId, DensityId, ThemeId } from '../lib/themes.js';
import { ButtonGroup } from './ButtonGroup.js';
import { SyncSchedulePopover } from './SyncSchedulePopover.js';
import { ThemeSwitcher } from './ThemeSwitcher.js';

interface HeaderStripProps {
  date: string;
  sprint: string;
  lastSyncedAt: string | null;
  searchQuery: string;
  isSyncing: boolean;
  syncSchedule: SyncSchedule | null;
  isSavingSyncSchedule: boolean;
  pinnedTickets: string[];
  isSyncingTicket: boolean;
  degradedConnectors?: string[];
  theme: ThemeId;
  accent: AccentId;
  density: DensityId;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onSearchChange: (q: string) => void;
  onSyncNow: () => void;
  onSelectSyncInterval: (minutes: number) => void;
  onSyncTicket: (
    ticketId: string,
  ) => Promise<{ ok: boolean; clusterKey?: string; error?: string }>;
  onUnpinTicket: (ticketKey: string) => void;
  onSelectCluster: (clusterKey: string) => void;
  onOpenConfig: () => void;
  onOpenAskAi: () => void;
  onSelectTheme: (theme: ThemeId) => void;
  onSelectAccent: (accent: AccentId) => void;
  onSelectDensity: (density: DensityId) => void;
}

export function HeaderStrip({
  date,
  sprint,
  lastSyncedAt,
  searchQuery,
  isSyncing,
  syncSchedule,
  isSavingSyncSchedule,
  pinnedTickets,
  isSyncingTicket,
  degradedConnectors = [],
  theme,
  accent,
  density,
  searchInputRef,
  onSearchChange,
  onSyncNow,
  onSelectSyncInterval,
  onSyncTicket,
  onUnpinTicket,
  onSelectCluster,
  onOpenConfig,
  onOpenAskAi,
  onSelectTheme,
  onSelectAccent,
  onSelectDensity,
}: HeaderStripProps) {
  return (
    <header className="sticky top-0 z-30 shrink-0 bg-[var(--tb-canvas)]">
      <div className="mx-auto flex max-w-[1440px] flex-nowrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        {/* TopNav startContent: Brand & active context */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[7px] bg-[var(--tb-ink)] text-[12px] font-bold tracking-tight text-[var(--tb-invert-ink)]"
            >
              T
            </span>
            <span className="text-[15px] font-bold tracking-[-0.02em] text-[var(--tb-ink)]">
              TodayBrief
            </span>
          </div>
          <span className="hidden sm:inline shrink-0 text-xs tabular-nums text-[var(--tb-ink-muted)]">
            {date}
          </span>
          <span
            title={sprint}
            className="hidden xl:inline-block max-w-[200px] truncate rounded-full bg-[var(--tb-inset)]/80 px-2.5 py-0.5 text-[11px] font-medium text-[var(--tb-ink-secondary)]"
          >
            {sprint}
          </span>
        </div>

        {/* TopNav endContent: Search + Utility AI + Primary Blue Pill Sync + Utility Group */}
        <div className="flex shrink-0 min-w-0 items-center gap-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--tb-ink-faint)]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && searchQuery) {
                  e.stopPropagation();
                  onSearchChange('');
                }
              }}
              placeholder="Filter key, PR, sprint..."
              aria-label="Filter work clusters"
              className="h-8 w-36 sm:w-44 lg:w-52 focus:w-60 transition-[width,box-shadow] duration-150 rounded-[10px] bg-[var(--tb-surface)] pl-8 pr-9 text-xs text-[var(--tb-ink)] placeholder:text-[var(--tb-ink-faint)] shadow-[var(--tb-shadow-control)] focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-2 rounded-[4px] p-0.5 text-[var(--tb-ink-muted)] hover:text-[var(--tb-ink)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-2 rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tb-ink-muted)]">
                /
              </kbd>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenAskAi}
            aria-label="Open Ask AI drawer"
            aria-keyshortcuts="a"
            title="Ask AI (shortcut: a)"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--tb-surface)] px-3 text-xs font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/70 transition-colors"
          >
            <Cpu className="h-3.5 w-3.5 text-[var(--tb-ink-secondary)]" />
            <span className="hidden md:inline">Ask AI</span>
            <kbd className="hidden lg:inline rounded-[4px] bg-[var(--tb-inset)] px-1 font-mono text-[10px] text-[var(--tb-ink-muted)]">
              a
            </kbd>
          </button>

          <SyncSchedulePopover
            lastSyncedAt={lastSyncedAt}
            schedule={syncSchedule}
            isSyncing={isSyncing}
            isSaving={isSavingSyncSchedule}
            pinnedTickets={pinnedTickets}
            isSyncingTicket={isSyncingTicket}
            onSyncNow={onSyncNow}
            onSelectInterval={onSelectSyncInterval}
            onSyncTicket={onSyncTicket}
            onUnpinTicket={onUnpinTicket}
            onSelectCluster={onSelectCluster}
          />

          <ButtonGroup variant="surface" shape="utility" ariaLabel="Workspace utilities" className="p-0.5 gap-0.5">
            <ThemeSwitcher
              theme={theme}
              accent={accent}
              density={density}
              grouped
              onSelectTheme={onSelectTheme}
              onSelectAccent={onSelectAccent}
              onSelectDensity={onSelectDensity}
            />
            <button
              type="button"
              data-tb-group-item="true"
              onClick={onOpenConfig}
              aria-label={
                degradedConnectors.length > 0
                  ? `Open connector configuration (degraded: ${degradedConnectors.join(', ')})`
                  : 'Open connector configuration'
              }
              title={
                degradedConnectors.length > 0
                  ? `Connectors · Degraded: ${degradedConnectors.join(', ')}`
                  : 'Connectors'
              }
              className="relative inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-canvas)] hover:text-[var(--tb-ink)] transition-colors"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {degradedConnectors.length > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--tb-sticker-orange)]"
                />
              )}
            </button>
          </ButtonGroup>
        </div>
      </div>
      {isSyncing && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-transparent"
        >
          <div className="tb-sync-bar h-full bg-[var(--tb-accent)]" />
        </div>
      )}
    </header>
  );
}
