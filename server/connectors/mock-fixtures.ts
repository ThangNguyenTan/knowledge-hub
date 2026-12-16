import {
  bitbucketCanonicalKey,
  buildEventFingerprint,
  jiraCanonicalKey,
} from '../../shared/canonical.js';
import { mapJiraStatusToUserState } from '../../shared/jira-meta.js';
import type { SourceEvent, WorkItem } from '../../shared/types.js';
import type { RawOutlookEmail } from './outlook-parser.js';

function hoursAgoIso(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * 3_600_000).toISOString();
}

function daysAheadDate(now: Date, days: number): string {
  return new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export interface MockBitbucketOptions {
  provider: 'datacenter' | 'cloud';
  baseUrl: string;
  workspaceOrProject: string;
}

function buildPrUrl(opts: MockBitbucketOptions, repoSlug: string, prId: number): string {
  const base = opts.baseUrl.replace(/\/+$/, '');
  if (opts.provider === 'datacenter') {
    return `${base}/projects/${encodeURIComponent(opts.workspaceOrProject)}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${prId}`;
  }
  return `https://bitbucket.org/${encodeURIComponent(opts.workspaceOrProject)}/${encodeURIComponent(repoSlug)}/pull-requests/${prId}`;
}

export function buildMockJiraData(
  now: Date,
  jiraBaseUrl = 'https://jira.schwarz',
): { items: WorkItem[]; events: SourceEvent[]; defaultDoneClusters: string[] } {
  const base = jiraBaseUrl.replace(/\/+$/, '');
  const items: WorkItem[] = [
    {
      id: 'jira-wfm-1234',
      canonical_key: jiraCanonicalKey('WFM-1234'),
      cluster_key: jiraCanonicalKey('WFM-1234'),
      source: 'jira',
      type: 'issue',
      title: 'Fix OAuth PKCE token refresh race on concurrent API bursts',
      url: `${base}/browse/WFM-1234`,
      status: 'In Progress',
      priority_label: 'High',
      role: 'assignee',
      due_date: daysAheadDate(now, 1),
      updated_at: hoursAgoIso(now, 1.2),
      last_actor: 'Maya Lin',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1234',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Bug',
        isSubtask: false,
        components: ['Auth', 'Web Client'],
        fixVersions: ['2026.12'],
        createdAt: hoursAgoIso(now, 72),
        description:
          'When 3 dashboard widgets mount concurrently after idle expiry, each fires an independent PKCE refresh request, causing a 401 race.',
        labels: ['auth', 'frontend', 'p1'],
        reporter: 'Devon Park',
        assignee: 'You',
        hasUnreadMention: true,
        mentionAt: hoursAgoIso(now, 1.2),
        excerpt: '@you QA reproduced the 401 loop when 3 widgets mount simultaneously after idle.',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1289',
      canonical_key: jiraCanonicalKey('WFM-1289'),
      cluster_key: jiraCanonicalKey('WFM-1289'),
      source: 'jira',
      type: 'issue',
      title: 'Production telemetry batcher drops flush on Safari beforeunload',
      url: `${base}/browse/WFM-1289`,
      status: 'Selected for Development',
      priority_label: 'Blocker',
      role: 'assignee',
      due_date: daysAheadDate(now, 0),
      updated_at: hoursAgoIso(now, 2.5),
      last_actor: 'Elena Rostova',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1289',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Bug',
        isSubtask: false,
        components: ['Telemetry'],
        fixVersions: ['2026.12-hotfix'],
        createdAt: hoursAgoIso(now, 16),
        description:
          'Safari cancels fetch(..., { keepalive: true }) during beforeunload when payload exceeds 64KB or tab closes immediately. Migrate flush to navigator.sendBeacon.',
        labels: ['telemetry', 'release-blocker'],
        reporter: 'Elena Rostova',
        assignee: 'You',
        excerpt: 'Assigned as release blocker for today’s 18:00 cut. Switch flush to navigator.sendBeacon.',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1256',
      canonical_key: jiraCanonicalKey('WFM-1256'),
      cluster_key: jiraCanonicalKey('WFM-1256'),
      source: 'jira',
      type: 'issue',
      title: 'Migrate schedule grid keyboard shortcuts to command registry',
      url: `${base}/browse/WFM-1256`,
      status: 'In Review',
      priority_label: 'Medium',
      role: 'watcher',
      due_date: daysAheadDate(now, 3),
      updated_at: hoursAgoIso(now, 7.5),
      last_actor: 'Marcus Vance',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1256',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Feature',
        isSubtask: false,
        components: ['Schedule Grid'],
        createdAt: hoursAgoIso(now, 96),
        description:
          'Consolidate ad-hoc keydown listeners in the schedule grid into the central command registry with conflict detection.',
        labels: ['a11y', 'keyboard'],
        reporter: 'Marcus Vance',
        assignee: 'Marcus Vance',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1271',
      canonical_key: jiraCanonicalKey('WFM-1271'),
      cluster_key: jiraCanonicalKey('WFM-1271'),
      source: 'jira',
      type: 'mention',
      title: 'Confirm GraphQL pagination cursor contract for shift roster export',
      url: `${base}/browse/WFM-1271`,
      status: 'In Progress',
      priority_label: 'Medium',
      role: 'mentioned',
      due_date: daysAheadDate(now, 2),
      updated_at: hoursAgoIso(now, 3.1),
      last_actor: 'Priya Nair',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1271',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Task',
        labels: ['api-contract'],
        reporter: 'Priya Nair',
        assignee: 'Priya Nair',
        hasUnreadMention: true,
        mentionAt: hoursAgoIso(now, 3.1),
        excerpt: '@you Can we lock `afterCursor` as opaque base64 before backend freezes schema?',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1240',
      canonical_key: jiraCanonicalKey('WFM-1240'),
      cluster_key: jiraCanonicalKey('WFM-1240'),
      source: 'jira',
      type: 'issue',
      title: 'Add virtualized row windowing for 10k-shift audit table',
      url: `${base}/browse/WFM-1240`,
      status: 'In Progress',
      priority_label: 'High',
      role: 'assignee',
      due_date: daysAheadDate(now, 2),
      updated_at: hoursAgoIso(now, 5.0),
      last_actor: 'You',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1240',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Story',
        isSubtask: false,
        components: ['Audit Table'],
        createdAt: hoursAgoIso(now, 120),
        description:
          'Replace full DOM table rendering with windowed row virtualization to keep 10k-shift audit scrolling at 60fps.',
        subtasks: [
          {
            key: 'WFM-1241',
            summary: 'Benchmark virtualizer scroll FPS at 10k rows',
            status: 'In Progress',
            issueType: 'Sub-task',
            url: `${base}/browse/WFM-1241`,
          },
        ],
        labels: ['performance', 'frontend'],
        reporter: 'Devon Park',
        assignee: 'You',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1218',
      canonical_key: jiraCanonicalKey('WFM-1218'),
      cluster_key: jiraCanonicalKey('WFM-1218'),
      source: 'jira',
      type: 'issue',
      title: 'Expose rate-limit remaining headers on BFF session endpoint',
      url: `${base}/browse/WFM-1218`,
      status: 'In Review',
      priority_label: 'Medium',
      role: 'assignee',
      due_date: daysAheadDate(now, 4),
      updated_at: hoursAgoIso(now, 9.0),
      last_actor: 'Liam Chen',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1218',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Sub-task',
        isSubtask: true,
        components: ['API Gateway'],
        parent: {
          key: 'WFM-1200',
          summary: 'BFF Session Rate Limiting & Observability',
          status: 'In Progress',
          issueType: 'Story',
          url: `${base}/browse/WFM-1200`,
        },
        labels: ['bff', 'headers'],
        reporter: 'You',
        assignee: 'You',
        waitingOn: 'Liam Chen (Final merge window)',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1195',
      canonical_key: jiraCanonicalKey('WFM-1195'),
      cluster_key: jiraCanonicalKey('WFM-1195'),
      source: 'jira',
      type: 'issue',
      title: 'Rotate staging webhook signing secret in Vault policy',
      url: `${base}/browse/WFM-1195`,
      status: 'Blocked',
      priority_label: 'Medium',
      role: 'assignee',
      due_date: daysAheadDate(now, 5),
      updated_at: hoursAgoIso(now, 28.0),
      last_actor: 'SecOps Bot',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1195',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Task',
        labels: ['security', 'infra'],
        reporter: 'You',
        assignee: 'You',
        waitingOn: 'InfoSec IAM policy approval',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1302',
      canonical_key: jiraCanonicalKey('WFM-1302'),
      cluster_key: jiraCanonicalKey('WFM-1302'),
      source: 'jira',
      type: 'issue',
      title: 'Explore React 19 compiler adoption notes for Q1 tech radar',
      url: `${base}/browse/WFM-1302`,
      status: 'Backlog',
      priority_label: 'Low',
      role: 'watcher',
      due_date: null,
      updated_at: hoursAgoIso(now, 32.0),
      last_actor: 'Devon Park',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1302',
        sprint: 'Backlog',
        sprintActive: false,
        issueType: 'Spike',
        labels: ['rfc'],
        reporter: 'Devon Park',
        assignee: 'Unassigned',
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'jira-wfm-1204',
      canonical_key: jiraCanonicalKey('WFM-1204'),
      cluster_key: jiraCanonicalKey('WFM-1204'),
      source: 'jira',
      type: 'issue',
      title: 'Fix tabular-nums CSS alignment in payroll summary export',
      url: `${base}/browse/WFM-1204`,
      status: 'Done',
      priority_label: 'Medium',
      role: 'assignee',
      due_date: daysAheadDate(now, -1),
      updated_at: hoursAgoIso(now, 18.0),
      last_actor: 'You',
      raw_metadata_json: JSON.stringify({
        issueKey: 'WFM-1204',
        sprint: 'Sprint 42 — Core Telemetry & Reviews',
        sprintActive: true,
        issueType: 'Bug',
        labels: ['ui'],
        reporter: 'Maya Lin',
        assignee: 'You',
      }),
      user_state: 'done',
      snoozed_until: null,
    },
  ];

  const events: SourceEvent[] = [
    {
      id: 'ev-jira-1234-mention',
      fingerprint: buildEventFingerprint(jiraCanonicalKey('WFM-1234'), 'mention', hoursAgoIso(now, 1.2)),
      canonical_key: jiraCanonicalKey('WFM-1234'),
      cluster_key: jiraCanonicalKey('WFM-1234'),
      source: 'jira',
      event_type: 'mention',
      actor: 'Maya Lin',
      summary: 'Maya Lin mentioned you on WFM-1234',
      excerpt: '@you QA reproduced the 401 loop when 3 widgets mount simultaneously after idle.',
      url: `${base}/browse/WFM-1234?focusedCommentId=99412`,
      occurred_at: hoursAgoIso(now, 1.2),
      raw_json: JSON.stringify({ issueKey: 'WFM-1234' }),
    },
    {
      id: 'ev-jira-1289-assign',
      fingerprint: buildEventFingerprint(jiraCanonicalKey('WFM-1289'), 'reassigned', hoursAgoIso(now, 2.5)),
      canonical_key: jiraCanonicalKey('WFM-1289'),
      cluster_key: jiraCanonicalKey('WFM-1289'),
      source: 'jira',
      event_type: 'reassigned',
      actor: 'Elena Rostova',
      summary: 'Elena Rostova assigned WFM-1289 (Blocker) to you',
      excerpt: 'Assigned as release blocker for today’s 18:00 cut. Switch flush to navigator.sendBeacon.',
      url: `${base}/browse/WFM-1289`,
      occurred_at: hoursAgoIso(now, 2.5),
      raw_json: JSON.stringify({ issueKey: 'WFM-1289' }),
    },
    {
      id: 'ev-jira-1271-mention',
      fingerprint: buildEventFingerprint(jiraCanonicalKey('WFM-1271'), 'mention', hoursAgoIso(now, 3.1)),
      canonical_key: jiraCanonicalKey('WFM-1271'),
      cluster_key: jiraCanonicalKey('WFM-1271'),
      source: 'jira',
      event_type: 'mention',
      actor: 'Priya Nair',
      summary: 'Priya Nair mentioned you on WFM-1271',
      excerpt: '@you Can we lock `afterCursor` as opaque base64 before backend freezes schema?',
      url: `${base}/browse/WFM-1271?focusedCommentId=99488`,
      occurred_at: hoursAgoIso(now, 3.1),
      raw_json: JSON.stringify({ issueKey: 'WFM-1271' }),
    },
  ];

  return {
    items: items.map((item) => ({
      ...item,
      user_state: mapJiraStatusToUserState(item.status),
    })),
    events,
    defaultDoneClusters: [jiraCanonicalKey('WFM-1204')],
  };
}

export function buildMockBitbucketData(
  now: Date,
  opts: MockBitbucketOptions = {
    provider: 'datacenter',
    baseUrl: 'https://bitbucket.mgm-tp.com',
    workspaceOrProject: 'WFM',
  },
): { items: WorkItem[]; events: SourceEvent[] } {
  const pr842Key = bitbucketCanonicalKey('wfm-bsd-client-next', 842);
  const pr851Key = bitbucketCanonicalKey('wfm-bsd-client-next', 851);
  const pr847Key = bitbucketCanonicalKey('wfm-bsd-client-next', 847);
  const pr319Key = bitbucketCanonicalKey('wfm-api-gateway', 319);
  const pr112Key = bitbucketCanonicalKey('wfm-design-tokens', 112);

  const url842 = buildPrUrl(opts, 'wfm-bsd-client-next', 842);
  const url851 = buildPrUrl(opts, 'wfm-bsd-client-next', 851);
  const url847 = buildPrUrl(opts, 'wfm-bsd-client-next', 847);
  const url319 = buildPrUrl(opts, 'wfm-api-gateway', 319);
  const url112 = buildPrUrl(opts, 'wfm-design-tokens', 112);

  const items: WorkItem[] = [
    {
      id: 'bb-842',
      canonical_key: pr842Key,
      cluster_key: jiraCanonicalKey('WFM-1234'),
      source: 'bitbucket',
      type: 'ci_failure',
      title: 'WFM-1234: Deduplicate concurrent PKCE refresh promises',
      url: url842,
      status: 'OPEN',
      priority_label: 'Critical',
      role: 'author',
      due_date: null,
      updated_at: hoursAgoIso(now, 0.7),
      last_actor: 'CI Pipeline',
      raw_metadata_json: JSON.stringify({
        repoSlug: 'wfm-bsd-client-next',
        prId: 842,
        sourceBranch: 'fix/WFM-1234-pkce-refresh-lock',
        targetBranch: 'main',
        buildStatus: 'FAILED',
        approvalStatus: 'NEEDS_WORK',
        unresolvedComments: 2,
        reviewers: [
          { name: 'Liam Chen', status: 'NEEDS_WORK' },
          { name: 'Maya Lin', status: 'UNAPPROVED' },
        ],
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'bb-851',
      canonical_key: pr851Key,
      cluster_key: jiraCanonicalKey('WFM-1256'),
      source: 'bitbucket',
      type: 'review_request',
      title: 'WFM-1256: Command registry for schedule grid shortcuts',
      url: url851,
      status: 'OPEN',
      priority_label: 'High',
      role: 'reviewer',
      due_date: null,
      updated_at: hoursAgoIso(now, 7.2),
      last_actor: 'Marcus Vance',
      raw_metadata_json: JSON.stringify({
        repoSlug: 'wfm-bsd-client-next',
        prId: 851,
        sourceBranch: 'feat/WFM-1256-command-registry',
        targetBranch: 'main',
        buildStatus: 'SUCCESSFUL',
        approvalStatus: 'UNAPPROVED',
        unresolvedComments: 0,
        reviewers: [
          { name: 'You', status: 'UNAPPROVED' },
          { name: 'Devon Park', status: 'APPROVED' },
        ],
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'bb-847',
      canonical_key: pr847Key,
      cluster_key: jiraCanonicalKey('WFM-1240'),
      source: 'bitbucket',
      type: 'pr',
      title: 'WFM-1240: Virtualized shift audit table row windowing',
      url: url847,
      status: 'OPEN',
      priority_label: 'Medium',
      role: 'author',
      due_date: null,
      updated_at: hoursAgoIso(now, 4.5),
      last_actor: 'You',
      raw_metadata_json: JSON.stringify({
        repoSlug: 'wfm-bsd-client-next',
        prId: 847,
        sourceBranch: 'feat/WFM-1240-audit-windowing',
        targetBranch: 'main',
        buildStatus: 'INPROGRESS',
        approvalStatus: 'UNAPPROVED',
        unresolvedComments: 1,
        reviewers: [{ name: 'Priya Nair', status: 'UNAPPROVED' }],
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'bb-319',
      canonical_key: pr319Key,
      cluster_key: jiraCanonicalKey('WFM-1218'),
      source: 'bitbucket',
      type: 'pr',
      title: 'WFM-1218: Forward X-RateLimit-Remaining headers from BFF',
      url: url319,
      status: 'OPEN',
      priority_label: 'Low',
      role: 'author',
      due_date: null,
      updated_at: hoursAgoIso(now, 9.0),
      last_actor: 'Liam Chen',
      raw_metadata_json: JSON.stringify({
        repoSlug: 'wfm-api-gateway',
        prId: 319,
        sourceBranch: 'feat/WFM-1218-ratelimit-headers',
        targetBranch: 'main',
        buildStatus: 'SUCCESSFUL',
        approvalStatus: 'APPROVED',
        unresolvedComments: 0,
        reviewers: [
          { name: 'Liam Chen', status: 'APPROVED' },
          { name: 'Priya Nair', status: 'APPROVED' },
        ],
      }),
      user_state: 'active',
      snoozed_until: null,
    },
    {
      id: 'bb-112',
      canonical_key: pr112Key,
      cluster_key: pr112Key,
      source: 'bitbucket',
      type: 'review_request',
      title: 'Align tabular-nums monospace token scale in CSS variables',
      url: url112,
      status: 'OPEN',
      priority_label: 'Medium',
      role: 'reviewer',
      due_date: null,
      updated_at: hoursAgoIso(now, 2.2),
      last_actor: 'Sora Takahashi',
      raw_metadata_json: JSON.stringify({
        repoSlug: 'wfm-design-tokens',
        prId: 112,
        sourceBranch: 'chore/tabular-mono-tokens',
        targetBranch: 'main',
        buildStatus: 'SUCCESSFUL',
        approvalStatus: 'UNAPPROVED',
        unresolvedComments: 0,
        reviewers: [{ name: 'You', status: 'UNAPPROVED' }],
      }),
      user_state: 'active',
      snoozed_until: null,
    },
  ];

  const events: SourceEvent[] = [
    {
      id: 'ev-bb-842-fail',
      fingerprint: buildEventFingerprint(pr842Key, 'ci_failure', hoursAgoIso(now, 0.7)),
      canonical_key: pr842Key,
      cluster_key: jiraCanonicalKey('WFM-1234'),
      source: 'bitbucket',
      event_type: 'ci_failure',
      actor: 'Bitbucket Pipelines',
      summary: 'Build failed on PR #842 (unit-auth-race)',
      excerpt: 'authRefresh.spec.ts > rejects stale promise on 401 retry: expected 1 call, got 2.',
      url: url842,
      occurred_at: hoursAgoIso(now, 0.7),
      raw_json: JSON.stringify({ prId: 842, buildStatus: 'FAILED' }),
    },
    {
      id: 'ev-bb-842-needs-work',
      fingerprint: buildEventFingerprint(pr842Key, 'needs_work', hoursAgoIso(now, 1.5)),
      canonical_key: pr842Key,
      cluster_key: jiraCanonicalKey('WFM-1234'),
      source: 'bitbucket',
      event_type: 'needs_work',
      actor: 'Liam Chen',
      summary: 'Liam Chen marked PR #842 as Needs Work',
      excerpt: 'Clear the in-flight promise in a finally block so subsequent logins do not reuse rejected promises.',
      url: `${url842}#comment-4102`,
      occurred_at: hoursAgoIso(now, 1.5),
      raw_json: JSON.stringify({ prId: 842, reviewer: 'Liam Chen' }),
    },
    {
      id: 'ev-bb-851-review',
      fingerprint: buildEventFingerprint(pr851Key, 'review_request', hoursAgoIso(now, 7.2)),
      canonical_key: pr851Key,
      cluster_key: jiraCanonicalKey('WFM-1256'),
      source: 'bitbucket',
      event_type: 'review_request',
      actor: 'Marcus Vance',
      summary: 'Marcus Vance requested your review on PR #851',
      excerpt: 'Ready for a11y + keyboard shortcut review (+184 / -62 across 4 files).',
      url: url851,
      occurred_at: hoursAgoIso(now, 7.2),
      raw_json: JSON.stringify({ prId: 851 }),
    },
  ];

  return { items, events };
}

export interface MockOutlookOptions {
  jiraBaseUrl: string;
  bitbucketBaseUrl: string;
  bitbucketProvider: 'datacenter' | 'cloud';
  workspaceOrProject: string;
  outlookWebmailUrl: string;
}

export function buildMockOutlookEmails(
  now: Date,
  opts: MockOutlookOptions = {
    jiraBaseUrl: 'https://jira.schwarz',
    bitbucketBaseUrl: 'https://bitbucket.mgm-tp.com',
    bitbucketProvider: 'datacenter',
    workspaceOrProject: 'WFM',
    outlookWebmailUrl: 'https://webmail.mgm-tp.com/owa/#path=/mail',
  },
): RawOutlookEmail[] {
  const jiraBase = opts.jiraBaseUrl.replace(/\/+$/, '');
  const pr842Url = buildPrUrl(
    {
      provider: opts.bitbucketProvider,
      baseUrl: opts.bitbucketBaseUrl,
      workspaceOrProject: opts.workspaceOrProject,
    },
    'wfm-bsd-client-next',
    842,
  );
  const pr112Url = buildPrUrl(
    {
      provider: opts.bitbucketProvider,
      baseUrl: opts.bitbucketBaseUrl,
      workspaceOrProject: opts.workspaceOrProject,
    },
    'wfm-design-tokens',
    112,
  );

  return [
    {
      // Intentionally shares the exact 15-min window & event_type as ev-bb-842-fail
      id: 'mail-101',
      subject: '[Bitbucket] Build failed on wfm-bsd-client-next PR #842 (WFM-1234)',
      from: 'Bitbucket Notifications <bitbucket@mgm-tp.com>',
      receivedAt: hoursAgoIso(now, 0.7),
      webLink: opts.outlookWebmailUrl,
      bodyText: `
        Pipeline #4419 failed on branch fix/WFM-1234-pkce-refresh-lock.
        View this pull request in Bitbucket: ${pr842Url}
        Unsubscribe from this notification.
      `,
    },
    {
      id: 'mail-102',
      subject: '[Jira] (WFM-1289) Production telemetry batcher drops flush on Safari',
      from: 'Elena Rostova (Jira) <jira@jira.schwarz>',
      receivedAt: hoursAgoIso(now, 2.5),
      webLink: opts.outlookWebmailUrl,
      bodyText: `
        Elena Rostova assigned WFM-1289 to you as a Blocker for today's release cut.
        ${jiraBase}/browse/WFM-1289
        --
        This message was automatically generated by Atlassian Jira
      `,
    },
    {
      id: 'mail-103',
      subject: '[Jira] (WFM-1271) Priya Nair mentioned you',
      from: 'Priya Nair (Jira) <jira@jira.schwarz>',
      receivedAt: hoursAgoIso(now, 3.1),
      webLink: opts.outlookWebmailUrl,
      bodyText: `
        Priya Nair mentioned you on WFM-1271:
        "@you Can we lock afterCursor as opaque base64 before backend freezes schema?"
        ${jiraBase}/browse/WFM-1271
        --
        This message was automatically generated by Atlassian Jira
      `,
    },
    {
      id: 'mail-104',
      subject: '[Bitbucket] Review requested: wfm-design-tokens PR #112',
      from: 'Sora Takahashi <bitbucket@mgm-tp.com>',
      receivedAt: hoursAgoIso(now, 2.2),
      webLink: opts.outlookWebmailUrl,
      bodyText: `
        Sora Takahashi requested your review on wfm-design-tokens PR #112: Align tabular-nums monospace token scale.
        ${pr112Url}
        Manage your notification preferences
      `,
    },
    {
      id: 'mail-105',
      subject: '[Jira] (WFM-1302) Backlog spike updated by Devon Park',
      from: 'Devon Park (Jira) <jira@jira.schwarz>',
      receivedAt: hoursAgoIso(now, 14.0),
      webLink: opts.outlookWebmailUrl,
      bodyText: `
        Devon Park added Q1 React 19 compiler benchmarks to WFM-1302.
        ${jiraBase}/browse/WFM-1302
        You are receiving this email because you are watching this issue.
      `,
    },
  ];
}
