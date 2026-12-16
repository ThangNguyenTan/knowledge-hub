import {
  ClipboardCopy,
  CornerDownLeft,
  Cpu,
  Palette,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { jiraCanonicalKey, normalizeJiraIssueKey } from '../../shared/canonical.js';
import type { WorkCluster } from '../../shared/types.js';
import type { ViewTab } from '../store/useBriefStore.js';
import { IssueTypeBadge } from './IssueTypeBadge.js';

interface CommandPaletteProps {
  isOpen: boolean;
  clusters: WorkCluster[];
  isSyncingTicket: boolean;
  onClose: () => void;
  onSelectCluster: (clusterKey: string) => void;
  onSyncTicket: (
    ticketId: string,
  ) => Promise<{ ok: boolean; clusterKey?: string; error?: string }>;
  onCopyStandup: () => void;
  onSyncAll: () => void;
  onOpenAskAi: () => void;
  onOpenConfig: () => void;
  onSwitchTab: (tab: ViewTab) => void;
  onCycleTheme: () => void;
}

type PaletteItem =
  | {
      kind: 'sync_ticket';
      id: string;
      ticketKey: string;
      alreadyKnown: boolean;
    }
  | {
      kind: 'cluster';
      id: string;
      cluster: WorkCluster;
    }
  | {
      kind: 'action';
      id: string;
      label: string;
      hint: string;
      icon: 'standup' | 'sync' | 'ai' | 'connectors' | 'theme' | 'tab';
      run: () => void;
    };

export function CommandPalette({
  isOpen,
  clusters,
  isSyncingTicket,
  onClose,
  onSelectCluster,
  onSyncTicket,
  onCopyStandup,
  onSyncAll,
  onOpenAskAi,
  onOpenConfig,
  onSwitchTab,
  onCycleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];
    const q = query.trim().toLowerCase();
    const matchedKey = normalizeJiraIssueKey(query);

    if (matchedKey) {
      const alreadyKnown = clusters.some(
        (c) => c.cluster_key === jiraCanonicalKey(matchedKey),
      );
      out.push({
        kind: 'sync_ticket',
        id: `sync:${matchedKey}`,
        ticketKey: matchedKey,
        alreadyKnown,
      });
    }

    const matchingClusters = (
      q
        ? clusters.filter(
            (c) =>
              c.display_id.toLowerCase().includes(q) ||
              c.title.toLowerCase().includes(q) ||
              c.status.toLowerCase().includes(q),
          )
        : clusters
    ).slice(0, 8);

    for (const cluster of matchingClusters) {
      out.push({
        kind: 'cluster',
        id: `cluster:${cluster.cluster_key}`,
        cluster,
      });
    }

    const actions: Array<Extract<PaletteItem, { kind: 'action' }>> = [
      {
        kind: 'action',
        id: 'act:standup',
        label: 'Copy Standup Update',
        hint: 'Markdown',
        icon: 'standup',
        run: onCopyStandup,
      },
      {
        kind: 'action',
        id: 'act:sync',
        label: 'Sync All Connectors',
        hint: 'r',
        icon: 'sync',
        run: onSyncAll,
      },
      {
        kind: 'action',
        id: 'act:ai',
        label: 'Open Ask AI Drawer',
        hint: 'a',
        icon: 'ai',
        run: onOpenAskAi,
      },
      {
        kind: 'action',
        id: 'act:tab:today',
        label: 'View: Today Focus',
        hint: '1',
        icon: 'tab',
        run: () => onSwitchTab('today_focus'),
      },
      {
        kind: 'action',
        id: 'act:tab:all',
        label: 'View: All Clusters',
        hint: '2',
        icon: 'tab',
        run: () => onSwitchTab('all'),
      },
      {
        kind: 'action',
        id: 'act:tab:prs',
        label: 'View: PRs & Reviews',
        hint: '3',
        icon: 'tab',
        run: () => onSwitchTab('prs_reviews'),
      },
      {
        kind: 'action',
        id: 'act:tab:setup',
        label: 'View: Setup & Keys',
        hint: '6',
        icon: 'tab',
        run: () => onSwitchTab('setup_keys'),
      },
      {
        kind: 'action',
        id: 'act:connectors',
        label: 'Open Connector Settings',
        hint: 'Config',
        icon: 'connectors',
        run: onOpenConfig,
      },
      {
        kind: 'action',
        id: 'act:theme',
        label: 'Cycle Appearance Theme',
        hint: 't',
        icon: 'theme',
        run: onCycleTheme,
      },
    ];

    for (const act of actions) {
      if (!q || act.label.toLowerCase().includes(q) || act.hint.toLowerCase().includes(q)) {
        out.push(act);
      }
    }

    return out;
  }, [
    query,
    clusters,
    onCopyStandup,
    onSyncAll,
    onOpenAskAi,
    onSwitchTab,
    onOpenConfig,
    onCycleTheme,
  ]);

  useEffect(() => {
    setActiveIndex((idx) => (items.length === 0 ? 0 : Math.min(idx, items.length - 1)));
  }, [items.length]);

  if (!isOpen) return null;

  function executeItem(item: PaletteItem): void {
    if (item.kind === 'sync_ticket') {
      void onSyncTicket(item.ticketKey).then((res) => {
        if (res.ok) onClose();
      });
      return;
    }
    if (item.kind === 'cluster') {
      onSelectCluster(item.cluster.cluster_key);
      onClose();
      return;
    }
    item.run();
    onClose();
  }

  return (
    <div
      onClick={onClose}
      className="tb-backdrop-in fixed inset-0 z-50 flex items-start justify-center bg-[var(--tb-backdrop)] px-4 pt-[12vh]"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) =>
              items.length === 0 ? 0 : (i - 1 + items.length) % items.length,
            );
            return;
          }
          if (e.key === 'Enter' && items[activeIndex]) {
            e.preventDefault();
            executeItem(items[activeIndex]);
          }
        }}
        className="tb-fade-in w-full max-w-lg overflow-hidden rounded-[16px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-overlay)]"
      >
        <div className="flex items-center gap-2.5 bg-[var(--tb-canvas)]/55 px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--tb-ink-faint)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Jump to ticket, enter ID to sync, or run action..."
            aria-label="Command palette search"
            className="w-full bg-transparent text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-ink-faint)] focus:outline-none"
          />
          <kbd className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tb-ink-muted)]">
            esc
          </kbd>
        </div>

        <ul
          role="listbox"
          aria-label="Command results"
          className="tb-scroll-pane max-h-[340px] overflow-y-auto p-1.5 space-y-0.5"
        >
          {items.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-[var(--tb-ink-muted)]">
              No matching tickets or commands.
            </li>
          ) : (
            items.map((item, idx) => {
              const active = idx === activeIndex;
              if (item.kind === 'sync_ticket') {
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={isSyncingTicket}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => executeItem(item)}
                      className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'bg-[var(--tb-accent-tint)] text-[var(--tb-ink)]'
                          : 'text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-canvas)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <RefreshCw
                          className={`h-3.5 w-3.5 text-[var(--tb-accent)] ${isSyncingTicket ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {item.alreadyKnown ? 'Refresh' : 'Sync'}{' '}
                          <strong className="font-mono text-[var(--tb-accent-text)]">
                            {item.ticketKey}
                          </strong>{' '}
                          from Jira
                        </span>
                      </span>
                      <CornerDownLeft className="h-3.5 w-3.5 text-[var(--tb-ink-faint)]" />
                    </button>
                  </li>
                );
              }

              if (item.kind === 'cluster') {
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => executeItem(item)}
                      className={`flex w-full items-center justify-between gap-3 rounded-[8px] px-3 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'bg-[var(--tb-canvas)] text-[var(--tb-ink)]'
                          : 'text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-canvas)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-[var(--tb-accent-text)]">
                          {item.cluster.display_id}
                        </span>
                        <IssueTypeBadge
                          issueType={item.cluster.issue_type}
                          isSubtask={item.cluster.is_subtask}
                        />
                        <span className="truncate font-medium text-[var(--tb-ink)]">
                          {item.cluster.title}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[var(--tb-ink-muted)]">
                        {item.cluster.status}
                      </span>
                    </button>
                  </li>
                );
              }

              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeItem(item)}
                    className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-left text-xs transition-colors ${
                      active
                        ? 'bg-[var(--tb-canvas)] text-[var(--tb-ink)]'
                        : 'text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-canvas)]'
                    }`}
                  >
                    <span className="flex items-center gap-2 font-medium text-[var(--tb-ink)]">
                      {item.icon === 'standup' && (
                        <ClipboardCopy className="h-3.5 w-3.5 text-[var(--tb-accent)]" />
                      )}
                      {item.icon === 'sync' && (
                        <RefreshCw className="h-3.5 w-3.5 text-[var(--tb-accent)]" />
                      )}
                      {item.icon === 'ai' && (
                        <Cpu className="h-3.5 w-3.5 text-[var(--tb-accent)]" />
                      )}
                      {item.icon === 'connectors' && (
                        <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--tb-ink-muted)]" />
                      )}
                      {item.icon === 'theme' && (
                        <Palette className="h-3.5 w-3.5 text-[var(--tb-ink-muted)]" />
                      )}
                      {item.icon === 'tab' && (
                        <CornerDownLeft className="h-3.5 w-3.5 text-[var(--tb-ink-muted)]" />
                      )}
                      <span>{item.label}</span>
                    </span>
                    <kbd className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tb-ink-muted)]">
                      {item.hint}
                    </kbd>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
