import { Check, ClipboardCopy, Command } from 'lucide-react';
import type { BriefStats } from '../../shared/types.js';
import type { ViewTab } from '../store/useBriefStore.js';

interface SegmentedTabsProps {
  activeTab: ViewTab;
  stats: BriefStats;
  prsAndReviewsTotal: number;
  readyConnectorsCount: number;
  copiedStandup: boolean;
  onSelectTab: (tab: ViewTab) => void;
  onCopyStandup: () => void;
  onOpenCommandPalette: () => void;
}

export function SegmentedTabs({
  activeTab,
  stats,
  prsAndReviewsTotal,
  readyConnectorsCount,
  copiedStandup,
  onSelectTab,
  onCopyStandup,
  onOpenCommandPalette,
}: SegmentedTabsProps) {
  const tabs: Array<{
    id: ViewTab;
    label: string;
    countLabel: string;
    shortcut: string;
  }> = [
    { id: 'today_focus', label: 'Today Focus', countLabel: String(stats.must_act_today), shortcut: '1' },
    { id: 'all', label: 'All Clusters', countLabel: String(stats.total_clusters), shortcut: '2' },
    { id: 'prs_reviews', label: 'PRs & Reviews', countLabel: String(prsAndReviewsTotal), shortcut: '3' },
    { id: 'waiting', label: 'Waiting', countLabel: String(stats.waiting_blocked), shortcut: '4' },
    { id: 'done_snoozed', label: 'Done / Snoozed', countLabel: String(stats.done_snoozed), shortcut: '5' },
    { id: 'setup_keys', label: 'Setup & Keys', countLabel: `${readyConnectorsCount}/3`, shortcut: '6' },
  ];

  return (
    <div className="shrink-0 bg-[var(--tb-canvas)]">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 pt-1 pb-2.5 sm:px-6">
        <div
          role="tablist"
          aria-label="Work cluster views"
          className="inline-flex flex-wrap items-center gap-1"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-keyshortcuts={tab.shortcut}
                onClick={() => onSelectTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-xs transition-all ${
                  isActive
                    ? 'bg-[var(--tb-surface)] font-semibold text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]'
                    : 'font-medium text-[var(--tb-ink-muted)] hover:bg-[var(--tb-inset)]/70 hover:text-[var(--tb-ink)]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums leading-none ${
                    isActive
                      ? 'bg-[var(--tb-accent-tint)] text-[var(--tb-accent-text)] font-semibold'
                      : 'text-[var(--tb-ink-muted)]'
                  }`}
                >
                  {tab.countLabel}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCopyStandup}
            title="Copy daily standup update (Markdown)"
            className="inline-flex h-7 items-center gap-1.5 rounded-[10px] bg-[var(--tb-surface)] px-2.5 text-xs font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/70 transition-colors"
          >
            {copiedStandup ? (
              <Check className="h-3 w-3 text-[var(--tb-ok)]" />
            ) : (
              <ClipboardCopy className="h-3 w-3 text-[var(--tb-ink-secondary)]" />
            )}
            <span>{copiedStandup ? 'Copied' : 'Standup'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="Open Command Palette (Ctrl+K / Cmd+K)"
            className="inline-flex h-7 items-center gap-1 rounded-[10px] bg-[var(--tb-surface)] px-2.5 font-mono text-[11px] text-[var(--tb-ink-muted)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/70 hover:text-[var(--tb-ink)] transition-colors"
          >
            <Command className="h-3 w-3" />
            <span>K</span>
          </button>

          <div className="hidden xl:flex items-center gap-2.5 pl-1 font-mono text-[11px] text-[var(--tb-ink-muted)]">
            <span>
              <kbd className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 text-[var(--tb-ink-secondary)]">
                j
              </kbd>
              /
              <kbd className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 text-[var(--tb-ink-secondary)]">
                k
              </kbd>{' '}
              focus
            </span>
            <span>
              <kbd className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 text-[var(--tb-ink-secondary)]">
                x
              </kbd>{' '}
              done
            </span>
            <span>
              <kbd className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 text-[var(--tb-ink-secondary)]">
                s
              </kbd>{' '}
              snooze
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
