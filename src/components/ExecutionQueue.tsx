import { ArrowUpRight, Check, Clock, Cpu, Play, RefreshCw } from 'lucide-react';
import { type CSSProperties, useEffect, useRef } from 'react';
import { normalizeJiraIssueKey } from '../../shared/canonical.js';
import type { ExecutionStep, UserState } from '../../shared/types.js';
import { IssueTypeBadge } from './IssueTypeBadge.js';

interface ExecutionQueueProps {
  steps: ExecutionStep[];
  synthesisSource: 'deterministic' | 'llm';
  aiSummary?: string | null;
  aiModel?: string | null;
  isSynthesizingAi: boolean;
  selectedClusterKey: string | null;
  searchQuery?: string;
  isSyncingTicket?: boolean;
  onSelectCluster: (key: string) => void;
  onSetState: (clusterKey: string, state: UserState, snoozeHours?: number) => void;
  onPolishWithAi: () => void;
  onSyncTicket?: (
    ticketId: string,
  ) => Promise<{ ok: boolean; clusterKey?: string; error?: string }>;
}

function reasonBadgeStyle(reason: string): string {
  const lower = reason.toLowerCase();
  if (lower.includes('failed') || lower.includes('blocker') || lower.includes('overdue')) {
    return 'bg-[var(--tb-sticker-orange-tint)] text-[var(--tb-sticker-orange-text)]';
  }
  if (lower.includes('needs work') || lower.includes('reviewer') || lower.includes('due today')) {
    return 'bg-[var(--tb-sticker-pink-tint)] text-[var(--tb-sticker-pink-text)]';
  }
  if (lower.includes('mention')) {
    return 'bg-[var(--tb-sticker-sky-tint)] text-[var(--tb-sticker-sky-text)]';
  }
  return 'bg-[var(--tb-canvas)] text-[var(--tb-ink-secondary)]';
}

