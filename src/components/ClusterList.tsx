import { ArrowUpDown, Check, Clock, CornerDownRight, GitPullRequest, MessageSquare, Plus, RefreshCw, X } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { jiraCanonicalKey, normalizeJiraIssueKey } from '../../shared/canonical.js';
import { classifyJiraIssueType } from '../../shared/jira-meta.js';
import { parseMetadata } from '../../shared/scoring.js';
import type { UserState, WorkCluster } from '../../shared/types.js';
import { formatRelativeTime, isSnoozedCluster } from '../lib/format.js';
import { IssueTypeBadge } from './IssueTypeBadge.js';

interface ClusterListProps {
  clusters: WorkCluster[];
  selectedClusterKey: string | null;
  searchQuery: string;
  pinnedTickets: string[];
  isSyncingTicket: boolean;
  onSelectCluster: (key: string) => void;
  onSetState: (clusterKey: string, state: UserState, snoozeHours?: number) => void;
  onSyncTicket: (
    ticketId: string,
  ) => Promise<{ ok: boolean; clusterKey?: string; error?: string }>;
  onUnpinTicket: (ticketKey: string) => void;
}

function statusTone(cluster: WorkCluster): string {
  if (cluster.user_state === 'done') return 'text-[var(--tb-ok)]';
  if (cluster.reasons.some((r) => r.includes('Failed') || r.includes('Blocker'))) {
    return 'text-[var(--tb-accent)]';
  }
  if (cluster.reasons.some((r) => r.includes('Needs Work') || r.includes('Reviewer'))) {
    return 'text-[var(--tb-warn)]';
  }
  if (cluster.user_state === 'in_progress') return 'text-[var(--tb-info)]';
  return 'text-[var(--tb-ink-secondary)]';
}

