import { displayIdFromCanonical } from './canonical.js';
import { mapJiraStatusToUserState } from './jira-meta.js';
import {
  type BriefBuckets,
  type Bucket,
  type ScoredItem,
  type SourceEvent,
  type TodayBrief,
  type UserState,
  type WorkCluster,
  type WorkItem,
  type WorkItemMetadata,
  WorkItemMetadataSchema,
} from './types.js';

export type ClusterViewFilter =
  | 'today_focus'
  | 'all'
  | 'prs_reviews'
  | 'waiting'
  | 'done_snoozed';

const REASON_PRIORITY_ORDER: string[] = [
  'Build Failed',
  'Needs Work',
  'Blocker',
  'Highest Priority',
  'Overdue',
  'Due Today',
  'Direct @mention',
  'Active Sprint',
  'Ready to Merge',
  'Blocked',
  'Waiting on Others',
  'Snoozed',
  'Done',
];

const WAITING_STATUSES = new Set([
  'in review',
  'blocked',
  'waiting on qa',
  'waiting on infosec',
  'waiting',
]);

const MAX_META_CACHE = 2000;
const metadataCache = new Map<string, WorkItemMetadata>();

export function parseMetadata(rawJson: string): WorkItemMetadata {
  if (!rawJson) return {};
  const cached = metadataCache.get(rawJson);
  if (cached) return cached;

  let result: WorkItemMetadata = {};
  try {
    const parsed: unknown = JSON.parse(rawJson);
    const validated = WorkItemMetadataSchema.safeParse(parsed);
    result = validated.success ? validated.data : {};
  } catch {
    result = {};
  }

  if (metadataCache.size >= MAX_META_CACHE) {
    metadataCache.clear();
  }
  metadataCache.set(rawJson, result);
  return result;
}

export function isActivelySnoozed(
  userState: UserState,
  snoozedUntil: string | null,
  now: Date = new Date(),
): boolean {
  if (userState !== 'snoozed') return false;
  if (!snoozedUntil) return true;
  const untilMs = Date.parse(snoozedUntil);
  if (Number.isNaN(untilMs)) return true;
  return untilMs > now.getTime();
}

function hoursBetween(later: Date, earlierIso: string): number {
  const earlierMs = Date.parse(earlierIso);
  if (Number.isNaN(earlierMs)) return 0;
  return (later.getTime() - earlierMs) / 3_600_000;
}

function toUtcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Pure deterministic priority scorer for a single WorkItem.
 * Computes numeric score and concise reason tags before any optional LLM step.
 */
export function scoreWorkItem(item: WorkItem, now: Date = new Date()): ScoredItem {
  const meta = parseMetadata(item.raw_metadata_json);
  const reasons: string[] = [];
  let score = 0;

  const isPrLike = item.type === 'pr' || item.type === 'ci_failure';
  const statusLower = item.status.trim().toLowerCase();
  const priorityLower = (item.priority_label ?? '').trim().toLowerCase();
  const todayStr = toUtcDateString(now);

  // +100 (Critical / Unblock): Open PR authored by me with FAILED build or NEEDS_WORK
  if (
    item.role === 'author' &&
    isPrLike &&
    statusLower !== 'merged' &&
    statusLower !== 'declined' &&
    (meta.buildStatus === 'FAILED' || meta.approvalStatus === 'NEEDS_WORK')
  ) {
    score += 100;
    if (meta.buildStatus === 'FAILED') reasons.push('Build Failed');
    if (meta.approvalStatus === 'NEEDS_WORK') reasons.push('Needs Work');
  }

  // +90 (Blocker / Due Today): Jira ticket assigned to me with Blocker/Highest or due_date <= today
  if (item.source === 'jira' && item.role === 'assignee') {
    const isBlocker = priorityLower === 'blocker' || priorityLower === 'highest';
    const dueDateStr = item.due_date ? item.due_date.slice(0, 10) : null;
    const isOverdue = dueDateStr !== null && dueDateStr < todayStr;
    const isDueToday = dueDateStr !== null && dueDateStr === todayStr;

    if (isBlocker || isOverdue || isDueToday) {
      score += 90;
      if (priorityLower === 'blocker') reasons.push('Blocker');
      else if (priorityLower === 'highest') reasons.push('Highest Priority');
      if (isOverdue) reasons.push('Overdue');
      else if (isDueToday) reasons.push('Due Today');
    }
  }

  // +80 (Review Debt): Open PR where I am reviewer, UNAPPROVED, updated > 4h ago
  const elapsedHours = hoursBetween(now, item.updated_at);
  if (
    item.role === 'reviewer' &&
    (item.type === 'pr' || item.type === 'review_request') &&
    meta.approvalStatus === 'UNAPPROVED' &&
    elapsedHours > 4
  ) {
    score += 80;
    reasons.push(`Reviewer > ${Math.floor(elapsedHours)}h`);
  }

  // +70 (Direct Ping): Unread @mention or direct question in Jira/Outlook within 24h
  const mentionAnchor = meta.mentionAt ?? item.updated_at;
  const mentionAgeHours = hoursBetween(now, mentionAnchor);
  const isMentionSignal =
    item.type === 'mention' ||
    item.role === 'mentioned' ||
    meta.hasUnreadMention === true;
  if (
    isMentionSignal &&
    (item.source === 'jira' || item.source === 'outlook') &&
    mentionAgeHours <= 24 &&
    mentionAgeHours >= -1
  ) {
    score += 70;
    reasons.push('Direct @mention');
  }

  // +60 (Active Sprint Execution): Jira assigned to me in an active sprint (non-done, non-waiting),
  // or explicitly in In Progress / Selected for Development when sprint metadata is unavailable
  const isJiraDoneStatus =
    mapJiraStatusToUserState(item.status, meta.statusCategory) === 'done';
  const isJiraWaitingStatus = WAITING_STATUSES.has(statusLower);
  const isExplicitActiveStatus =
    statusLower === 'in progress' || statusLower === 'selected for development';
  if (
    item.source === 'jira' &&
    item.role === 'assignee' &&
    !isJiraDoneStatus &&
    !isJiraWaitingStatus &&
    (meta.sprintActive === true || (meta.sprintActive !== false && isExplicitActiveStatus))
  ) {
    score += 60;
    reasons.push('Active Sprint');
  }

  // +30 (Waiting on Others): Approved PR ready to merge OR Jira in In Review / Blocked / Waiting
  const isApprovedPr =
    item.role === 'author' && isPrLike && meta.approvalStatus === 'APPROVED';
  const isWaitingJira =
    item.source === 'jira' && WAITING_STATUSES.has(statusLower);
  if (isApprovedPr || isWaitingJira) {
    score += 30;
    if (isApprovedPr) {
      reasons.push('Ready to Merge');
    } else if (statusLower === 'blocked') {
      reasons.push('Blocked');
    } else {
      reasons.push('Waiting on Others');
    }
  }

  // Penalties
  if (item.user_state === 'done') {
    score -= 1000;
    reasons.push('Done');
  } else if (isActivelySnoozed(item.user_state, item.snoozed_until, now)) {
    score -= 50;
    reasons.push('Snoozed');
  }

  const displayId = displayIdFromCanonical(item.canonical_key);

  return {
    ...item,
    score,
    reasons,
    display_id: displayId,
    citation: {
      id: displayId,
      url: item.url,
    },
  };
}