export function ExecutionQueue({
  steps,
  synthesisSource,
  aiSummary,
  aiModel,
  isSynthesizingAi,
  selectedClusterKey,
  searchQuery = '',
  isSyncingTicket = false,
  onSelectCluster,
  onSetState,
  onPolishWithAi,
  onSyncTicket,
}: ExecutionQueueProps) {
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const matchedSearchKey = normalizeJiraIssueKey(searchQuery);

  useEffect(() => {
    if (!selectedClusterKey) return;
    const el = rowRefs.current[selectedClusterKey];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedClusterKey]);

  return (
    <section
      aria-labelledby="today-plan-heading"
      className="rounded-[16px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sheet)] overflow-hidden lg:flex lg:min-h-0 lg:flex-1 lg:flex-col"
    >
      <div className="shrink-0 px-5 pt-5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <h1
                id="today-plan-heading"
                className="text-[19px] font-bold leading-[1.2] tracking-[-0.025em] text-[var(--tb-ink)]"
              >
                Must Act Today
              </h1>
              <span className="rounded-full bg-[var(--tb-accent-tint)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--tb-accent-text)]">
                {steps.length}
              </span>
            </div>
            <p className="text-xs text-[var(--tb-ink-muted)]">
              {synthesisSource === 'llm'
                ? `Scored · AI (${aiModel ?? 'OmniRoute'})`
                : 'Deterministic priority'}
            </p>
          </div>

          {steps.length > 0 && (
            <button
              type="button"
              onClick={onPolishWithAi}
              disabled={isSynthesizingAi}
              className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--tb-canvas)] px-3 text-xs font-medium text-[var(--tb-ink)] hover:bg-[var(--tb-inset)] disabled:opacity-50 transition-colors"
            >
              <Cpu
                className={`h-3.5 w-3.5 text-[var(--tb-ink-secondary)] ${isSynthesizingAi ? 'animate-pulse text-[var(--tb-accent-text)]' : ''}`}
              />
              <span>{isSynthesizingAi ? 'Polishing...' : 'AI Polish'}</span>
            </button>
          )}
        </div>

        {aiSummary && (
          <div className="mt-3 rounded-[10px] bg-[var(--tb-canvas)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--tb-ink-secondary)]">
            <span className="mr-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--tb-accent-text)]">
              Brief Summary
            </span>
            <span>{aiSummary}</span>
          </div>
        )}
      </div>

      {steps.length === 0 ? (
        <div className="px-5 py-10 text-center text-xs text-[var(--tb-ink-secondary)] lg:flex-1 space-y-3">
          <p>
            {searchQuery.trim()
              ? 'No Must Act Today items match this filter.'
              : 'No active priority items remaining in today’s queue. Switch to All Clusters or Done / Snoozed to review.'}
          </p>
          {matchedSearchKey && onSyncTicket && (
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
        <ol
          role="listbox"
          aria-label="Must Act Today execution queue"
          className="tb-scroll-pane px-2.5 pb-3 space-y-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto overscroll-contain"
        >
          {steps.map((step, idx) => {
            const isSelected = step.cluster_key === selectedClusterKey;
            const isInProgress = step.user_state === 'in_progress';
            return (
              <li
                key={step.cluster_key}
                ref={(el) => {
                  rowRefs.current[step.cluster_key] = el;
                }}
                role="option"
                aria-selected={isSelected}
                tabIndex={0}
                style={{ '--tb-i': Math.min(idx, 4) } as CSSProperties}
                onClick={() => onSelectCluster(step.cluster_key)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectCluster(step.cluster_key);
                  }
                }}
                className={`tb-row-enter group relative rounded-[12px] px-3.5 py-3 transition-colors cursor-pointer space-y-1.5 ${
                  isSelected
                    ? 'bg-[var(--tb-accent-tint)]'
                    : 'hover:bg-[var(--tb-canvas)]/85'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      title={`Priority score ${step.score}`}
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        isSelected ? 'text-[var(--tb-accent-text)]' : 'text-[var(--tb-ink-muted)]'
                      }`}
                    >
                      {String(step.rank).padStart(2, '0')}
                    </span>
                    <a
                      href={step.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-0.5 font-mono text-xs font-semibold text-[var(--tb-ink)] hover:text-[var(--tb-accent-text)] hover:underline"
                    >
                      {step.canonical_id}
                      <ArrowUpRight className="h-3 w-3 text-[var(--tb-ink-muted)]" />
                    </a>
                    <IssueTypeBadge
                      issueType={step.issue_type}
                      isSubtask={step.is_subtask}
                    />
                    {isInProgress && (
                      <span className="rounded-[6px] bg-[var(--tb-accent-tint)] px-2 py-0.5 font-mono text-[10px] font-medium uppercase text-[var(--tb-accent-text)]">
                        In Progress
                      </span>
                    )}
                  </div>

                  <div
                    className={`flex shrink-0 items-center gap-1 transition-opacity ${
                      isSelected || isInProgress
                        ? 'opacity-100'
                        : 'sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
                    }`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      title={isInProgress ? 'Mark Active' : 'Start working'}
                      aria-label={isInProgress ? `Mark ${step.canonical_id} active` : `Start ${step.canonical_id}`}
                      onClick={() =>
                        onSetState(
                          step.cluster_key,
                          isInProgress ? 'active' : 'in_progress',
                        )
                      }
                      className={`inline-flex h-6 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium transition-colors ${
                        isInProgress
                          ? 'bg-[var(--tb-accent)] text-[var(--tb-on-primary)] shadow-[var(--tb-shadow-control)]'
                          : 'bg-[var(--tb-surface)]/90 text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-surface)]'
                      }`}
                    >
                      <Play className="h-2.5 w-2.5" />
                      <span className="hidden sm:inline">{isInProgress ? 'Active' : 'Start'}</span>
                    </button>

                    <button
                      type="button"
                      title="Snooze 4h"
                      aria-label={`Snooze ${step.canonical_id} 4h`}
                      onClick={() => onSetState(step.cluster_key, 'snoozed', 4)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[7px] bg-[var(--tb-surface)]/90 text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-surface)] hover:text-[var(--tb-ink)] transition-colors"
                    >
                      <Clock className="h-3 w-3" />
                    </button>

                    <button
                      type="button"
                      title="Mark Done"
                      aria-label={`Mark ${step.canonical_id} done`}
                      onClick={() => onSetState(step.cluster_key, 'done')}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[7px] bg-[var(--tb-surface)]/90 text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-ok-tint)] hover:text-[var(--tb-ok)] transition-colors"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <p className="line-clamp-2 text-[13.5px] font-semibold leading-snug tracking-[-0.01em] text-[var(--tb-ink)]">
                  {step.title}
                </p>

                <p className="text-[12.5px] font-normal leading-relaxed text-[var(--tb-ink-secondary)]">
                  {step.rationale}
                </p>

                {(step.reasons.length > 0 || step.secondary_links.length > 0) && (
                  <div
                    title={`Priority score ${step.score}`}
                    className="flex flex-wrap items-center gap-1.5 pt-0.5"
                  >
                    {step.reasons.slice(0, 2).map((reason) => (
                      <span
                        key={reason}
                        className={`rounded-[6px] px-2 py-0.5 font-mono text-[10.5px] font-medium ${reasonBadgeStyle(reason)}`}
                      >
                        {reason}
                      </span>
                    ))}
                    {step.secondary_links.map((link) => (
                      <a
                        key={link.url}
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-accent-text)] hover:underline"
                      >
                        {link.label}
                        <ArrowUpRight className="h-2.5 w-2.5" />
                      </a>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
