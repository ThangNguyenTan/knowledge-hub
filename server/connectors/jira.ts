import { z } from 'zod';
import { buildEventFingerprint, jiraCanonicalKey } from '../../shared/canonical.js';
import {
  extractPlainJiraText,
  isJiraSprintActive,
  mapJiraStatusToUserState,
  parseJiraSprintField,
  selectPrimaryJiraSprint,
  type ParsedJiraSprint,
} from '../../shared/jira-meta.js';
import type {
  ConnectorConfig,
  JiraAttachment,
  Role,
  SourceEvent,
  WorkItem,
} from '../../shared/types.js';
import { buildMockJiraData } from './mock-fixtures.js';
import type { ConnectorContext, ConnectorSyncOutput } from './types.js';

const sprintFieldIdCache = new Map<string, string | null>();
const ISSUE_DETAIL_TTL_MS = 60_000;
const issueDetailCache = new Map<string, { expiresAt: number; detail: JiraIssueDetail }>();

const ATTACHMENT_CACHE_TTL_MS = 15 * 60_000;
const ATTACHMENT_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const attachmentContentCache = new Map<
  string,
  { expiresAt: number; result: JiraAttachmentContentResult }
>();
let attachmentCacheBytes = 0;
const inFlightAttachments = new Map<string, Promise<JiraAttachmentContentResult | null>>();

export function clearJiraSprintFieldCacheForTests(): void {
  sprintFieldIdCache.clear();
  issueDetailCache.clear();
  attachmentContentCache.clear();
  attachmentCacheBytes = 0;
  inFlightAttachments.clear();
}

const JiraFieldMetaSchema = z.array(
  z.object({
    id: z.string().optional(),
    name: z.string().optional(),
    schema: z
      .object({
        custom: z.string().optional(),
      })
      .optional(),
  }),
);

async function discoverSprintFieldId(
  baseUrl: string,
  provider: 'datacenter' | 'cloud',
  authHeader: string,
): Promise<string | null> {
  const override = process.env.JIRA_SPRINT_FIELD?.trim();
  if (override) return override;

  if (sprintFieldIdCache.has(baseUrl)) {
    return sprintFieldIdCache.get(baseUrl) ?? null;
  }

  const fieldEndpoint =
    provider === 'datacenter'
      ? `${baseUrl}/rest/api/2/field`
      : `${baseUrl}/rest/api/3/field`;

  try {
    const response = await fetch(fieldEndpoint, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return null;
    }
    const raw: unknown = await response.json();
    const parsed = JiraFieldMetaSchema.safeParse(raw);
    if (!parsed.success) {
      return null;
    }

    const matched = parsed.data.find(
      (f) =>
        f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint' ||
        f.name?.trim().toLowerCase() === 'sprint',
    );
    const fieldId = matched?.id ?? null;
    sprintFieldIdCache.set(baseUrl, fieldId);
    return fieldId;
  } catch {
    return null;
  }
}

const JiraAttachmentNodeSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  filename: z.string(),
  mimeType: z.string().nullable().optional(),
  size: z.number().int().nonnegative().nullable().optional(),
  content: z.string().url(),
  thumbnail: z.string().url().nullable().optional(),
});

function mapJiraAttachments(
  raw?: Array<z.infer<typeof JiraAttachmentNodeSchema>>,
): JiraAttachment[] {
  if (!raw || raw.length === 0) return [];
  return raw.slice(0, 30).map((a) => ({
    id: a.id,
    filename: a.filename,
    mimeType: a.mimeType ?? undefined,
    size: a.size ?? undefined,
    url: a.content,
    thumbnailUrl: a.thumbnail ?? undefined,
  }));
}

const JiraLinkedIssueNodeSchema = z.object({
  key: z.string(),
  fields: z
    .object({
      summary: z.string().optional(),
      status: z.object({ name: z.string() }).optional(),
      issuetype: z.object({ name: z.string() }).optional(),
    })
    .optional(),
});

