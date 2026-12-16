import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CornerDownRight,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileText,
  Film,
  GitPullRequest,
  ImageOff,
  Mail,
  MessageSquare,
  Paperclip,
  RefreshCw,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildJiraAttachmentProxyPath,
  classifyJiraIssueType,
  convertJiraMarkupToMarkdown,
  isImageAttachment,
  isVideoAttachment,
  rewriteJiraAttachmentUrlsToProxy,
} from '../../shared/jira-meta.js';
import { buildInstantRequirementResponse } from '../../shared/requirement-md.js';
import { parseMetadata } from '../../shared/scoring.js';
import type {
  ClusterTriageBrief,
  JiraAttachment,
  PrCommentsResponse,
  RequirementMdResponse,
  UserState,
  WorkCluster,
} from '../../shared/types.js';
import { formatRelativeTime, formatShortTimestamp, computeSnoozePreset, formatSnoozeLabel } from '../lib/format.js';
import { ChatMarkdown } from './ChatMarkdown.js';
import { IssueTypeBadge } from './IssueTypeBadge.js';

interface ClusterInspectorProps {
  cluster: WorkCluster | null;
  knownClusterKeys?: Set<string>;
  triageBrief: ClusterTriageBrief | null;
  isTriaging: boolean;
  requirementMd?: RequirementMdResponse | null;
  isHydratingRequirement?: boolean;
  prCommentsByKey?: Record<string, PrCommentsResponse>;
  loadingPrCommentsKey?: string | null;
  note?: { content: string; updated_at: string } | null;
  isSavingNote?: boolean;
  isSyncingTicket?: boolean;
  onEnsurePrComments?: (
    clusterKey: string,
    canonicalKey: string,
    force?: boolean,
  ) => Promise<PrCommentsResponse | null>;
  onSelectCluster?: (key: string) => void;
  onSetState: (clusterKey: string, state: UserState, snoozeHoursOrIso?: number | string) => void;
  onRequestTriage: (clusterKey: string) => void;
  onDismissTriage?: (clusterKey: string) => void;
  onSaveNote?: (clusterKey: string, content: string) => Promise<void>;
  onSyncTicket?: (
    ticketId: string,
  ) => Promise<{ ok: boolean; clusterKey?: string; error?: string }>;
}

function buildPillColor(status?: string): string {
  if (status === 'FAILED') return 'bg-[var(--tb-accent-tint)] text-[var(--tb-accent-text)]';
  if (status === 'SUCCESSFUL') return 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]';
  if (status === 'INPROGRESS') return 'bg-[var(--tb-info-tint)] text-[var(--tb-info)]';
  return 'bg-[var(--tb-surface)] text-[var(--tb-ink-secondary)]';
}

function approvalPillColor(status?: string): string {
  if (status === 'NEEDS_WORK') return 'bg-[var(--tb-warn-tint)] text-[var(--tb-warn)]';
  if (status === 'APPROVED') return 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]';
  return 'bg-[var(--tb-surface)] text-[var(--tb-ink-secondary)]';
}