export interface ClusterInput {
  cluster_key: string;
  user_state: UserState;
  snoozed_until: string | null;
  items: WorkItem[];
  events: SourceEvent[];
}

function sortReasons(reasons: string[]): string[] {
  const unique = [...new Set(reasons)];
  return unique.sort((a, b) => {
    const idxA = REASON_PRIORITY_ORDER.indexOf(a);
    const idxB = REASON_PRIORITY_ORDER.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    if (a.startsWith('Reviewer >') && !b.startsWith('Reviewer >')) return -1;
    if (!a.startsWith('Reviewer >') && b.startsWith('Reviewer >')) return 1;
    return a.localeCompare(b);
  });
}

function isPurelyWaiting(items: ScoredItem[]): boolean {
  if (items.length === 0) return false;
  const hasUrgentAction = items.some((item) => item.score >= 60);
  if (hasUrgentAction) return false;
  return items.some((item) => {
    const meta = parseMetadata(item.raw_metadata_json);
    const st = item.status.trim().toLowerCase();
    return (
      WAITING_STATUSES.has(st) ||
      (item.role === 'author' && meta.approvalStatus === 'APPROVED')
    );
  });
}

function hasPrOrReview(items: ScoredItem[]): boolean {
  return items.some(
    (item) =>
      item.source === 'bitbucket' ||
      item.type === 'pr' ||
      item.type === 'review_request' ||
      item.type === 'ci_failure',
  );
}

/**
 * Scores all items, aggregates clusters, sorts deterministically,
 * and assigns buckets with a hard cap of 5 items in `must_act_today`.
 */