const JiraIssueNodeSchema = z.object({
  key: z.string(),
  fields: z
    .object({
      summary: z.string(),
      description: z.unknown().optional(),
      status: z
        .object({
          name: z.string(),
          statusCategory: z
            .object({
              name: z.string().optional(),
              key: z.string().optional(),
            })
            .optional(),
        })
        .optional(),
      priority: z.object({ name: z.string() }).nullable().optional(),
      issuetype: z
        .object({
          name: z.string(),
          subtask: z.boolean().optional(),
        })
        .optional(),
      parent: JiraLinkedIssueNodeSchema.nullable().optional(),
      subtasks: z.array(JiraLinkedIssueNodeSchema).optional(),
      components: z.array(z.object({ name: z.string() })).optional(),
      fixVersions: z.array(z.object({ name: z.string() })).optional(),
      attachment: z.array(JiraAttachmentNodeSchema).optional(),
      resolution: z.object({ name: z.string() }).nullable().optional(),
      created: z.string().nullable().optional(),
      duedate: z.string().nullable().optional(),
      updated: z.string(),
      labels: z.array(z.string()).optional(),
      reporter: z.object({ displayName: z.string() }).nullable().optional(),
      assignee: z.object({ displayName: z.string() }).nullable().optional(),
      comment: z
        .object({
          comments: z
            .array(
              z.object({
                id: z.string(),
                body: z.unknown().optional(),
                author: z.object({ displayName: z.string() }).optional(),
                updated: z.string(),
              }),
            )
            .optional(),
        })
        .optional(),
    })
    .passthrough(),
});

type JiraIssueNode = z.infer<typeof JiraIssueNodeSchema>;

const JiraIssueResponseSchema = z.object({
  issues: z.array(JiraIssueNodeSchema),
});

export function hasJiraCredentials(provider: 'datacenter' | 'cloud' = 'datacenter'): boolean {
  const token = process.env.JIRA_API_TOKEN;
  if (!token) return false;
  if (provider === 'cloud') {
    return Boolean(process.env.JIRA_EMAIL);
  }
  if (process.env.JIRA_AUTH_TYPE === 'basic') {
    return Boolean(process.env.JIRA_USERNAME || process.env.JIRA_EMAIL);
  }
  return true;
}