function AttachmentThumbnail({
  att,
  onSelect,
}: {
  att: JiraAttachment;
  onSelect: (att: JiraAttachment) => void;
}) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const proxySrc = buildJiraAttachmentProxyPath(att.id, att.filename);

  useEffect(() => {
    setStatus('loading');
  }, [proxySrc]);

  return (
    <button
      type="button"
      onClick={() => onSelect(att)}
      title={`Preview ${att.filename}`}
      className="group flex flex-col overflow-hidden rounded-[10px] bg-[var(--tb-canvas)] p-1.5 text-left hover:bg-[var(--tb-inset)] transition-colors"
    >
      {status === 'error' ? (
        <span className="flex h-20 w-28 items-center justify-center rounded-[4px] bg-[var(--tb-inset)] text-[var(--tb-ink-muted)]">
          <ImageOff className="h-4 w-4" />
        </span>
      ) : (
        <span className="relative block h-20 w-28 overflow-hidden rounded-[4px] bg-[var(--tb-inset)]">
          {status === 'loading' && (
            <span className="absolute inset-0 animate-pulse bg-[var(--tb-inset)]" />
          )}
          <img
            src={proxySrc}
            alt={att.filename}
            decoding="async"
            onLoad={() => setStatus('loaded')}
            onError={() => setStatus('error')}
            className={`h-20 w-28 rounded-[4px] object-cover transition-opacity ${
              status === 'loaded' ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </span>
      )}
      <span className="mt-1 max-w-[112px] truncate font-mono text-[10px] text-[var(--tb-ink-secondary)] group-hover:text-[var(--tb-ink)]">
        {att.filename}
      </span>
    </button>
  );
}

export function ClusterInspector({
  cluster,
  knownClusterKeys,
  triageBrief,
  isTriaging,
  requirementMd,
  isHydratingRequirement = false,
  prCommentsByKey = {},
  loadingPrCommentsKey = null,
  note = null,
  isSavingNote = false,
  isSyncingTicket = false,
  onEnsurePrComments,
  onSelectCluster,
  onSetState,
  onRequestTriage,
  onDismissTriage,
  onSaveNote,
  onSyncTicket,
}: ClusterInspectorProps) {
  const [copiedReply, setCopiedReply] = useState(false);
  const [copiedReq, setCopiedReq] = useState(false);
  const [showReqPreview, setShowReqPreview] = useState(false);
  const [reqPreviewMode, setReqPreviewMode] = useState<'formatted' | 'raw'>('formatted');
  const [copiedPrKey, setCopiedPrKey] = useState<string | null>(null);
  const [prPreviewOpenByKey, setPrPreviewOpenByKey] = useState<Record<string, boolean>>({});
  const [prPreviewModeByKey, setPrPreviewModeByKey] = useState<Record<string, 'formatted' | 'raw'>>({});
  const [prScopeByKey, setPrScopeByKey] = useState<Record<string, 'open' | 'all'>>({});
  const [collapsedDescIds, setCollapsedDescIds] = useState<Record<string, boolean>>({});
  const [lightboxAttachment, setLightboxAttachment] = useState<JiraAttachment | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteDirty, setNoteDirty] = useState(false);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCollapsedDescIds({});
    setCopiedReq(false);
    setShowReqPreview(false);
    setReqPreviewMode('formatted');
    setCopiedPrKey(null);
    setPrPreviewOpenByKey({});
    setPrPreviewModeByKey({});
    setPrScopeByKey({});
    setLightboxAttachment(null);
    setNoteDraft(note?.content ?? '');
    setNoteDirty(false);
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = 0;
    }
  }, [cluster?.cluster_key]);

  useEffect(() => {
    if (!noteDirty) {
      setNoteDraft(note?.content ?? '');
    }
  }, [note?.content, noteDirty]);

  useEffect(() => {
    if (!cluster || !noteDirty || !onSaveNote) return;
    const key = cluster.cluster_key;
    const content = noteDraft;
    const timer = window.setTimeout(() => {
      void onSaveNote(key, content).then(() => {
        setNoteDirty(false);
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [cluster?.cluster_key, noteDraft, noteDirty, onSaveNote]);

  useEffect(() => {
    if (!lightboxAttachment) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxAttachment(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxAttachment]);

  const effectiveRequirement = useMemo(
    () => (cluster ? (requirementMd ?? buildInstantRequirementResponse(cluster)) : null),
    [cluster, requirementMd],
  );

  function handleDownloadMarkdownFile(filename: string, markdown: string): void {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopyPrComments(
    clusterKey: string,
    canonicalKey: string,
    existing: PrCommentsResponse | undefined,
    useOpenOnly: boolean,
  ): Promise<void> {
    const pickText = (doc: PrCommentsResponse) =>
      useOpenOnly ? doc.open_only_markdown : doc.markdown;

    if (existing) {
      await navigator.clipboard.writeText(pickText(existing)).catch(() => {});
      setCopiedPrKey(canonicalKey);
      setTimeout(() => setCopiedPrKey((cur) => (cur === canonicalKey ? null : cur)), 2000);
      return;
    }

    if (!onEnsurePrComments) return;
    const promise = onEnsurePrComments(clusterKey, canonicalKey);
    let wroteViaClipboardItem = false;
    if (
      typeof ClipboardItem !== 'undefined' &&
      typeof navigator.clipboard?.write === 'function'
    ) {
      try {
        const blobPromise = promise.then((doc) => {
          if (!doc) throw new Error('Failed to load PR comments');
          return new Blob([pickText(doc)], { type: 'text/plain' });
        });
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blobPromise })]);
        wroteViaClipboardItem = true;
      } catch {
        // Fallback below
      }
    }

    const doc = await promise;
    if (!doc) return;
    if (!wroteViaClipboardItem) {
      await navigator.clipboard.writeText(pickText(doc)).catch(() => {});
    }
    setCopiedPrKey(canonicalKey);
    setTimeout(() => setCopiedPrKey((cur) => (cur === canonicalKey ? null : cur)), 2000);
  }

  function handleDownloadRequirement(req: RequirementMdResponse): void {
    handleDownloadMarkdownFile(req.filename, req.markdown);
  }

  if (!cluster) {
    return (
      <aside className="rounded-[16px] bg-[var(--tb-surface)] p-6 text-xs text-[var(--tb-ink-muted)] shadow-[var(--tb-shadow-sheet)] lg:flex-1">
        Select a work cluster to inspect linked Jira issues, Bitbucket PR checks, and Outlook signal history.
      </aside>
    );
  }

  const jiraItems = cluster.items.filter((i) => i.source === 'jira');
  const prItems = cluster.items.filter((i) => i.source === 'bitbucket');

  return (
    <aside className="rounded-[16px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sheet)] overflow-hidden lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      <div
        key={cluster.cluster_key}
        ref={bodyScrollRef}
        className="tb-panel-enter tb-scroll-pane lg:min-h-0 lg:flex-1 lg:overflow-y-auto overscroll-contain"
      >
      <div className="px-6 pt-5 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <a
              href={cluster.primary_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-sm font-semibold text-[var(--tb-accent-text)] hover:underline"
            >
              {cluster.display_id}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
            <IssueTypeBadge
              issueType={cluster.issue_type}
              isSubtask={cluster.is_subtask}
              verbose
            />
            <span className="rounded-full bg-[var(--tb-canvas)] px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--tb-ink-secondary)]">
              SCORE {cluster.score}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-[var(--tb-ink-secondary)]">
              {cluster.status}
              {cluster.priority_label ? ` · ${cluster.priority_label}` : ''}
            </span>
            {cluster.cluster_key.startsWith('jira:') && onSyncTicket && (
              <button
                type="button"
                onClick={() => void onSyncTicket(cluster.display_id)}
                disabled={isSyncingTicket}
                aria-label={`Refresh ${cluster.display_id} from Jira`}
                title={`Refresh ${cluster.display_id} from Jira`}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[9px] bg-[var(--tb-canvas)] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)] disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`h-3 w-3 ${isSyncingTicket ? 'animate-spin text-[var(--tb-accent)]' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={() => onRequestTriage(cluster.cluster_key)}
              disabled={isTriaging}
              className="inline-flex h-7 items-center gap-1 rounded-[9px] bg-[var(--tb-canvas)] px-2.5 text-[11px] font-medium text-[var(--tb-ink)] hover:bg-[var(--tb-inset)] disabled:opacity-50 transition-colors"
            >
              <Cpu className={`h-3 w-3 text-[var(--tb-ink-secondary)] ${isTriaging ? 'animate-pulse text-[var(--tb-accent-text)]' : ''}`} />
              <span>{isTriaging ? 'Triaging...' : 'AI Triage'}</span>
            </button>
          </div>
        </div>

        <h2 className="mt-2.5 text-[20px] font-bold leading-[1.25] tracking-[-0.025em] text-[var(--tb-ink)]">
          {cluster.title}
        </h2>

        {cluster.reasons.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {cluster.reasons.map((r) => (
              <span
                key={r}
                className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--tb-ink-secondary)]"
              >
                {r}
              </span>
            ))}
          </div>
        )}

        <div
          role="group"
          aria-label="Cluster workflow state"
          className="mt-3.5 inline-flex flex-wrap items-center gap-0.5 rounded-[10px] bg-[var(--tb-canvas)] p-1"
        >
          {(
            [
              { label: 'Active', state: 'active' as UserState, preset: undefined },
              { label: 'In Progress', state: 'in_progress' as UserState, preset: undefined },
              { label: '+3h', state: 'snoozed' as UserState, preset: 'later_today' as const },
              { label: 'Tomorrow 9am', state: 'snoozed' as UserState, preset: 'tomorrow_morning' as const },
              { label: 'Next Mon', state: 'snoozed' as UserState, preset: 'next_monday' as const },
              { label: 'Done', state: 'done' as UserState, preset: undefined },
            ] as const
          ).map((btn) => {
            const active =
              btn.state === 'snoozed'
                ? false
                : cluster.user_state === btn.state;
            const snoozeTarget = btn.preset ? computeSnoozePreset(btn.preset) : undefined;
            return (
              <button
                key={btn.label}
                type="button"
                aria-pressed={active}
                title={snoozeTarget ? `Snooze until ${formatSnoozeLabel(snoozeTarget)}` : undefined}
                onClick={() => onSetState(cluster.cluster_key, btn.state, snoozeTarget)}
                className={`h-7 rounded-[7px] px-2.5 text-[11px] font-medium transition-all ${
                  active
                    ? 'bg-[var(--tb-surface)] font-semibold text-[var(--tb-accent-text)] shadow-[var(--tb-shadow-control)]'
                    : 'text-[var(--tb-ink-secondary)] hover:text-[var(--tb-ink)]'
                }`}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="px-6 pb-6 space-y-6">
        {onSaveNote && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
                  Private Note
                </span>
                <span className="text-[10.5px] text-[var(--tb-ink-muted)]">
                  Local only · included in Ask AI
                </span>
              </div>
              <span className="font-mono text-[10px] text-[var(--tb-ink-muted)]">
                {isSavingNote
                  ? 'Saving...'
                  : noteDirty
                    ? 'Unsaved'
                    : note?.updated_at
                      ? `Saved ${formatRelativeTime(note.updated_at)}`
                      : ''}
              </span>
            </div>
            <textarea
              rows={2}
              value={noteDraft}
              onChange={(e) => {
                setNoteDraft(e.target.value);
                setNoteDirty(true);
              }}
              onBlur={() => {
                if (noteDirty) {
                  void onSaveNote(cluster.cluster_key, noteDraft).then(() => {
                    setNoteDirty(false);
                  });
                }
              }}
              placeholder="Jot private context, edge cases, or Slack follow-ups..."
              aria-label={`Private note for ${cluster.display_id}`}
              className="w-full resize-y rounded-[10px] bg-[var(--tb-canvas)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--tb-ink)] placeholder:text-[var(--tb-ink-faint)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none transition-all"
            />
          </div>
        )}
        {effectiveRequirement && (
          <div className="rounded-[12px] bg-[var(--tb-canvas)] px-4 py-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="h-3.5 w-3.5 text-[var(--tb-accent)]" />
                <span className="font-mono text-[11px] font-semibold text-[var(--tb-ink)]">
                  {effectiveRequirement.filename}
                </span>
                <span
                  className={`rounded-[5px] px-1.5 py-0.5 font-mono text-[10px] ${
                    effectiveRequirement.enhanced_by_ai
                      ? 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]'
                      : 'bg-[var(--tb-surface)] text-[var(--tb-ink-secondary)]'
                  }`}
                >
                  {isHydratingRequirement && !requirementMd
                    ? 'Syncing comments...'
                    : effectiveRequirement.enhanced_by_ai
                      ? `AI Enhanced · ${effectiveRequirement.model ?? 'omniroute'}`
                      : 'Ready · Jira MD'}
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--tb-ink-muted)]">
                  {effectiveRequirement.comments_count} comment(s)
                  {effectiveRequirement.total_tokens > 0
                    ? ` · ${effectiveRequirement.total_tokens} tok`
                    : ''}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {showReqPreview && (
                  <div
                    role="group"
                    aria-label="Preview format"
                    className="inline-flex rounded-[7px] bg-[var(--tb-inset)] p-0.5"
                  >
                    {(['formatted', 'raw'] as const).map((mode) => {
                      const active = reqPreviewMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setReqPreviewMode(mode)}
                          className={`rounded-[5px] px-1.5 py-0.5 font-mono text-[10px] capitalize transition-all ${
                            active
                              ? 'bg-[var(--tb-surface)] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]'
                              : 'text-[var(--tb-ink-secondary)] hover:text-[var(--tb-ink)]'
                          }`}
                        >
                          {mode}
                        </button>
                      );
                    })}
                  </div>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(effectiveRequirement.markdown).catch(() => {});
                    setCopiedReq(true);
                    setTimeout(() => setCopiedReq(false), 2000);
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 font-mono text-[10px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
                >
                  {copiedReq ? (
                    <Check className="h-3 w-3 text-[var(--tb-ok)]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedReq ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadRequirement(effectiveRequirement)}
                  className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 font-mono text-[10px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
                >
                  <Download className="h-3 w-3" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowReqPreview((v) => !v)}
                  className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 font-mono text-[10px] text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60 hover:text-[var(--tb-ink)]"
                >
                  {showReqPreview ? (
                    <EyeOff className="h-3 w-3" />
                  ) : (
                    <Eye className="h-3 w-3" />
                  )}
                  <span>{showReqPreview ? 'Hide' : 'Preview'}</span>
                </button>
              </div>
            </div>

            {effectiveRequirement.warning && (
              <p className="rounded-[8px] bg-[var(--tb-warn-tint)] px-3 py-2 text-[11px] text-[var(--tb-warn)]">
                {effectiveRequirement.warning}
              </p>
            )}

            <div className="tb-collapsible" data-open={showReqPreview ? 'true' : 'false'}>
              <div className="overflow-hidden">
                {showReqPreview &&
                  (reqPreviewMode === 'formatted' ? (
                    <div className="max-h-[420px] overflow-y-auto rounded-[10px] bg-[var(--tb-surface)] px-4 py-3.5 shadow-[var(--tb-shadow-control)]">
                      <ChatMarkdown
                        content={rewriteJiraAttachmentUrlsToProxy(
                          effectiveRequirement.markdown,
                          jiraItems[0] ? parseMetadata(jiraItems[0].raw_metadata_json).attachments : undefined,
                        )}
                        knownClusterKeys={knownClusterKeys}
                        onSelectTicketKey={(key) => onSelectCluster?.(`jira:${key}`)}
                      />
                    </div>
                  ) : (
                    <pre className="max-h-[420px] overflow-y-auto rounded-[10px] bg-[var(--tb-surface)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]">
                      {effectiveRequirement.markdown}
                    </pre>
                  ))}
              </div>
            </div>
          </div>
        )}

        {triageBrief && (
          <div className="tb-expand-in">
            <div className="overflow-hidden">
              <div className="rounded-[12px] bg-[var(--tb-canvas)] px-4 py-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-accent)]">
                OmniRoute AI Triage
              </h3>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] tabular-nums text-[var(--tb-ink-muted)]">
                  {triageBrief.model} · {triageBrief.latency_ms}ms · {triageBrief.total_tokens} tok
                </span>
                {onDismissTriage && (
                  <button
                    type="button"
                    onClick={() => onDismissTriage(cluster.cluster_key)}
                    aria-label="Dismiss AI triage brief"
                    title="Dismiss AI triage"
                    className="rounded-[6px] bg-[var(--tb-surface)] p-1 text-[var(--tb-ink-muted)] shadow-[var(--tb-shadow-control)] hover:text-[var(--tb-ink)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[var(--tb-ink)]">{triageBrief.summary}</p>
            <div className="rounded-[10px] bg-[var(--tb-surface)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]">
              <span className="font-mono text-[10px] font-semibold uppercase text-[var(--tb-ink-secondary)] mr-1.5">
                Next:
              </span>
              {triageBrief.next_action}
            </div>
            {triageBrief.blockers_or_risks.length > 0 && (
              <ul className="space-y-1 text-xs text-[var(--tb-accent-strong)]">
                {triageBrief.blockers_or_risks.map((risk) => (
                  <li key={risk}>• {risk}</li>
                ))}
              </ul>
            )}
            {triageBrief.suggested_reply && (
              <div className="rounded-[10px] bg-[var(--tb-surface)] p-3 space-y-1.5 shadow-[var(--tb-shadow-control)]">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase text-[var(--tb-ink-muted)]">
                    Suggested Reply (Copy-Only)
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(triageBrief.suggested_reply ?? '').catch(() => {});
                      setCopiedReply(true);
                      setTimeout(() => setCopiedReply(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[10px] text-[var(--tb-ink)] hover:bg-[var(--tb-inset)]"
                  >
                    {copiedReply ? <Check className="h-3 w-3 text-[var(--tb-ok)]" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedReply ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-[var(--tb-ink)]">{triageBrief.suggested_reply}</p>
              </div>
            )}
            <p className="font-mono text-[10px] text-[var(--tb-ink-muted)]">
              AI-generated summary. Verify against linked Jira/PR sources.
            </p>
              </div>
            </div>
          </div>
        )}

        {jiraItems.length > 0 && (
          <div className="space-y-5">
            {jiraItems.map((item) => {
              const meta = parseMetadata(item.raw_metadata_json);
              const typeInfo = classifyJiraIssueType(meta.issueType, meta.isSubtask);
              const specRows: Array<{ label: string; value: string; mono?: boolean }> = [];
              if (typeInfo) specRows.push({ label: 'Type', value: typeInfo.detailedLabel });
              if (item.priority_label) specRows.push({ label: 'Priority', value: item.priority_label });
              if (meta.assignee) specRows.push({ label: 'Assignee', value: meta.assignee });
              if (meta.reporter) specRows.push({ label: 'Reporter', value: meta.reporter });
              if (meta.sprint) {
                const sprintParts = [meta.sprint];
                if (meta.sprintState && meta.sprintState !== 'ACTIVE' && meta.sprintActive !== true) {
                  sprintParts.push(`(${meta.sprintState.toLowerCase()})`);
                }
                if (meta.sprintEndDate && !Number.isNaN(Date.parse(meta.sprintEndDate))) {
                  sprintParts.push(`· ends ${meta.sprintEndDate.slice(0, 10)}`);
                }
                specRows.push({ label: 'Sprint', value: sprintParts.join(' ') });
              }
              if (item.due_date) specRows.push({ label: 'Due Date', value: item.due_date, mono: true });
              if (meta.createdAt) {
                specRows.push({
                  label: 'Created',
                  value: formatShortTimestamp(meta.createdAt),
                  mono: true,
                });
              }
              specRows.push({
                label: 'Updated',
                value: `${formatShortTimestamp(item.updated_at)} (${formatRelativeTime(item.updated_at)})`,
                mono: true,
              });
              if (meta.resolution) specRows.push({ label: 'Resolution', value: meta.resolution });

              const components = meta.components ?? [];
              const fixVersions = meta.fixVersions ?? [];
              const labels = meta.labels ?? [];
              const hasTags = components.length > 0 || fixVersions.length > 0 || labels.length > 0;

              const description = meta.description?.trim() ?? '';
              const isLongDesc = description.length > 420;
              const isCollapsed = Boolean(collapsedDescIds[item.id]);
              const shownDescription =
                isLongDesc && isCollapsed ? `${description.slice(0, 419).trimEnd()}…` : description;
              const renderedDescriptionMd = shownDescription
                ? convertJiraMarkupToMarkdown(shownDescription, meta.attachments, {
                    imageUrlMode: 'proxy',
                  })
                : '';
              const attachments = meta.attachments ?? [];

              const parentClusterKey = meta.parent ? `jira:${meta.parent.key}` : '';
              const canInspectParent =
                Boolean(parentClusterKey) &&
                Boolean(onSelectCluster) &&
                Boolean(knownClusterKeys?.has(parentClusterKey));

              return (
                <div key={item.id} className="space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
                        Properties
                      </span>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--tb-accent)] hover:underline"
                      >
                        {item.display_id}
                        <ArrowUpRight className="h-3 w-3" />
                      </a>
                      <IssueTypeBadge
                        issueType={meta.issueType}
                        isSubtask={meta.isSubtask}
                        verbose
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[var(--tb-ink-secondary)]">
                      <span className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5">
                        {item.status}
                        {meta.statusCategory &&
                        meta.statusCategory.toLowerCase() !== item.status.toLowerCase()
                          ? ` (${meta.statusCategory})`
                          : ''}
                      </span>
                      <span className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5">
                        Role: {item.role}
                      </span>
                    </div>
                  </div>

                  {specRows.length > 0 && (
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-[12px] bg-[var(--tb-canvas)]/75 px-4 py-3 sm:grid-cols-2">
                      {specRows.map((row) => (
                        <div key={row.label} className="flex items-baseline justify-between gap-3 min-w-0">
                          <dt className="shrink-0 text-[11px] font-medium text-[var(--tb-ink-muted)]">
                            {row.label}
                          </dt>
                          <dd
                            className={`truncate text-right text-xs text-[var(--tb-ink)] ${
                              row.mono ? 'font-mono text-[11px] tabular-nums' : ''
                            }`}
                            title={row.value}
                          >
                            {row.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}

                  {meta.parent && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--tb-canvas)]/60 px-3 py-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-[var(--tb-ink-secondary)]" />
                        <span className="text-[11px] font-medium text-[var(--tb-ink-muted)]">
                          Parent
                        </span>
                        <a
                          href={meta.parent.url ?? `${item.url.split('/browse/')[0]}/browse/${meta.parent.key}`}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate font-mono text-[11.5px] font-semibold text-[var(--tb-accent-text)] hover:underline"
                          title={meta.parent.summary ?? meta.parent.key}
                        >
                          {meta.parent.key}
                          {meta.parent.summary ? `: ${meta.parent.summary}` : ''}
                        </a>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {meta.parent.status && (
                          <span className="rounded-[6px] bg-[var(--tb-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-ink-secondary)]">
                            {meta.parent.status}
                          </span>
                        )}
                        {canInspectParent ? (
                          <button
                            type="button"
                            onClick={() => onSelectCluster?.(parentClusterKey)}
                            className="rounded-[7px] bg-[var(--tb-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
                          >
                            Inspect
                          </button>
                        ) : (
                          onSyncTicket && (
                            <button
                              type="button"
                              disabled={isSyncingTicket}
                              onClick={() => void onSyncTicket(meta.parent!.key)}
                              className="rounded-[7px] bg-[var(--tb-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--tb-accent-text)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60 disabled:opacity-50"
                            >
                              Sync
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {hasTags && (
                    <div className="flex flex-wrap gap-1.5">
                      {components.map((comp) => (
                        <span
                          key={`comp-${comp}`}
                          className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-ink-secondary)]"
                        >
                          comp:{comp}
                        </span>
                      ))}
                      {fixVersions.map((ver) => (
                        <span
                          key={`ver-${ver}`}
                          className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-ink-secondary)]"
                        >
                          v:{ver}
                        </span>
                      ))}
                      {labels.map((lbl) => (
                        <span
                          key={`lbl-${lbl}`}
                          className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-ink-muted)]"
                        >
                          #{lbl}
                        </span>
                      ))}
                    </div>
                  )}

                  {description && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
                          Description
                        </span>
                        {isLongDesc && (
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedDescIds((prev) => ({
                                ...prev,
                                [item.id]: !isCollapsed,
                              }))
                            }
                            className="text-[11px] font-medium text-[var(--tb-accent)] hover:underline"
                          >
                            {isCollapsed ? 'Expand' : 'Collapse'}
                          </button>
                        )}
                      </div>
                      <div className="text-[13px] leading-relaxed text-[var(--tb-ink)]">
                        <ChatMarkdown
                          content={renderedDescriptionMd}
                          knownClusterKeys={knownClusterKeys}
                          onSelectTicketKey={(key) => onSelectCluster?.(`jira:${key}`)}
                        />
                      </div>
                    </div>
                  )}

                  {attachments.length > 0 && (
                    <div className="space-y-2.5 pt-2">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
                          <Paperclip className="h-3 w-3" />
                          <span>Attachments</span>
                        </span>
                        <span className="font-mono text-[10.5px] tabular-nums text-[var(--tb-ink-faint)]">
                          {attachments.length}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {attachments.map((att) => {
                          const proxySrc = buildJiraAttachmentProxyPath(att.id, att.filename);
                          if (isImageAttachment(att)) {
                            return (
                              <AttachmentThumbnail
                                key={att.id}
                                att={att}
                                onSelect={setLightboxAttachment}
                              />
                            );
                          }
                          if (isVideoAttachment(att)) {
                            return (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => setLightboxAttachment(att)}
                                title={`Play ${att.filename}`}
                                className="inline-flex items-center gap-1.5 rounded-[9px] bg-[var(--tb-canvas)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--tb-ink)] hover:bg-[var(--tb-inset)] transition-colors"
                              >
                                <Film className="h-3.5 w-3.5 shrink-0 text-[var(--tb-accent)]" />
                                <span className="max-w-[180px] truncate">{att.filename}</span>
                                <span className="text-[var(--tb-ink-muted)]">· Play</span>
                              </button>
                            );
                          }
                          return (
                            <a
                              key={att.id}
                              href={proxySrc}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-[9px] bg-[var(--tb-canvas)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--tb-accent-text)] hover:bg-[var(--tb-inset)] hover:underline transition-colors"
                            >
                              <Paperclip className="h-3 w-3 shrink-0" />
                              <span className="max-w-[160px] truncate">{att.filename}</span>
                              <ArrowUpRight className="h-2.5 w-2.5 shrink-0" />
                            </a>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {meta.subtasks && meta.subtasks.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
                          Sub-tasks
                        </span>
                        <span className="font-mono text-[10.5px] tabular-nums text-[var(--tb-ink-faint)]">
                          {meta.subtasks.length}
                        </span>
                      </div>
                      <ul className="space-y-1">
                        {meta.subtasks.map((st) => {
                          const stClusterKey = `jira:${st.key}`;
                          const canInspectSub =
                            Boolean(onSelectCluster) &&
                            Boolean(knownClusterKeys?.has(stClusterKey));
                          return (
                            <li
                              key={st.key}
                              className="-mx-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 hover:bg-[var(--tb-canvas)]/75 transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <a
                                  href={st.url ?? `${item.url.split('/browse/')[0]}/browse/${st.key}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="shrink-0 font-mono text-[11.5px] font-semibold text-[var(--tb-accent-text)] hover:underline"
                                >
                                  {st.key}
                                </a>
                                {st.summary && (
                                  <span className="truncate text-xs text-[var(--tb-ink-secondary)]">
                                    {st.summary}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {st.status && (
                                  <span className="rounded-[6px] bg-[var(--tb-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-ink-secondary)]">
                                    {st.status}
                                  </span>
                                )}
                                {canInspectSub ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectCluster?.(stClusterKey)}
                                    className="rounded-[7px] bg-[var(--tb-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
                                  >
                                    Inspect
                                  </button>
                                ) : (
                                  onSyncTicket && (
                                    <button
                                      type="button"
                                      disabled={isSyncingTicket}
                                      onClick={() => void onSyncTicket(st.key)}
                                      className="rounded-[7px] bg-[var(--tb-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--tb-accent-text)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60 disabled:opacity-50"
                                    >
                                      Sync
                                    </button>
                                  )
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {meta.waitingOn && (
                    <p className="rounded-[8px] bg-[var(--tb-canvas)] px-3.5 py-2.5 text-xs text-[var(--tb-ink-secondary)]">
                      Waiting on: <strong className="text-[var(--tb-ink)]">{meta.waitingOn}</strong>
                    </p>
                  )}
                  {meta.excerpt && (
                    <p className="rounded-[8px] bg-[var(--tb-canvas)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--tb-ink)]">
                      {meta.excerpt}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {prItems.length > 0 && (
          <div className="space-y-3">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Linked Bitbucket Pull Requests
            </h3>
            {prItems.map((pr) => {
              const meta = parseMetadata(pr.raw_metadata_json);
              const prDoc = prCommentsByKey[pr.canonical_key];
              const isPrLoading = loadingPrCommentsKey === pr.canonical_key;
              const defaultScope: 'open' | 'all' =
                prDoc && prDoc.open_count > 0 ? 'open' : 'all';
              const prScope = prScopeByKey[pr.canonical_key] ?? defaultScope;
              const prOpenOnly = prScope === 'open';
              const selectedPrMarkdown = prDoc
                ? prOpenOnly
                  ? prDoc.open_only_markdown
                  : prDoc.markdown
                : '';
              const isPrPreviewOpen = Boolean(prPreviewOpenByKey[pr.canonical_key]);
              const prPreviewMode = prPreviewModeByKey[pr.canonical_key] ?? 'formatted';
              const isPrCopied = copiedPrKey === pr.canonical_key;

              return (
                <div
                  key={pr.id}
                  className="rounded-[12px] bg-[var(--tb-canvas)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={pr.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-[var(--tb-accent-text)] hover:underline"
                    >
                      <GitPullRequest className="h-3.5 w-3.5" />
                      {pr.display_id}
                      <ArrowUpRight className="h-3 w-3" />
                    </a>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-[5px] px-2 py-0.5 font-mono text-[10px] font-medium ${buildPillColor(meta.buildStatus)}`}
                      >
                        CI: {meta.buildStatus ?? 'UNKNOWN'}
                      </span>
                      <span
                        className={`rounded-[5px] px-2 py-0.5 font-mono text-[10px] font-medium ${approvalPillColor(meta.approvalStatus)}`}
                      >
                        {meta.approvalStatus ?? 'UNAPPROVED'}
                      </span>
                    </div>
                  </div>

                  {meta.sourceBranch && (
                    <div className="font-mono text-[11px] text-[var(--tb-ink-secondary)]">
                      {meta.sourceBranch} → {meta.targetBranch ?? 'main'}
                    </div>
                  )}

                  {meta.reviewers && meta.reviewers.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {meta.reviewers.map((rev) => (
                        <span
                          key={rev.name}
                          className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 py-0.5 text-[11px] text-[var(--tb-ink)]"
                        >
                          {rev.status === 'APPROVED' ? (
                            <CheckCircle2 className="h-3 w-3 text-[var(--tb-ok)]" />
                          ) : rev.status === 'NEEDS_WORK' ? (
                            <AlertCircle className="h-3 w-3 text-[var(--tb-warn)]" />
                          ) : (
                            <Clock className="h-3 w-3 text-[var(--tb-ink-muted)]" />
                          )}
                          <span>{rev.name}</span>
                        </span>
                      ))}
                      {typeof meta.unresolvedComments === 'number' &&
                        meta.unresolvedComments > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--tb-ink-secondary)]">
                            <MessageSquare className="h-3 w-3" />
                            {meta.unresolvedComments} open
                          </span>
                        )}
                    </div>
                  )}

                  <div className="pt-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <MessageSquare className="h-3 w-3 text-[var(--tb-accent)]" />
                        <span className="font-mono text-[10.5px] font-semibold text-[var(--tb-ink)]">
                          PR Comments
                        </span>
                        <span className="rounded-[5px] bg-[var(--tb-surface)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--tb-ink-secondary)]">
                          {isPrLoading && !prDoc
                            ? 'Pulling...'
                            : prDoc
                              ? `${prDoc.open_count} open · ${prDoc.total_count} total`
                              : 'Ready'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {prDoc &&
                          prDoc.open_count > 0 &&
                          prDoc.open_count < prDoc.total_count && (
                            <div
                              role="group"
                              aria-label="PR comment filter"
                              className="inline-flex rounded-[7px] bg-[var(--tb-inset)] p-0.5"
                            >
                              {(['open', 'all'] as const).map((scope) => {
                                const active = prScope === scope;
                                return (
                                  <button
                                    key={scope}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() =>
                                      setPrScopeByKey((prev) => ({
                                        ...prev,
                                        [pr.canonical_key]: scope,
                                      }))
                                    }
                                    className={`rounded-[5px] px-1.5 py-0.5 font-mono text-[10px] transition-all ${
                                      active
                                        ? 'bg-[var(--tb-surface)] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]'
                                        : 'text-[var(--tb-ink-secondary)] hover:text-[var(--tb-ink)]'
                                    }`}
                                  >
                                    {scope === 'open'
                                      ? `Open (${prDoc.open_count})`
                                      : `All (${prDoc.total_count})`}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyPrComments(
                              cluster.cluster_key,
                              pr.canonical_key,
                              prDoc,
                              prOpenOnly,
                            )
                          }
                          className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 font-mono text-[10px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
                        >
                          {isPrCopied ? (
                            <Check className="h-3 w-3 text-[var(--tb-ok)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{isPrCopied ? 'Copied' : 'Copy for AI'}</span>
                        </button>

                        {prDoc && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                handleDownloadMarkdownFile(prDoc.filename, selectedPrMarkdown)
                              }
                              className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 font-mono text-[10px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
                            >
                              <Download className="h-3 w-3" />
                              <span>Download</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setPrPreviewOpenByKey((prev) => ({
                                  ...prev,
                                  [pr.canonical_key]: !isPrPreviewOpen,
                                }))
                              }
                              className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 font-mono text-[10px] text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60 hover:text-[var(--tb-ink)]"
                            >
                              {isPrPreviewOpen ? (
                                <EyeOff className="h-3 w-3" />
                              ) : (
                                <Eye className="h-3 w-3" />
                              )}
                              <span>{isPrPreviewOpen ? 'Hide' : 'Preview'}</span>
                            </button>
                          </>
                        )}

                        {onEnsurePrComments && (
                          <button
                            type="button"
                            onClick={() =>
                              void onEnsurePrComments(cluster.cluster_key, pr.canonical_key, true)
                            }
                            disabled={isPrLoading}
                            aria-label={`Refresh comments for ${pr.display_id}`}
                            title="Re-pull latest PR comments"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--tb-surface)] text-[var(--tb-ink-muted)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60 hover:text-[var(--tb-ink)] disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3 w-3 ${isPrLoading ? 'animate-spin' : ''}`} />
                          </button>
                        )}
                      </div>
                    </div>

                    {prDoc && isPrPreviewOpen && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-end">
                          <div
                            role="group"
                            aria-label="PR comments preview format"
                            className="inline-flex rounded-[7px] bg-[var(--tb-inset)] p-0.5"
                          >
                            {(['formatted', 'raw'] as const).map((mode) => {
                              const active = prPreviewMode === mode;
                              return (
                                <button
                                  key={mode}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() =>
                                    setPrPreviewModeByKey((prev) => ({
                                      ...prev,
                                      [pr.canonical_key]: mode,
                                    }))
                                  }
                                  className={`rounded-[5px] px-1.5 py-0.5 font-mono text-[10px] capitalize transition-all ${
                                    active
                                      ? 'bg-[var(--tb-surface)] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]'
                                      : 'text-[var(--tb-ink-secondary)] hover:text-[var(--tb-ink)]'
                                  }`}
                                >
                                  {mode}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {prPreviewMode === 'formatted' ? (
                          <div className="max-h-[380px] overflow-y-auto rounded-[10px] bg-[var(--tb-surface)] px-3.5 py-3 shadow-[var(--tb-shadow-control)]">
                            <ChatMarkdown
                              content={selectedPrMarkdown}
                              knownClusterKeys={knownClusterKeys}
                              onSelectTicketKey={(key) => onSelectCluster?.(`jira:${key}`)}
                            />
                          </div>
                        ) : (
                          <pre className="max-h-[380px] overflow-y-auto rounded-[10px] bg-[var(--tb-surface)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)]">
                            {selectedPrMarkdown}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Cross-Source Signal Trail
            </h3>
            <span className="font-mono text-[10.5px] tabular-nums text-[var(--tb-ink-faint)]">
              {cluster.events.length} event(s)
            </span>
          </div>

          {cluster.events.length === 0 ? (
            <p className="text-xs text-[var(--tb-ink-muted)]">No raw signal events recorded yet.</p>
          ) : (
            <ol className="space-y-3.5">
              {cluster.events.map((ev, evIdx) => (
                <li
                  key={ev.id}
                  className="flex items-start gap-2.5"
                >
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                      evIdx === 0 ? 'bg-[var(--tb-accent)]' : 'bg-[var(--tb-ink-faint)]'
                    }`}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {ev.source === 'outlook' && (
                          <Mail className="h-3 w-3 text-[var(--tb-ink-secondary)]" />
                        )}
                        <span className="font-mono text-[10px] font-semibold uppercase text-[var(--tb-ink-secondary)]">
                          {ev.source} · {ev.event_type}
                        </span>
                      </div>
                      <span
                        title={ev.occurred_at}
                        className="font-mono text-[10px] tabular-nums text-[var(--tb-ink-muted)]"
                      >
                        {formatShortTimestamp(ev.occurred_at)} ({formatRelativeTime(ev.occurred_at)})
                      </span>
                    </div>
                    <a
                      href={ev.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block text-xs font-medium text-[var(--tb-accent-text)] hover:underline"
                    >
                      {ev.summary}
                    </a>
                    {ev.excerpt && (
                      <p className="text-xs leading-relaxed text-[var(--tb-ink-secondary)]">
                        {ev.excerpt}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      </div>

      {lightboxAttachment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxAttachment.filename}
          onClick={() => setLightboxAttachment(null)}
          className="tb-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] max-w-[90vw] flex-col overflow-hidden rounded-[16px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-overlay)]"
          >
            <div className="flex items-center justify-between gap-4 px-4 py-2.5">
              <span className="truncate font-mono text-xs font-medium text-[var(--tb-ink)]">
                {lightboxAttachment.filename}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxAttachment.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-[7px] bg-[var(--tb-canvas)] px-2.5 py-1 font-mono text-[10px] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]"
                >
                  <span>Open in Jira</span>
                  <ArrowUpRight className="h-3 w-3" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxAttachment(null)}
                  aria-label="Close attachment preview"
                  className="rounded-[7px] bg-[var(--tb-canvas)] p-1.5 text-[var(--tb-ink-muted)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center overflow-auto bg-[var(--tb-canvas)] p-3">
              {isVideoAttachment(lightboxAttachment) ? (
                <video
                  controls
                  playsInline
                  src={buildJiraAttachmentProxyPath(
                    lightboxAttachment.id,
                    lightboxAttachment.filename,
                  )}
                  className="max-h-[78vh] max-w-[85vw] rounded-[4px]"
                />
              ) : (
                <img
                  src={buildJiraAttachmentProxyPath(
                    lightboxAttachment.id,
                    lightboxAttachment.filename,
                  )}
                  alt={lightboxAttachment.filename}
                  className="max-h-[78vh] max-w-[85vw] object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