export function scoreAndBucketClusters(
  clustersInput: ClusterInput[],
  now: Date = new Date(),
): { clusters: WorkCluster[]; buckets: BriefBuckets } {
  const scoredClusters: WorkCluster[] = [];

  for (const input of clustersInput) {
    if (input.items.length === 0) continue;

    // Effective cluster-level user_state applies across items
    const scoredItems = input.items
      .map((item) =>
        scoreWorkItem(
          {
            ...item,
            user_state: input.user_state,
            snoozed_until: input.snoozed_until,
          },
          now,
        ),
      )
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.updated_at.localeCompare(a.updated_at) ||
          a.canonical_key.localeCompare(b.canonical_key),
      );

    const primaryJira = scoredItems.find((i) => i.source === 'jira');
    const primaryItem = primaryJira ?? scoredItems[0]!;
    const primaryJiraMeta = primaryJira ? parseMetadata(primaryJira.raw_metadata_json) : {};
    const maxScore = Math.max(...scoredItems.map((i) => i.score));
    const aggregatedReasons = sortReasons(scoredItems.flatMap((i) => i.reasons));
    const latestUpdate = scoredItems.reduce(
      (latest, item) => (item.updated_at > latest ? item.updated_at : latest),
      scoredItems[0]!.updated_at,
    );

    const sortedEvents = [...input.events].sort(
      (a, b) =>
        b.occurred_at.localeCompare(a.occurred_at) || a.id.localeCompare(b.id),
    );

    scoredClusters.push({
      cluster_key: input.cluster_key,
      display_id: displayIdFromCanonical(input.cluster_key),
      title: primaryItem.title,
      primary_url: primaryItem.url,
      status: primaryItem.status,
      priority_label: primaryItem.priority_label,
      issue_type: primaryJiraMeta.issueType ?? null,
      is_subtask: Boolean(primaryJiraMeta.isSubtask),
      user_state: input.user_state,
      snoozed_until: input.snoozed_until,
      score: maxScore,
      reasons: aggregatedReasons,
      bucket: 'fyi_signals', // assigned below
      items: scoredItems,
      events: sortedEvents,
      counts: {
        jira: scoredItems.filter((i) => i.source === 'jira').length,
        bitbucket: scoredItems.filter((i) => i.source === 'bitbucket').length,
        outlook: scoredItems.filter((i) => i.source === 'outlook').length,
        events: sortedEvents.length,
      },
      updated_at: latestUpdate,
    });
  }

  // Deterministic sort: score DESC, updated_at DESC, cluster_key ASC
  scoredClusters.sort(
    (a, b) =>
      b.score - a.score ||
      b.updated_at.localeCompare(a.updated_at) ||
      a.cluster_key.localeCompare(b.cluster_key),
  );

  const buckets: BriefBuckets = {
    must_act_today: [],
    prs_and_reviews: [],
    waiting_blocked: [],
    fyi_signals: [],
  };

  for (const cluster of scoredClusters) {
    const isDone = cluster.user_state === 'done';
    const isSnoozed = isActivelySnoozed(
      cluster.user_state,
      cluster.snoozed_until,
      now,
    );

    let bucket: Bucket;
    if (
      !isDone &&
      !isSnoozed &&
      cluster.score >= 60 &&
      !isPurelyWaiting(cluster.items) &&
      buckets.must_act_today.length < 5
    ) {
      bucket = 'must_act_today';
    } else if (!isDone && !isSnoozed && isPurelyWaiting(cluster.items)) {
      bucket = 'waiting_blocked';
    } else if (!isDone && !isSnoozed && hasPrOrReview(cluster.items)) {
      bucket = 'prs_and_reviews';
    } else {
      bucket = 'fyi_signals';
    }

    cluster.bucket = bucket;
    if (!isDone && !isSnoozed) {
      buckets[bucket].push(cluster);
    }
  }

  return { clusters: scoredClusters, buckets };
}

/**
 * Shared cluster view + search filter used by both server `/api/clusters` and frontend store.
 */
export function filterWorkClusters(
  brief: TodayBrief | null,
  tab: ClusterViewFilter | string,
  searchQuery: string,
  now: Date = new Date(),
): WorkCluster[] {
  if (!brief) return [];
  let list: WorkCluster[];

  switch (tab) {
    case 'today_focus':
      list = brief.buckets.must_act_today;
      break;
    case 'prs_reviews':
      list = brief.clusters.filter(
        (c) =>
          c.user_state !== 'done' &&
          !isActivelySnoozed(c.user_state, c.snoozed_until, now) &&
          (c.bucket === 'prs_and_reviews' ||
            c.items.some(
              (i) =>
                i.source === 'bitbucket' ||
                i.type === 'pr' ||
                i.type === 'review_request' ||
                i.type === 'ci_failure',
            )),
      );
      break;
    case 'waiting':
      list = brief.buckets.waiting_blocked;
      break;
    case 'done_snoozed':
      list = brief.clusters.filter(
        (c) =>
          c.user_state === 'done' ||
          isActivelySnoozed(c.user_state, c.snoozed_until, now),
      );
      break;
    case 'all':
    default:
      list = brief.clusters;
      break;
  }

  const q = searchQuery.trim().toLowerCase();
  if (!q) return list;

  return list.filter((c) => {
    if (
      c.display_id.toLowerCase().includes(q) ||
      c.title.toLowerCase().includes(q) ||
      c.status.toLowerCase().includes(q) ||
      c.reasons.some((r) => r.toLowerCase().includes(q)) ||
      (c.issue_type ?? '').toLowerCase().includes(q) ||
      (c.is_subtask && ('subtask'.includes(q) || 'sub-task'.includes(q)))
    ) {
      return true;
    }
    return c.items.some((item) => {
      const meta = parseMetadata(item.raw_metadata_json);
      return (
        (meta.labels ?? []).some((l) => l.toLowerCase().includes(q)) ||
        (meta.components ?? []).some((comp) => comp.toLowerCase().includes(q)) ||
        (meta.assignee ?? '').toLowerCase().includes(q) ||
        (meta.reporter ?? '').toLowerCase().includes(q) ||
        (meta.parent?.key ?? '').toLowerCase().includes(q) ||
        (meta.sprint ?? '').toLowerCase().includes(q)
      );
    });
  });
}