export function ClusterList({
  clusters,
  selectedClusterKey,
  searchQuery,
  pinnedTickets,
  isSyncingTicket,
  onSelectCluster,
  onSetState,
  onSyncTicket,
  onUnpinTicket,
}: ClusterListProps) {
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const ticketInputRef = useRef<HTMLInputElement | null>(null);
  const [isSyncBarOpen, setIsSyncBarOpen] = useState(false);
  const [ticketInput, setTicketInput] = useState('');
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [chipFilter, setChipFilter] = useState<'all' | 'bugs' | 'has_pr' | 'assigned' | 'pinned'>('all');
  const [sortBy, setSortBy] = useState<'priority' | 'updated'>('priority');

  const matchedSearchKey = normalizeJiraIssueKey(searchQuery);
  const pinnedClusterSet = useMemo(
    () => new Set(pinnedTickets.map((k) => jiraCanonicalKey(k))),
    [pinnedTickets],
  );

  const displayedClusters = useMemo(() => {
    const filtered = clusters.filter((c) => {
      if (chipFilter === 'bugs') {
        return classifyJiraIssueType(c.issue_type, c.is_subtask)?.category === 'bug';
      }
      if (chipFilter === 'has_pr') {
        return c.counts.bitbucket > 0;
      }
      if (chipFilter === 'assigned') {
        return c.items.some((i) => i.role === 'assignee');
      }
      if (chipFilter === 'pinned') {
        return pinnedClusterSet.has(c.cluster_key);
      }
      return true;
    });
    if (sortBy === 'updated') {
      return [...filtered].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    }
    return filtered;
  }, [clusters, chipFilter, sortBy, pinnedClusterSet]);

  useEffect(() => {
    if (!isSyncBarOpen) return;
    ticketInputRef.current?.focus();
  }, [isSyncBarOpen]);

  async function handleTicketSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = ticketInput.trim();
    if (!trimmed) {
      setTicketError('Enter a Jira ticket ID (e.g. SCOWFM-1234)');
      return;
    }
    setTicketError(null);
    const res = await onSyncTicket(trimmed);
    if (res.ok) {
      setTicketInput('');
      setIsSyncBarOpen(false);
    } else {
      setTicketError(res.error ?? 'Failed to sync ticket');
    }
  }

  useEffect(() => {
    if (!selectedClusterKey) return;
    const el = rowRefs.current[selectedClusterKey];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedClusterKey]);

  return (
    <div className="rounded-[16px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sheet)] overflow-hidden lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      <div className="shrink-0 flex items-center justify-between px-5 pt-5 pb-2.5">
        <h2 className="text-[17px] font-bold tracking-[-0.02em] text-[var(--tb-ink)]">
          Unified Work Clusters
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setIsSyncBarOpen((v) => !v);
              setTicketError(null);
            }}
            aria-expanded={isSyncBarOpen}
            title="Sync a specific Jira ticket ID on demand"
            className={`inline-flex items-center gap-1 rounded-[9px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
              isSyncBarOpen
                ? 'bg-[var(--tb-accent)] text-[var(--tb-on-primary)]'
                : 'bg-[var(--tb-canvas)] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]'
            }`}
          >
            <Plus className="h-3 w-3" />
            <span>Sync ID</span>
          </button>
          <span className="font-mono text-[11px] tabular-nums text-[var(--tb-ink-muted)]">
            {displayedClusters.length} shown
          </span>
        </div>
      </div>

      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-5 pb-3">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Quick cluster filters">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'bugs', label: 'Bugs' },
              { id: 'has_pr', label: 'Has PR' },
              { id: 'assigned', label: 'Assigned' },
              ...(pinnedTickets.length > 0 ? [{ id: 'pinned', label: 'Pinned' } as const] : []),
            ] as const
          ).map((chip) => {
            const active = chipFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setChipFilter(chip.id)}
                className={`rounded-full px-2.5 py-0.5 text-[11px] transition-colors ${
                  active
                    ? 'bg-[var(--tb-accent-tint)] font-semibold text-[var(--tb-accent-text)]'
                    : 'bg-[var(--tb-canvas)] font-medium text-[var(--tb-ink-muted)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setSortBy((s) => (s === 'priority' ? 'updated' : 'priority'))}
          title={sortBy === 'priority' ? 'Sorted by priority score (click for newest)' : 'Sorted by last updated (click for priority)'}
          className="inline-flex items-center gap-1 rounded-[7px] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-ink-muted)] hover:bg-[var(--tb-canvas)] hover:text-[var(--tb-ink)] transition-colors"
        >
          <ArrowUpDown className="h-3 w-3" />
          <span>{sortBy === 'priority' ? 'Priority' : 'Updated'}</span>
        </button>
      </div>

      {isSyncBarOpen && (
        <div className="shrink-0 mx-4 mb-2 rounded-[12px] bg-[var(--tb-canvas)] px-3 py-2.5 space-y-2">
          <form onSubmit={(e) => void handleTicketSubmit(e)} className="flex items-center gap-1.5">
            <input
              ref={ticketInputRef}
              type="text"
              value={ticketInput}
              onChange={(e) => {
                setTicketInput(e.target.value);
                if (ticketError) setTicketError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setIsSyncBarOpen(false);
                }
              }}
              placeholder="SCOWFM-1234 or Jira URL"
              aria-label="Jira ticket ID to sync"
              className="h-7 flex-1 min-w-0 rounded-[7px] bg-[var(--tb-surface)] px-2.5 font-mono text-xs text-[var(--tb-ink)] placeholder:text-[var(--tb-ink-faint)] shadow-[var(--tb-shadow-control)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={isSyncingTicket}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[7px] bg-[var(--tb-accent)] px-2.5 text-[11px] font-medium text-[var(--tb-on-primary)] hover:bg-[var(--tb-accent-strong)] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3 w-3 ${isSyncingTicket ? 'animate-spin' : ''}`} />
              <span>{isSyncingTicket ? 'Syncing' : 'Sync'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsSyncBarOpen(false)}
              aria-label="Close ticket sync bar"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[var(--tb-surface)] text-[var(--tb-ink-muted)] shadow-[var(--tb-shadow-control)] hover:text-[var(--tb-ink)] transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </form>

          {ticketError && (
            <p className="font-mono text-[11px] text-[var(--tb-accent-strong)]">{ticketError}</p>
          )}

          {pinnedTickets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]">
                Pinned:
              </span>
              {pinnedTickets.map((key) => (
                <span
                  key={key}
                  className="inline-flex items-center rounded-[6px] bg-[var(--tb-surface)] font-mono text-[10px] text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectCluster(jiraCanonicalKey(key))}
                    className="px-1.5 py-0.5 hover:text-[var(--tb-ink)] transition-colors"
                  >
                    {key}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUnpinTicket(key)}
                    aria-label={`Unpin ${key}`}
                    title={`Remove ${key} from pinned sync list`}
                    className="px-1 py-0.5 text-[var(--tb-ink-muted)] hover:text-[var(--tb-accent-strong)] transition-colors"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {displayedClusters.length === 0 ? (
        <div className="px-4 py-10 text-center text-xs text-[var(--tb-ink-muted)] lg:flex-1 space-y-3">
          <p>No clusters match this filter.</p>
          {chipFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setChipFilter('all')}
              className="inline-flex items-center rounded-[9px] bg-[var(--tb-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:bg-[var(--tb-inset)]"
            >
              Clear {chipFilter.replace('_', ' ')} filter
            </button>
          )}
          {matchedSearchKey && (
            <button
              type="button"
              disabled={isSyncingTicket}
              onClick={() => void onSyncTicket(matchedSearchKey)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--tb-on-primary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-accent-strong)] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3 w-3 ${isSyncingTicket ? 'animate-spin' : ''}`} />
              <span>Sync {matchedSearchKey} from Jira</span>
            </button>
          )}
        </div>
      ) : (
        <ul
          role="listbox"
          aria-label="Work clusters"
          className="tb-scroll-pane px-2.5 pb-3 space-y-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto overscroll-contain"
        >
          {displayedClusters.map((cluster) => {
            const isSelected = cluster.cluster_key === selectedClusterKey;
            const isDone = cluster.user_state === 'done';
            const isSnoozed = isSnoozedCluster(cluster.user_state, cluster.snoozed_until);
            const primaryJira = cluster.items.find((i) => i.source === 'jira');
            const parentKey = primaryJira
              ? parseMetadata(primaryJira.raw_metadata_json).parent?.key
              : undefined;
            const topReason = !isDone ? cluster.reasons[0] : undefined;

            return (
              <li
                key={cluster.cluster_key}
                ref={(el) => {
                  rowRefs.current[cluster.cluster_key] = el;
                }}
                role="option"
                aria-selected={isSelected}
                tabIndex={0}
                onClick={() => onSelectCluster(cluster.cluster_key)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectCluster(cluster.cluster_key);
                  }
                }}
                className={`group cursor-pointer rounded-[12px] px-3.5 py-3 transition-colors ${
                  isSelected
                    ? 'bg-[var(--tb-accent-tint)]'
                    : 'hover:bg-[var(--tb-canvas)]/85'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[var(--tb-ink)]">
                        {cluster.display_id}
                      </span>
                      <IssueTypeBadge
                        issueType={cluster.issue_type}
                        isSubtask={cluster.is_subtask}
                      />
                      <span className={`font-mono text-[11px] font-medium ${statusTone(cluster)}`}>
                        {cluster.status}
                      </span>
                      {cluster.user_state === 'in_progress' && (
                        <span className="rounded-[5px] bg-[var(--tb-accent-tint)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--tb-accent-text)]">
                          IN PROGRESS
                        </span>
                      )}
                      {isSnoozed && (
                        <span className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tb-ink-muted)]">
                          SNOOZED
                        </span>
                      )}
                    </div>

                    <p
                      className={`text-[13.5px] font-semibold leading-snug tracking-[-0.01em] ${
                        isDone ? 'line-through text-[var(--tb-ink-muted)]' : 'text-[var(--tb-ink)]'
                      }`}
                    >
                      {cluster.title}
                    </p>

                    <div
                      title={`Priority score ${cluster.score}`}
                      className="flex flex-wrap items-center gap-2.5 pt-0.5 text-[11px] text-[var(--tb-ink-muted)]"
                    >
                      {topReason && (
                        <span className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--tb-ink-secondary)]">
                          {topReason}
                        </span>
                      )}
                      {cluster.counts.bitbucket > 0 && (
                        <span
                          title={`${cluster.counts.bitbucket} linked pull request(s)`}
                          className="inline-flex items-center gap-1 font-mono tabular-nums"
                        >
                          <GitPullRequest className="h-3 w-3" />
                          <span>{cluster.counts.bitbucket}</span>
                        </span>
                      )}
                      {cluster.counts.events > 0 && (
                        <span
                          title={`${cluster.counts.events} signal event(s)`}
                          className="inline-flex items-center gap-1 font-mono tabular-nums"
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>{cluster.counts.events}</span>
                        </span>
                      )}
                      {parentKey && (
                        <span
                          title={`Parent issue ${parentKey}`}
                          className="inline-flex items-center gap-1 font-mono"
                        >
                          <CornerDownRight className="h-3 w-3" />
                          <span>{parentKey}</span>
                        </span>
                      )}
                      <span className="font-mono tabular-nums">
                        {formatRelativeTime(cluster.updated_at)}
                      </span>
                    </div>
                  </div>

                  <div
                    className={`flex shrink-0 items-center gap-1 transition-opacity ${
                      isSelected || isDone || isSnoozed
                        ? 'opacity-100'
                        : 'sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
                    }`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      title={isSnoozed ? 'Unsnooze' : 'Snooze 4h'}
                      aria-label={isSnoozed ? `Unsnooze ${cluster.display_id}` : `Snooze ${cluster.display_id} 4h`}
                      onClick={() =>
                        onSetState(
                          cluster.cluster_key,
                          isSnoozed ? 'active' : 'snoozed',
                          4,
                        )
                      }
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[7px] bg-[var(--tb-surface)]/90 text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-surface)] hover:text-[var(--tb-ink)]"
                    >
                      <Clock className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title={isDone ? 'Reopen' : 'Mark Done'}
                      aria-label={isDone ? `Reopen ${cluster.display_id}` : `Mark ${cluster.display_id} done`}
                      onClick={() =>
                        onSetState(cluster.cluster_key, isDone ? 'active' : 'done')
                      }
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-[7px] shadow-[var(--tb-shadow-control)] transition-colors ${
                        isDone
                          ? 'bg-[var(--tb-ok)] text-[var(--tb-on-primary)]'
                          : 'bg-[var(--tb-surface)]/90 text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-ok-tint)] hover:text-[var(--tb-ok)]'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