function buildJiraAuthHeader(provider: 'datacenter' | 'cloud'): string | null {
  const token = process.env.JIRA_API_TOKEN;
  if (!token) return null;

  if (provider === 'cloud' || process.env.JIRA_AUTH_TYPE === 'basic') {
    const user = process.env.JIRA_USERNAME || process.env.JIRA_EMAIL;
    if (!user) return null;
    return `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;
  }

  return `Bearer ${token}`;
}

const JIRA_SYNC_BASE_FIELDS = [
  'summary',
  'description',
  'status',
  'priority',
  'issuetype',
  'parent',
  'subtasks',
  'components',
  'fixVersions',
  'attachment',
  'resolution',
  'created',
  'duedate',
  'updated',
  'labels',
  'reporter',
  'assignee',
  'comment',
];

function buildJiraSyncFields(sprintFieldId: string | null): string[] {
  if (sprintFieldId && !JIRA_SYNC_BASE_FIELDS.includes(sprintFieldId)) {
    return [...JIRA_SYNC_BASE_FIELDS, sprintFieldId];
  }
  return JIRA_SYNC_BASE_FIELDS;
}

function mapJiraIssueToWorkItemAndEvent(params: {
  issue: JiraIssueNode;
  baseUrl: string;
  now: Date;
  isPrimaryAssignee: boolean;
  primarySprint?: ParsedJiraSprint;
  roleOverride?: Role | null;
}): { item: WorkItem; event: SourceEvent | null } {
  const { issue, baseUrl, now, isPrimaryAssignee, primarySprint, roleOverride } = params;
  const canonical = jiraCanonicalKey(issue.key);
  const url = `${baseUrl}/browse/${issue.key}`;
  const status = issue.fields.status?.name ?? 'Open';
  const priority = issue.fields.priority?.name ?? null;
  const updated = new Date(issue.fields.updated).toISOString();
  const dayAgoMs = now.getTime() - 86_400_000;

  const latestComment = issue.fields.comment?.comments?.at(-1);
  const commentText = latestComment ? extractPlainJiraText(latestComment.body, 220) : '';
  const descriptionText = extractPlainJiraText(issue.fields.description, 12_000);
  const attachments = mapJiraAttachments(issue.fields.attachment);
  const commentTimeIso = latestComment
    ? new Date(latestComment.updated).toISOString()
    : null;
  const hasRecentMention = Boolean(
    commentTimeIso &&
      Date.parse(commentTimeIso) >= dayAgoMs &&
      (commentText.includes('@') || !isPrimaryAssignee),
  );

  const role: Role =
    roleOverride ??
    (isPrimaryAssignee
      ? 'assignee'
      : hasRecentMention
        ? 'mentioned'
        : 'watcher');

  const parent = issue.fields.parent
    ? {
        key: issue.fields.parent.key,
        summary: issue.fields.parent.fields?.summary,
        status: issue.fields.parent.fields?.status?.name,
        issueType: issue.fields.parent.fields?.issuetype?.name,
        url: `${baseUrl}/browse/${issue.fields.parent.key}`,
      }
    : undefined;

  const subtasks = issue.fields.subtasks?.length
    ? issue.fields.subtasks.map((st) => ({
        key: st.key,
        summary: st.fields?.summary,
        status: st.fields?.status?.name,
        issueType: st.fields?.issuetype?.name,
        url: `${baseUrl}/browse/${st.key}`,
      }))
    : undefined;

  const item: WorkItem = {
    id: `jira-${issue.key.toLowerCase()}`,
    canonical_key: canonical,
    cluster_key: canonical,
    source: 'jira',
    type: !isPrimaryAssignee && hasRecentMention ? 'mention' : 'issue',
    title: issue.fields.summary,
    url,
    status,
    priority_label: priority,
    role,
    due_date: issue.fields.duedate ?? null,
    updated_at: updated,
    last_actor:
      latestComment?.author?.displayName ??
      issue.fields.assignee?.displayName ??
      issue.fields.reporter?.displayName ??
      null,
    raw_metadata_json: JSON.stringify({
      issueKey: issue.key,
      sprint: primarySprint?.name,
      sprintState: primarySprint?.state,
      sprintActive: primarySprint ? isJiraSprintActive(primarySprint, now) : undefined,
      sprintStartDate: primarySprint?.startDate,
      sprintEndDate: primarySprint?.endDate,
      issueType: issue.fields.issuetype?.name,
      isSubtask: issue.fields.issuetype?.subtask === true,
      statusCategory: issue.fields.status?.statusCategory?.name,
      description: descriptionText || undefined,
      parent,
      subtasks,
      components: issue.fields.components?.map((c) => c.name).filter(Boolean) ?? [],
      fixVersions: issue.fields.fixVersions?.map((v) => v.name).filter(Boolean) ?? [],
      attachments: attachments.length > 0 ? attachments : undefined,
      resolution: issue.fields.resolution?.name ?? null,
      createdAt: issue.fields.created
        ? new Date(issue.fields.created).toISOString()
        : undefined,
      labels: issue.fields.labels ?? [],
      reporter: issue.fields.reporter?.displayName,
      assignee: issue.fields.assignee?.displayName,
      hasUnreadMention: hasRecentMention,
      mentionAt: hasRecentMention ? commentTimeIso ?? updated : undefined,
      excerpt: commentText || undefined,
    }),
    user_state: mapJiraStatusToUserState(
      status,
      issue.fields.status?.statusCategory?.name,
    ),
    snoozed_until: null,
  };

  const event: SourceEvent | null =
    latestComment && commentTimeIso
      ? {
          id: `ev-jira-${issue.key}-${latestComment.id}`,
          fingerprint: buildEventFingerprint(
            canonical,
            hasRecentMention ? 'mention' : 'comment',
            commentTimeIso,
          ),
          canonical_key: canonical,
          cluster_key: canonical,
          source: 'jira',
          event_type: hasRecentMention ? 'mention' : 'comment',
          actor: latestComment.author?.displayName ?? 'Jira User',
          summary: `${hasRecentMention ? 'Mentioned on' : 'Comment on'} ${issue.key}`,
          excerpt: commentText.slice(0, 220) || issue.fields.summary,
          url: `${url}?focusedCommentId=${latestComment.id}`,
          occurred_at: commentTimeIso,
          raw_json: JSON.stringify({ issueKey: issue.key, commentId: latestComment.id }),
        }
      : null;

  return { item, event };
}

function buildMockOnDemandJiraTicket(
  issueKey: string,
  config: ConnectorConfig,
  now: Date,
  existingRole?: Role | null,
): { item: WorkItem; events: SourceEvent[] } {
  const mock = buildMockJiraData(now, config.jiraBaseUrl);
  const canonical = jiraCanonicalKey(issueKey);
  const existing = mock.items.find((i) => i.canonical_key === canonical);
  if (existing) {
    return {
      item: { ...existing, updated_at: now.toISOString() },
      events: mock.events.filter((e) => e.canonical_key === canonical),
    };
  }

  const baseUrl = config.jiraBaseUrl.replace(/\/+$/, '');
  const nowIso = now.toISOString();
  const item: WorkItem = {
    id: `jira-${issueKey.toLowerCase()}`,
    canonical_key: canonical,
    cluster_key: canonical,
    source: 'jira',
    type: 'issue',
    title: `${issueKey}: On-demand synced Jira ticket`,
    url: `${baseUrl}/browse/${issueKey}`,
    status: 'In Progress',
    priority_label: 'Medium',
    role: existingRole ?? 'watcher',
    due_date: null,
    updated_at: nowIso,
    last_actor: 'On-Demand Sync',
    raw_metadata_json: JSON.stringify({
      issueKey,
      sprint: config.sprintName,
      sprintActive: true,
      issueType: 'Task',
      isSubtask: false,
      description: `Synced on demand by ticket ID (${issueKey}) in mock mode.`,
      labels: ['on-demand'],
      assignee: 'Unassigned',
    }),
    user_state: 'in_progress',
    snoozed_until: null,
  };
  return { item, events: [] };
}

export class JiraTicketSyncError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'JiraTicketSyncError';
    this.statusCode = statusCode;
  }
}

/**
 * Strictly read-only on-demand fetch of a single Jira issue for ingestion into the work graph.
 */
export async function fetchSingleJiraIssueForSync(
  issueKey: string,
  config: ConnectorConfig,
  options: { now?: Date; existingRole?: Role | null } = {},
): Promise<{ item: WorkItem; events: SourceEvent[] }> {
  const now = options.now ?? new Date();
  const normalizedKey = issueKey.trim().toUpperCase();

  if (config.mode === 'mock') {
    return buildMockOnDemandJiraTicket(normalizedKey, config, now, options.existingRole);
  }

  const authHeader = buildJiraAuthHeader(config.jiraProvider);
  if (!authHeader) {
    throw new JiraTicketSyncError(
      400,
      config.jiraProvider === 'datacenter'
        ? 'Missing JIRA_API_TOKEN (Personal Access Token for Jira Data Center)'
        : 'Missing JIRA_EMAIL or JIRA_API_TOKEN',
    );
  }

  const baseUrl = config.jiraBaseUrl.replace(/\/+$/, '');
  const sprintFieldId = await discoverSprintFieldId(
    baseUrl,
    config.jiraProvider,
    authHeader,
  );
  const fields = buildJiraSyncFields(sprintFieldId);
  const issueEndpoint =
    config.jiraProvider === 'datacenter'
      ? `${baseUrl}/rest/api/2/issue/${encodeURIComponent(normalizedKey)}`
      : `${baseUrl}/rest/api/3/issue/${encodeURIComponent(normalizedKey)}`;
  const params = new URLSearchParams({ fields: fields.join(',') });

  let response: Response;
  try {
    response = await fetch(`${issueEndpoint}?${params.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new JiraTicketSyncError(
      502,
      err instanceof Error ? `Jira request failed: ${err.message}` : 'Jira request failed',
    );
  }

  if (response.status === 404) {
    throw new JiraTicketSyncError(404, `Jira ticket ${normalizedKey} was not found`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new JiraTicketSyncError(
      403,
      `Jira denied access to ${normalizedKey} (HTTP ${response.status})`,
    );
  }
  if (!response.ok) {
    throw new JiraTicketSyncError(
      502,
      `Jira REST API returned HTTP ${response.status} for ${normalizedKey}`,
    );
  }

  const raw: unknown = await response.json();
  const issue = JiraIssueNodeSchema.parse(raw);
  issueDetailCache.delete(`${baseUrl}:${issue.key}`);

  const fieldsRecord = issue.fields as Record<string, unknown>;
  const rawSprint = sprintFieldId ? fieldsRecord[sprintFieldId] : fieldsRecord.sprint;
  const primarySprint = selectPrimaryJiraSprint(parseJiraSprintField(rawSprint), now);

  const { item, event } = mapJiraIssueToWorkItemAndEvent({
    issue,
    baseUrl,
    now,
    isPrimaryAssignee: options.existingRole === 'assignee',
    primarySprint: primarySprint ?? undefined,
    roleOverride: options.existingRole ?? undefined,
  });

  return {
    item,
    events: event ? [event] : [],
  };
}

/**
 * Strictly Read-Only Jira Connector supporting:
 * - Jira Data Center / Server (`GET /rest/api/2/search` on e.g. `https://jira.schwarz`)
 * - Jira Cloud (`GET /rest/api/3/search/jql`)
 */
export async function syncJira(ctx: ConnectorContext): Promise<ConnectorSyncOutput> {
  if (ctx.config.mode === 'mock') {
    const mock = buildMockJiraData(ctx.now, ctx.config.jiraBaseUrl);
    const items = [...mock.items];
    const events = [...mock.events];
    const existingKeys = new Set(items.map((i) => i.canonical_key));
    for (const pinnedKey of ctx.pinnedJiraKeys ?? []) {
      const canonical = jiraCanonicalKey(pinnedKey);
      if (existingKeys.has(canonical)) continue;
      const custom = buildMockOnDemandJiraTicket(pinnedKey, ctx.config, ctx.now);
      items.push(custom.item);
      events.push(...custom.events);
      existingKeys.add(canonical);
    }
    return {
      source: 'jira',
      status: 'ok',
      detail: `Mock fixture (${items.length} issues -> ${ctx.config.jiraBaseUrl})`,
      cursor: ctx.now.toISOString(),
      items,
      events,
      defaultDoneClusters: mock.defaultDoneClusters,
    };
  }

  const authHeader = buildJiraAuthHeader(ctx.config.jiraProvider);
  if (!authHeader) {
    return {
      source: 'jira',
      status: 'unconfigured',
      detail:
        ctx.config.jiraProvider === 'datacenter'
          ? 'Missing JIRA_API_TOKEN (Personal Access Token for Jira Data Center)'
          : 'Missing JIRA_EMAIL or JIRA_API_TOKEN',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }

  try {
    const baseUrl = ctx.config.jiraBaseUrl.replace(/\/+$/, '');
    const searchEndpoint =
      ctx.config.jiraProvider === 'datacenter'
        ? `${baseUrl}/rest/api/2/search`
        : `${baseUrl}/rest/api/3/search/jql`;

    const sprintFieldId = await discoverSprintFieldId(
      baseUrl,
      ctx.config.jiraProvider,
      authHeader,
    );

    const baseFields = buildJiraSyncFields(sprintFieldId);

    const primaryQuery = ctx.config.jiraJql;
    const mentionQuery =
      '(watcher = currentUser() OR comment ~ currentUser()) AND updated >= -24h ORDER BY updated DESC';

    const fetchJql = async (jql: string) => {
      const params = new URLSearchParams({
        jql,
        maxResults: '50',
        fields: baseFields.join(','),
      });
      const response = await fetch(`${searchEndpoint}?${params.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        throw new Error(`Jira REST API returned HTTP ${response.status}`);
      }
      const raw: unknown = await response.json();
      return JiraIssueResponseSchema.parse(raw).issues;
    };

    const primaryIssues = await fetchJql(primaryQuery);
    let mentionIssues: typeof primaryIssues = [];
    try {
      mentionIssues = await fetchJql(mentionQuery);
    } catch {
      // Secondary watcher/mention JQL is best-effort; primary assigned JQL still succeeds
    }

    const issueMap = new Map<
      string,
      { issue: JiraIssueNode; isPrimaryAssignee: boolean }
    >();
    for (const issue of primaryIssues) {
      issueMap.set(issue.key, { issue, isPrimaryAssignee: true });
    }
    for (const issue of mentionIssues) {
      if (!issueMap.has(issue.key)) {
        issueMap.set(issue.key, { issue, isPrimaryAssignee: false });
      }
    }

    const missingPinnedKeys = (ctx.pinnedJiraKeys ?? []).filter(
      (key) => !issueMap.has(key),
    );
    if (missingPinnedKeys.length > 0) {
      try {
        const pinnedIssues = await fetchJql(`key in (${missingPinnedKeys.join(', ')})`);
        for (const issue of pinnedIssues) {
          if (!issueMap.has(issue.key)) {
            issueMap.set(issue.key, { issue, isPrimaryAssignee: false });
          }
        }
      } catch {
        // Fallback to individual GET /issue/<key> in case one pinned ticket was deleted/restricted
        for (const key of missingPinnedKeys) {
          const singleUrl =
            ctx.config.jiraProvider === 'datacenter'
              ? `${baseUrl}/rest/api/2/issue/${encodeURIComponent(key)}`
              : `${baseUrl}/rest/api/3/issue/${encodeURIComponent(key)}`;
          const singleParams = new URLSearchParams({ fields: baseFields.join(',') });
          try {
            const res = await fetch(`${singleUrl}?${singleParams.toString()}`, {
              method: 'GET',
              headers: {
                Authorization: authHeader,
                Accept: 'application/json',
              },
              signal: AbortSignal.timeout(10_000),
            });
            if (res.ok) {
              const parsedIssue = JiraIssueNodeSchema.parse(await res.json());
              if (!issueMap.has(parsedIssue.key)) {
                issueMap.set(parsedIssue.key, { issue: parsedIssue, isPrimaryAssignee: false });
              }
            }
          } catch {
            // Skip unavailable pinned ticket
          }
        }
      }
    }

    const sprintByIssueKey = new Map<string, ParsedJiraSprint>();
    for (const { issue } of issueMap.values()) {
      const fieldsRecord = issue.fields as Record<string, unknown>;
      const rawSprint = sprintFieldId
        ? fieldsRecord[sprintFieldId]
        : fieldsRecord.sprint;
      const selected = selectPrimaryJiraSprint(parseJiraSprintField(rawSprint), ctx.now);
      if (selected) {
        sprintByIssueKey.set(issue.key, selected);
      }
    }

    const items: WorkItem[] = [];
    const events: SourceEvent[] = [];

    for (const { issue, isPrimaryAssignee } of issueMap.values()) {
      const primarySprint =
        sprintByIssueKey.get(issue.key) ??
        (issue.fields.parent?.key ? sprintByIssueKey.get(issue.fields.parent.key) : undefined);

      const { item, event } = mapJiraIssueToWorkItemAndEvent({
        issue,
        baseUrl,
        now: ctx.now,
        isPrimaryAssignee,
        primarySprint,
      });

      items.push(item);
      if (event) {
        events.push(event);
      }
    }

    return {
      source: 'jira',
      status: 'ok',
      detail: `Synced ${items.length} issues from ${baseUrl} (${ctx.config.jiraProvider})`,
      cursor: ctx.now.toISOString(),
      items,
      events,
    };
  } catch (err) {
    return {
      source: 'jira',
      status: 'degraded',
      detail: err instanceof Error ? err.message : 'Jira sync error',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }
}

export interface JiraIssueDetail {
  key: string;
  url: string;
  summary: string;
  description: string;
  issueType: string | null;
  isSubtask: boolean;
  status: string;
  priority: string | null;
  sprint: string | null;
  reporter: string | null;
  assignee: string | null;
  dueDate: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  components: string[];
  fixVersions: string[];
  attachments: JiraAttachment[];
  labels: string[];
  parent?: { key: string; summary?: string; status?: string; url: string };
  subtasks: Array<{
    key: string;
    summary?: string;
    status?: string;
    issueType?: string;
    url: string;
  }>;
  issueLinks: Array<{
    relation: string;
    key: string;
    summary?: string;
    status?: string;
    url: string;
  }>;
  comments: Array<{
    id: string;
    author: string;
    createdAt: string;
    body: string;
  }>;
}

const JiraSingleIssueResponseSchema = z.object({
  key: z.string(),
  fields: z
    .object({
      summary: z.string(),
      description: z.unknown().optional(),
      status: z.object({ name: z.string() }).optional(),
      priority: z.object({ name: z.string() }).nullable().optional(),
      issuetype: z
        .object({
          name: z.string(),
          subtask: z.boolean().optional(),
        })
        .optional(),
      parent: JiraLinkedIssueNodeSchema.nullable().optional(),
      subtasks: z.array(JiraLinkedIssueNodeSchema).optional(),
      issuelinks: z
        .array(
          z.object({
            type: z
              .object({
                name: z.string().optional(),
                inward: z.string().optional(),
                outward: z.string().optional(),
              })
              .optional(),
            inwardIssue: JiraLinkedIssueNodeSchema.optional(),
            outwardIssue: JiraLinkedIssueNodeSchema.optional(),
          }),
        )
        .optional(),
      components: z.array(z.object({ name: z.string() })).optional(),
      fixVersions: z.array(z.object({ name: z.string() })).optional(),
      attachment: z.array(JiraAttachmentNodeSchema).optional(),
      labels: z.array(z.string()).optional(),
      reporter: z.object({ displayName: z.string() }).nullable().optional(),
      assignee: z.object({ displayName: z.string() }).nullable().optional(),
      duedate: z.string().nullable().optional(),
      created: z.string().nullable().optional(),
      updated: z.string(),
      comment: z
        .object({
          comments: z
            .array(
              z.object({
                id: z.string(),
                body: z.unknown().optional(),
                author: z.object({ displayName: z.string() }).optional(),
                created: z.string().optional(),
                updated: z.string(),
              }),
            )
            .optional(),
        })
        .optional(),
    })
    .passthrough(),
});

/**
 * Strictly read-only on-demand fetch of a single Jira issue's full description,
 * all comments, subtasks, parent, and issue links.
 */
export async function fetchJiraIssueDetail(
  issueKey: string,
  config: ConnectorConfig,
): Promise<JiraIssueDetail | null> {
  if (config.mode !== 'live') return null;
  const authHeader = buildJiraAuthHeader(config.jiraProvider);
  if (!authHeader) return null;

  try {
    const baseUrl = config.jiraBaseUrl.replace(/\/+$/, '');
    const cacheKey = `${baseUrl}:${issueKey}`;
    const cached = issueDetailCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.detail;
    }

    const sprintFieldId = await discoverSprintFieldId(
      baseUrl,
      config.jiraProvider,
      authHeader,
    );

    const fields = [
      'summary',
      'description',
      'status',
      'priority',
      'issuetype',
      'parent',
      'subtasks',
      'components',
      'fixVersions',
      'attachment',
      'labels',
      'reporter',
      'assignee',
      'duedate',
      'created',
      'updated',
      'comment',
      'issuelinks',
    ];
    if (sprintFieldId && !fields.includes(sprintFieldId)) {
      fields.push(sprintFieldId);
    }

    const issueEndpoint =
      config.jiraProvider === 'datacenter'
        ? `${baseUrl}/rest/api/2/issue/${encodeURIComponent(issueKey)}`
        : `${baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}`;

    const params = new URLSearchParams({ fields: fields.join(',') });
    const response = await fetch(`${issueEndpoint}?${params.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;

    const raw: unknown = await response.json();
    const issue = JiraSingleIssueResponseSchema.parse(raw);
    const f = issue.fields;
    const fieldsRecord = f as Record<string, unknown>;
    const rawSprint = sprintFieldId ? fieldsRecord[sprintFieldId] : fieldsRecord.sprint;
    const primarySprint = selectPrimaryJiraSprint(parseJiraSprintField(rawSprint), new Date());

    const issueLinks: JiraIssueDetail['issueLinks'] = [];
    for (const link of f.issuelinks ?? []) {
      if (link.outwardIssue) {
        issueLinks.push({
          relation: link.type?.outward || link.type?.name || 'relates to',
          key: link.outwardIssue.key,
          summary: link.outwardIssue.fields?.summary,
          status: link.outwardIssue.fields?.status?.name,
          url: `${baseUrl}/browse/${link.outwardIssue.key}`,
        });
      }
      if (link.inwardIssue) {
        issueLinks.push({
          relation: link.type?.inward || link.type?.name || 'is related to',
          key: link.inwardIssue.key,
          summary: link.inwardIssue.fields?.summary,
          status: link.inwardIssue.fields?.status?.name,
          url: `${baseUrl}/browse/${link.inwardIssue.key}`,
        });
      }
    }

    const allComments = (f.comment?.comments ?? []).slice(-40).map((c) => ({
      id: c.id,
      author: c.author?.displayName ?? 'Jira User',
      createdAt: new Date(c.created ?? c.updated).toISOString(),
      body: extractPlainJiraText(c.body, 4000),
    }));

    const detail: JiraIssueDetail = {
      key: issue.key,
      url: `${baseUrl}/browse/${issue.key}`,
      summary: f.summary,
      description: extractPlainJiraText(f.description, 20_000),
      issueType: f.issuetype?.name ?? null,
      isSubtask: f.issuetype?.subtask === true,
      status: f.status?.name ?? 'Open',
      priority: f.priority?.name ?? null,
      sprint: primarySprint?.name ?? null,
      reporter: f.reporter?.displayName ?? null,
      assignee: f.assignee?.displayName ?? null,
      dueDate: f.duedate ?? null,
      createdAt: f.created ? new Date(f.created).toISOString() : null,
      updatedAt: new Date(f.updated).toISOString(),
      components: f.components?.map((c) => c.name).filter(Boolean) ?? [],
      fixVersions: f.fixVersions?.map((v) => v.name).filter(Boolean) ?? [],
      attachments: mapJiraAttachments(f.attachment),
      labels: f.labels ?? [],
      parent: f.parent
        ? {
            key: f.parent.key,
            summary: f.parent.fields?.summary,
            status: f.parent.fields?.status?.name,
            url: `${baseUrl}/browse/${f.parent.key}`,
          }
        : undefined,
      subtasks: (f.subtasks ?? []).map((st) => ({
        key: st.key,
        summary: st.fields?.summary,
        status: st.fields?.status?.name,
        issueType: st.fields?.issuetype?.name,
        url: `${baseUrl}/browse/${st.key}`,
      })),
      issueLinks,
      comments: allComments.filter((c) => c.body.length > 0),
    };
    issueDetailCache.set(cacheKey, {
      expiresAt: Date.now() + ISSUE_DETAIL_TTL_MS,
      detail,
    });
    return detail;
  } catch {
    return null;
  }
}

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const SAFE_INLINE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
  'video/webm',
  'video/mp4',
]);

export interface JiraAttachmentContentResult {
  bytes: Uint8Array;
  contentType: string;
  isSafeInline: boolean;
}

const JiraAttachmentMetaResponseSchema = z.object({
  content: z.string().url().optional(),
  mimeType: z.string().nullable().optional(),
});

function cacheAttachmentResult(key: string, result: JiraAttachmentContentResult): void {
  const size = result.bytes.byteLength;
  if (size > ATTACHMENT_CACHE_MAX_BYTES) return;

  const prev = attachmentContentCache.get(key);
  if (prev) {
    attachmentCacheBytes -= prev.result.bytes.byteLength;
    attachmentContentCache.delete(key);
  }

  while (attachmentCacheBytes + size > ATTACHMENT_CACHE_MAX_BYTES && attachmentContentCache.size > 0) {
    const oldestKey = attachmentContentCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = attachmentContentCache.get(oldestKey);
    if (oldest) attachmentCacheBytes -= oldest.result.bytes.byteLength;
    attachmentContentCache.delete(oldestKey);
  }

  attachmentContentCache.set(key, {
    expiresAt: Date.now() + ATTACHMENT_CACHE_TTL_MS,
    result,
  });
  attachmentCacheBytes += size;
}

async function fetchAttachmentResponse(
  url: string,
  authHeader: string,
  fallbackMimeType?: string | null,
): Promise<JiraAttachmentContentResult | null> {
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: authHeader,
      Accept: '*/*',
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;

  const declaredLen = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLen) && declaredLen > MAX_ATTACHMENT_BYTES) {
    return null;
  }

  const buf = await response.arrayBuffer();
  if (buf.byteLength > MAX_ATTACHMENT_BYTES) {
    return null;
  }

  const rawMime = (
    response.headers.get('content-type') ||
    fallbackMimeType ||
    'application/octet-stream'
  )
    .split(';')[0]
    ?.trim()
    .toLowerCase();
  const contentType = rawMime || 'application/octet-stream';

  return {
    bytes: new Uint8Array(buf),
    contentType,
    isSafeInline: SAFE_INLINE_MIME_TYPES.has(contentType),
  };
}

/**
 * Strictly read-only authenticated proxy fetch for a single Jira attachment.
 * Validates numeric ID and filename segment to prevent SSRF or path traversal,
 * caches results in memory, deduplicates concurrent fetches, and falls back to
 * `/rest/api/2/attachment/:id` if direct filename path returns non-OK.
 */
export async function fetchJiraAttachmentContent(
  attachmentId: string,
  filename: string,
  config: ConnectorConfig,
): Promise<JiraAttachmentContentResult | null> {
  if (!/^\d+$/.test(attachmentId)) return null;
  if (
    !filename ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('..') ||
    filename.includes('\0')
  ) {
    return null;
  }

  const authHeader = buildJiraAuthHeader(config.jiraProvider);
  if (!authHeader) return null;

  const baseUrl = config.jiraBaseUrl.replace(/\/+$/, '');
  const cacheKey = `${config.jiraProvider}:${baseUrl}:${attachmentId}:${filename}`;
  const cached = attachmentContentCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }
  if (cached) {
    attachmentCacheBytes -= cached.result.bytes.byteLength;
    attachmentContentCache.delete(cacheKey);
  }

  const pending = inFlightAttachments.get(cacheKey);
  if (pending) {
    return pending;
  }

  const task = (async (): Promise<JiraAttachmentContentResult | null> => {
    try {
      const primaryUrl =
        config.jiraProvider === 'datacenter'
          ? `${baseUrl}/secure/attachment/${attachmentId}/${encodeURIComponent(filename)}`
          : `${baseUrl}/rest/api/3/attachment/content/${attachmentId}`;

      let result = await fetchAttachmentResponse(primaryUrl, authHeader);

      if (!result && config.jiraProvider === 'datacenter') {
        const metaRes = await fetch(`${baseUrl}/rest/api/2/attachment/${attachmentId}`, {
          method: 'GET',
          headers: {
            Authorization: authHeader,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(10_000),
        });
        if (metaRes.ok) {
          const metaParsed = JiraAttachmentMetaResponseSchema.safeParse(await metaRes.json());
          const contentUrl = metaParsed.success ? metaParsed.data.content : undefined;
          if (contentUrl) {
            const sameOrigin = new URL(contentUrl).origin === new URL(baseUrl).origin;
            if (sameOrigin) {
              result = await fetchAttachmentResponse(
                contentUrl,
                authHeader,
                metaParsed.success ? metaParsed.data.mimeType : undefined,
              );
            }
          }
        }
      }

      if (result) {
        cacheAttachmentResult(cacheKey, result);
      }
      return result;
    } catch {
      return null;
    } finally {
      inFlightAttachments.delete(cacheKey);
    }
  })();

  inFlightAttachments.set(cacheKey, task);
  return task;
}
