import { z } from 'zod';
import {
  bitbucketCanonicalKey,
  buildEventFingerprint,
  resolveClusterKey,
} from '../../shared/canonical.js';
import type {
  ApprovalStatus,
  BuildStatus,
  ConnectorConfig,
  PrCommentReply,
  PrCommentThread,
  SourceEvent,
  WorkItem,
} from '../../shared/types.js';
import { buildMockBitbucketData } from './mock-fixtures.js';
import type { ConnectorContext, ConnectorSyncOutput } from './types.js';

const BitbucketCloudPrListSchema = z.object({
  values: z.array(
    z.object({
      id: z.number(),
      title: z.string(),
      state: z.string(),
      updated_on: z.string(),
      author: z
        .object({ display_name: z.string().optional(), nickname: z.string().optional() })
        .optional(),
      source: z.object({ branch: z.object({ name: z.string() }) }).optional(),
      destination: z.object({ branch: z.object({ name: z.string() }) }).optional(),
      links: z.object({ html: z.object({ href: z.string().url() }) }).optional(),
      participants: z
        .array(
          z.object({
            role: z.string().optional(),
            approved: z.boolean().optional(),
            state: z.string().nullable().optional(),
            user: z
              .object({ display_name: z.string().optional(), nickname: z.string().optional() })
              .optional(),
          }),
        )
        .optional(),
      comment_count: z.number().optional(),
    }),
  ),
});

const BitbucketDcPrSchema = z.object({
  id: z.number(),
  title: z.string(),
  state: z.string(),
  updatedDate: z.number(),
  author: z
    .object({
      user: z
        .object({
          name: z.string().optional(),
          displayName: z.string().optional(),
          slug: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  reviewers: z
    .array(
      z.object({
        approved: z.boolean().optional(),
        status: z.enum(['APPROVED', 'NEEDS_WORK', 'UNAPPROVED']).optional(),
        user: z
          .object({
            name: z.string().optional(),
            displayName: z.string().optional(),
            slug: z.string().optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  fromRef: z.object({
    displayId: z.string(),
    latestCommit: z.string().optional(),
    repository: z.object({
      slug: z.string(),
      project: z.object({ key: z.string() }),
    }),
  }),
  toRef: z.object({
    displayId: z.string(),
  }),
  properties: z
    .object({
      openTaskCount: z.number().optional(),
      commentCount: z.number().optional(),
    })
    .optional(),
  links: z
    .object({
      self: z.array(z.object({ href: z.string().url() })).optional(),
    })
    .optional(),
});

const BitbucketDcPrListSchema = z.object({
  values: z.array(BitbucketDcPrSchema),
});

const BitbucketDcBuildStatusSchema = z.object({
  values: z.array(
    z.object({
      state: z.enum(['SUCCESSFUL', 'FAILED', 'INPROGRESS']),
      name: z.string().optional(),
      key: z.string().optional(),
      url: z.string().optional(),
    }),
  ),
});

export function hasBitbucketCredentials(
  provider: 'datacenter' | 'cloud' = 'datacenter',
): boolean {
  const token = process.env.BITBUCKET_TOKEN;
  if (!token) return false;
  if (provider === 'datacenter' && process.env.BITBUCKET_AUTH_TYPE === 'basic') {
    return Boolean(process.env.BITBUCKET_USERNAME);
  }
  return true;
}

function buildBitbucketAuthHeader(provider: 'datacenter' | 'cloud'): string | null {
  const token = process.env.BITBUCKET_TOKEN;
  if (!token) return null;
  const username = process.env.BITBUCKET_USERNAME;

  if (
    (provider === 'cloud' && username) ||
    (provider === 'datacenter' && process.env.BITBUCKET_AUTH_TYPE === 'basic' && username)
  ) {
    return `Basic ${Buffer.from(`${username}:${token}`).toString('base64')}`;
  }
  return `Bearer ${token}`;
}

function deriveCloudApprovalStatus(
  participants: Array<{ approved?: boolean; state?: string | null }> | undefined,
): ApprovalStatus {
  if (!participants || participants.length === 0) return 'UNAPPROVED';
  if (participants.some((p) => p.state === 'changes_requested')) return 'NEEDS_WORK';
  if (participants.some((p) => p.approved === true)) return 'APPROVED';
  return 'UNAPPROVED';
}

function deriveDcApprovalStatus(
  reviewers: Array<{ approved?: boolean; status?: ApprovalStatus }> | undefined,
): ApprovalStatus {
  if (!reviewers || reviewers.length === 0) return 'UNAPPROVED';
  if (reviewers.some((r) => r.status === 'NEEDS_WORK')) return 'NEEDS_WORK';
  if (reviewers.some((r) => r.status === 'APPROVED' || r.approved === true)) return 'APPROVED';
  return 'UNAPPROVED';
}

function aggregateDcBuildStatus(
  statuses: Array<{ state: 'SUCCESSFUL' | 'FAILED' | 'INPROGRESS' }>,
): BuildStatus {
  if (statuses.some((s) => s.state === 'FAILED')) return 'FAILED';
  if (statuses.some((s) => s.state === 'INPROGRESS')) return 'INPROGRESS';
  if (statuses.some((s) => s.state === 'SUCCESSFUL')) return 'SUCCESSFUL';
  return 'UNKNOWN';
}

async function fetchDcCommitBuildStatus(
  baseUrl: string,
  commitId: string,
  authHeader: string,
): Promise<BuildStatus> {
  try {
    const res = await fetch(
      `${baseUrl}/rest/build-status/1.0/commits/${encodeURIComponent(commitId)}`,
      {
        method: 'GET',
        headers: { Authorization: authHeader, Accept: 'application/json' },
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!res.ok) return 'UNKNOWN';
    const raw: unknown = await res.json();
    const parsed = BitbucketDcBuildStatusSchema.safeParse(raw);
    if (!parsed.success) return 'UNKNOWN';
    return aggregateDcBuildStatus(parsed.data.values);
  } catch {
    return 'UNKNOWN';
  }
}

async function syncBitbucketDataCenter(
  ctx: ConnectorContext,
  authHeader: string,
): Promise<ConnectorSyncOutput> {
  const baseUrl = ctx.config.bitbucketBaseUrl.replace(/\/+$/, '');

  const fetchDashboardPrs = async (role: 'AUTHOR' | 'REVIEWER') => {
    const url = `${baseUrl}/rest/api/1.0/dashboard/pull-requests?state=OPEN&role=${role}&limit=50`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: authHeader, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Bitbucket DC API (${role}) returned HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    return BitbucketDcPrListSchema.parse(raw).values;
  };

  const [authoredPrs, reviewerPrs] = await Promise.all([
    fetchDashboardPrs('AUTHOR'),
    fetchDashboardPrs('REVIEWER'),
  ]);

  const repoFilterSet = new Set(
    ctx.config.bitbucketRepos.map((r) => r.trim().toLowerCase()).filter(Boolean),
  );

  const combined = new Map<
    string,
    { pr: z.infer<typeof BitbucketDcPrSchema>; role: 'author' | 'reviewer' }
  >();

  for (const pr of authoredPrs) {
    const key = bitbucketCanonicalKey(pr.fromRef.repository.slug, pr.id);
    combined.set(key, { pr, role: 'author' });
  }
  for (const pr of reviewerPrs) {
    const key = bitbucketCanonicalKey(pr.fromRef.repository.slug, pr.id);
    if (!combined.has(key)) {
      combined.set(key, { pr, role: 'reviewer' });
    }
  }

  const items: WorkItem[] = [];
  const events: SourceEvent[] = [];

  for (const [canonical, { pr, role }] of combined.entries()) {
    const repoSlug = pr.fromRef.repository.slug.toLowerCase();
    const projectKey = pr.fromRef.repository.project.key;
    if (
      repoFilterSet.size > 0 &&
      !repoFilterSet.has(repoSlug) &&
      !repoFilterSet.has(`${projectKey.toLowerCase()}/${repoSlug}`)
    ) {
      continue;
    }

    const buildStatus = pr.fromRef.latestCommit
      ? await fetchDcCommitBuildStatus(baseUrl, pr.fromRef.latestCommit, authHeader)
      : 'UNKNOWN';

    const approvalStatus = deriveDcApprovalStatus(pr.reviewers);
    const updatedAt = new Date(pr.updatedDate).toISOString();
    const prUrl =
      pr.links?.self?.[0]?.href ??
      `${baseUrl}/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(repoSlug)}/pull-requests/${pr.id}`;
    const clusterKey = resolveClusterKey(canonical, pr.title, pr.fromRef.displayId);
    const authorName = pr.author?.user?.displayName ?? pr.author?.user?.name ?? 'Teammate';
    const unresolvedComments =
      (pr.properties?.openTaskCount ?? 0) + (pr.properties?.commentCount ?? 0);

    const itemType =
      role === 'author' && buildStatus === 'FAILED'
        ? 'ci_failure'
        : role === 'author'
          ? 'pr'
          : 'review_request';

    items.push({
      id: `bb-${repoSlug}-${pr.id}`,
      canonical_key: canonical,
      cluster_key: clusterKey,
      source: 'bitbucket',
      type: itemType,
      title: pr.title,
      url: prUrl,
      status: pr.state,
      priority_label:
        buildStatus === 'FAILED'
          ? 'Critical'
          : approvalStatus === 'NEEDS_WORK'
            ? 'High'
            : 'Medium',
      role,
      due_date: null,
      updated_at: updatedAt,
      last_actor: authorName,
      raw_metadata_json: JSON.stringify({
        projectKey,
        repoSlug,
        prId: pr.id,
        sourceBranch: pr.fromRef.displayId,
        targetBranch: pr.toRef.displayId,
        buildStatus,
        approvalStatus,
        unresolvedComments,
        reviewers: (pr.reviewers ?? []).map((r) => ({
          name: r.user?.displayName ?? r.user?.name ?? 'Reviewer',
          status: r.status ?? (r.approved ? 'APPROVED' : 'UNAPPROVED'),
        })),
      }),
      user_state: 'active',
      snoozed_until: null,
    });

    const eventType =
      buildStatus === 'FAILED'
        ? 'ci_failure'
        : approvalStatus === 'NEEDS_WORK'
          ? 'needs_work'
          : role === 'reviewer'
            ? 'review_request'
            : 'pr_updated';

    events.push({
      id: `ev-bb-${repoSlug}-${pr.id}-${eventType}`,
      fingerprint: buildEventFingerprint(canonical, eventType, updatedAt),
      canonical_key: canonical,
      cluster_key: clusterKey,
      source: 'bitbucket',
      event_type: eventType,
      actor: authorName,
      summary: `PR #${pr.id} (${projectKey}/${repoSlug}) · ${eventType.replace('_', ' ')}`,
      excerpt: pr.title,
      url: prUrl,
      occurred_at: updatedAt,
      raw_json: JSON.stringify({ projectKey, repoSlug, prId: pr.id, buildStatus, approvalStatus }),
    });
  }

  return {
    source: 'bitbucket',
    status: 'ok',
    detail: `Synced ${items.length} open PRs from ${baseUrl} (Data Center)`,
    cursor: ctx.now.toISOString(),
    items,
    events,
  };
}

/**
 * Strictly Read-Only Bitbucket Connector supporting Data Center (`https://bitbucket.mgm-tp.com`) & Cloud.
 */
export async function syncBitbucket(ctx: ConnectorContext): Promise<ConnectorSyncOutput> {
  if (ctx.config.mode === 'mock') {
    const mock = buildMockBitbucketData(ctx.now, {
      provider: ctx.config.bitbucketProvider,
      baseUrl: ctx.config.bitbucketBaseUrl,
      workspaceOrProject: ctx.config.bitbucketWorkspace || 'WFM',
    });
    return {
      source: 'bitbucket',
      status: 'ok',
      detail: `Mock fixture (${mock.items.length} PRs -> ${ctx.config.bitbucketBaseUrl})`,
      cursor: ctx.now.toISOString(),
      items: mock.items,
      events: mock.events,
    };
  }

  const authHeader = buildBitbucketAuthHeader(ctx.config.bitbucketProvider);
  if (!authHeader) {
    return {
      source: 'bitbucket',
      status: 'unconfigured',
      detail: 'Missing BITBUCKET_TOKEN (read-only HTTP access token / PAT)',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }

  try {
    if (ctx.config.bitbucketProvider === 'datacenter') {
      return await syncBitbucketDataCenter(ctx, authHeader);
    }

    const baseUrl = ctx.config.bitbucketBaseUrl.replace(/\/+$/, '');
    const workspace = ctx.config.bitbucketWorkspace;
    const repos = ctx.config.bitbucketRepos;
    const username = process.env.BITBUCKET_USERNAME;

    if (!workspace || repos.length === 0) {
      return {
        source: 'bitbucket',
        status: 'unconfigured',
        detail: 'Set BITBUCKET_WORKSPACE and BITBUCKET_REPOS to sync Cloud PRs',
        cursor: ctx.lastCursor,
        items: [],
        events: [],
      };
    }

    const items: WorkItem[] = [];
    const events: SourceEvent[] = [];

    for (const repoSlug of repos) {
      const url = `${baseUrl}/2.0/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repoSlug)}/pullrequests?state=OPEN`;
      const response = await fetch(url, {
        method: 'GET',
        headers: { Authorization: authHeader, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });

      if (!response.ok) {
        return {
          source: 'bitbucket',
          status: 'degraded',
          detail: `Bitbucket API (${repoSlug}) returned HTTP ${response.status}`,
          cursor: ctx.lastCursor,
          items,
          events,
        };
      }

      const raw: unknown = await response.json();
      const parsed = BitbucketCloudPrListSchema.parse(raw);

      for (const pr of parsed.values) {
        const canonical = bitbucketCanonicalKey(repoSlug, pr.id);
        const branch = pr.source?.branch.name ?? '';
        const clusterKey = resolveClusterKey(canonical, pr.title, branch);
        const approvalStatus = deriveCloudApprovalStatus(pr.participants);
        const buildStatus: BuildStatus = 'UNKNOWN';
        const prUrl =
          pr.links?.html.href ??
          `https://bitbucket.org/${workspace}/${repoSlug}/pull-requests/${pr.id}`;
        const updatedAt = new Date(pr.updated_on).toISOString();
        const authorName = pr.author?.display_name ?? pr.author?.nickname ?? 'Teammate';
        const isAuthor = Boolean(username && pr.author?.nickname === username);

        items.push({
          id: `bb-${repoSlug}-${pr.id}`,
          canonical_key: canonical,
          cluster_key: clusterKey,
          source: 'bitbucket',
          type: isAuthor ? 'pr' : 'review_request',
          title: pr.title,
          url: prUrl,
          status: pr.state,
          priority_label: approvalStatus === 'NEEDS_WORK' ? 'High' : 'Medium',
          role: isAuthor ? 'author' : 'reviewer',
          due_date: null,
          updated_at: updatedAt,
          last_actor: authorName,
          raw_metadata_json: JSON.stringify({
            repoSlug,
            prId: pr.id,
            sourceBranch: branch,
            targetBranch: pr.destination?.branch.name ?? 'main',
            buildStatus,
            approvalStatus,
            unresolvedComments: pr.comment_count ?? 0,
            reviewers: (pr.participants ?? [])
              .filter((p) => p.role === 'REVIEWER')
              .map((p) => ({
                name: p.user?.display_name ?? p.user?.nickname ?? 'Reviewer',
                status: p.state === 'changes_requested'
                  ? 'NEEDS_WORK'
                  : p.approved
                    ? 'APPROVED'
                    : 'UNAPPROVED',
              })),
          }),
          user_state: 'active',
          snoozed_until: null,
        });

        events.push({
          id: `ev-bb-${repoSlug}-${pr.id}`,
          fingerprint: buildEventFingerprint(canonical, 'pr_updated', updatedAt),
          canonical_key: canonical,
          cluster_key: clusterKey,
          source: 'bitbucket',
          event_type: 'pr_updated',
          actor: authorName,
          summary: `PR #${pr.id} (${repoSlug}) updated`,
          excerpt: pr.title,
          url: prUrl,
          occurred_at: updatedAt,
          raw_json: JSON.stringify({ repoSlug, prId: pr.id }),
        });
      }
    }

    return {
      source: 'bitbucket',
      status: 'ok',
      detail: `Synced ${items.length} open PRs across ${repos.length} repo(s)`,
      cursor: ctx.now.toISOString(),
      items,
      events,
    };
  } catch (err) {
    return {
      source: 'bitbucket',
      status: 'degraded',
      detail: err instanceof Error ? err.message : 'Bitbucket sync error',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }
}

interface BitbucketDcCommentNode {
  id: number | string;
  text?: string;
  createdDate?: number;
  state?: string;
  severity?: string;
  threadResolved?: boolean;
  author?: {
    displayName?: string;
    name?: string;
  };
  comments?: BitbucketDcCommentNode[];
}

const BitbucketDcCommentSchema: z.ZodType<BitbucketDcCommentNode> = z.lazy(() =>
  z.object({
    id: z.union([z.number(), z.string()]),
    text: z.string().optional(),
    createdDate: z.number().optional(),
    state: z.string().optional(),
    severity: z.string().optional(),
    threadResolved: z.boolean().optional(),
    author: z
      .object({
        displayName: z.string().optional(),
        name: z.string().optional(),
      })
      .optional(),
    comments: z.array(BitbucketDcCommentSchema).optional(),
  }),
);

const BitbucketDcActivitiesSchema = z.object({
  isLastPage: z.boolean().optional(),
  nextPageStart: z.number().optional(),
  values: z.array(
    z.object({
      action: z.string().optional(),
      comment: BitbucketDcCommentSchema.optional(),
      commentAnchor: z
        .object({
          path: z.string().optional(),
          line: z.number().nullable().optional(),
          lineType: z.string().optional(),
          fileType: z.string().optional(),
          orphaned: z.boolean().optional(),
        })
        .nullable()
        .optional(),
      diff: z
        .object({
          hunks: z
            .array(
              z.object({
                segments: z
                  .array(
                    z.object({
                      type: z.enum(['ADDED', 'REMOVED', 'CONTEXT']).optional(),
                      lines: z
                        .array(
                          z.object({
                            source: z.number().optional(),
                            destination: z.number().optional(),
                            line: z.string().optional(),
                          }),
                        )
                        .optional(),
                    }),
                  )
                  .optional(),
              }),
            )
            .optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
});

const BitbucketCloudCommentsSchema = z.object({
  values: z.array(
    z.object({
      id: z.union([z.number(), z.string()]),
      created_on: z.string().optional(),
      content: z.object({ raw: z.string().optional() }).optional(),
      user: z
        .object({ display_name: z.string().optional(), nickname: z.string().optional() })
        .optional(),
      inline: z
        .object({
          path: z.string().optional(),
          to: z.number().nullable().optional(),
          from: z.number().nullable().optional(),
        })
        .nullable()
        .optional(),
      parent: z.object({ id: z.union([z.number(), z.string()]).optional() }).nullable().optional(),
      resolution: z.unknown().nullable().optional(),
    }),
  ),
});

const PR_COMMENTS_CACHE_TTL_MS = 60_000;
const prCommentsCache = new Map<string, { expiresAt: number; threads: PrCommentThread[] }>();

export function clearBitbucketCommentsCacheForTests(): void {
  prCommentsCache.clear();
}

function flattenDcReplies(
  children: BitbucketDcCommentNode[] | undefined,
  out: PrCommentReply[] = [],
): PrCommentReply[] {
  if (!children || children.length === 0) return out;
  for (const child of children) {
    const text = (child.text ?? '').trim();
    if (text) {
      out.push({
        id: String(child.id),
        author: child.author?.displayName ?? child.author?.name ?? 'Reviewer',
        text,
        created_at: child.createdDate
          ? new Date(child.createdDate).toISOString()
          : new Date().toISOString(),
      });
    }
    if (child.comments && child.comments.length > 0) {
      flattenDcReplies(child.comments, out);
    }
  }
  return out;
}

function extractDcDiffSnippet(
  diff: z.infer<typeof BitbucketDcActivitiesSchema>['values'][number]['diff'],
  anchorLine: number | null,
  fileType?: string,
): string | null {
  const hunks = diff?.hunks;
  if (!hunks || hunks.length === 0) return null;

  const flatLines: Array<{ prefix: string; num: number | undefined; text: string }> = [];
  for (const hunk of hunks) {
    for (const seg of hunk.segments ?? []) {
      const prefix = seg.type === 'ADDED' ? '+' : seg.type === 'REMOVED' ? '-' : ' ';
      for (const l of seg.lines ?? []) {
        const num = fileType === 'FROM' ? l.source : (l.destination ?? l.source);
        flatLines.push({ prefix, num, text: l.line ?? '' });
      }
    }
  }
  if (flatLines.length === 0) return null;

  let start = 0;
  let end = Math.min(flatLines.length, 10);
  if (anchorLine !== null) {
    const targetIdx = flatLines.findIndex((l) => l.num === anchorLine);
    if (targetIdx >= 0) {
      start = Math.max(0, targetIdx - 4);
      end = Math.min(flatLines.length, targetIdx + 5);
    }
  }

  return flatLines
    .slice(start, end)
    .map((l) => `${l.prefix}${l.num !== undefined ? `${l.num} ` : ''}${l.text}`)
    .join('\n');
}

/**
 * Strictly read-only fetcher for Bitbucket PR review comments (Data Center, Cloud, and Mock).
 */
export async function fetchBitbucketPrComments(params: {
  projectKey?: string | null;
  repoSlug: string;
  prId: number;
  prUrl?: string;
  config: ConnectorConfig;
  forceRefresh?: boolean;
}): Promise<PrCommentThread[]> {
  if (params.config.mode === 'mock') {
    return [
      {
        id: 'mock-c-1',
        author: 'Liam Chen',
        text: 'Please also guard `refreshInFlight` cleanup inside a `finally` block so rejected token requests do not wedge future refreshes.',
        created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
        state: 'OPEN',
        severity: 'NORMAL',
        resolved: false,
        file_path: 'src/auth/pkceRefresh.ts',
        line: 42,
        line_type: 'ADDED',
        orphaned: false,
        code_snippet:
          ' 40   try {\n+41     return await inflight;\n+42   } catch (err) {\n+43     throw err;',
        replies: [
          {
            id: 'mock-r-1',
            author: 'Maya Lin',
            text: 'Agreed — let’s also add a unit test for the rejected promise path.',
            created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          },
        ],
      },
      {
        id: 'mock-c-2',
        author: 'Elena Rostova',
        text: 'Looks clean overall once the PKCE concurrency test passes.',
        created_at: new Date(Date.now() - 5 * 3_600_000).toISOString(),
        state: 'RESOLVED',
        severity: 'NORMAL',
        resolved: true,
        file_path: null,
        line: null,
        line_type: null,
        orphaned: false,
        code_snippet: null,
        replies: [],
      },
    ];
  }

  const authHeader = buildBitbucketAuthHeader(params.config.bitbucketProvider);
  if (!authHeader) {
    throw new Error('Missing BITBUCKET_TOKEN (read-only HTTP access token / PAT)');
  }

  const baseUrl = params.config.bitbucketBaseUrl.replace(/\/+$/, '');
  const urlProjectMatch = params.prUrl?.match(/\/projects\/([^/]+)\/repos\//i)?.[1];
  const projectKey =
    params.projectKey?.trim() ||
    (urlProjectMatch ? decodeURIComponent(urlProjectMatch) : '') ||
    params.config.bitbucketWorkspace ||
    'WFM';

  const cacheKey = `${params.config.bitbucketProvider}:${baseUrl}:${projectKey}:${params.repoSlug}:${params.prId}`;
  if (!params.forceRefresh) {
    const cached = prCommentsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.threads;
    }
  }

  let threads: PrCommentThread[] = [];

  if (params.config.bitbucketProvider === 'datacenter') {
    const allActivities: z.infer<typeof BitbucketDcActivitiesSchema>['values'] = [];
    let start = 0;

    for (let page = 0; page < 3; page += 1) {
      const url = `${baseUrl}/rest/api/1.0/projects/${encodeURIComponent(projectKey)}/repos/${encodeURIComponent(params.repoSlug)}/pull-requests/${params.prId}/activities?limit=100&start=${start}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Authorization: authHeader, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw new Error(`Bitbucket DC activities returned HTTP ${res.status}`);
      }
      const parsed = BitbucketDcActivitiesSchema.parse(await res.json());
      allActivities.push(...parsed.values);
      if (parsed.isLastPage !== false || parsed.nextPageStart === undefined) {
        break;
      }
      start = parsed.nextPageStart;
    }

    threads = allActivities
      .filter((act) => act.action === 'COMMENTED' && Boolean(act.comment))
      .map((act): PrCommentThread => {
        const c = act.comment!;
        const anchor = act.commentAnchor ?? null;
        const resolved = c.threadResolved === true || c.state?.toUpperCase() === 'RESOLVED';
        const line = anchor?.line ?? null;
        return {
          id: String(c.id),
          author: c.author?.displayName ?? c.author?.name ?? 'Reviewer',
          text: (c.text ?? '').trim(),
          created_at: c.createdDate
            ? new Date(c.createdDate).toISOString()
            : new Date().toISOString(),
          state: resolved ? 'RESOLVED' : 'OPEN',
          severity: c.severity?.toUpperCase() === 'BLOCKER' ? 'BLOCKER' : 'NORMAL',
          resolved,
          file_path: anchor?.path ?? null,
          line,
          line_type: anchor?.lineType ?? null,
          orphaned: Boolean(anchor?.orphaned),
          code_snippet: extractDcDiffSnippet(act.diff, line, anchor?.fileType),
          replies: flattenDcReplies(c.comments).sort((a, b) =>
            a.created_at.localeCompare(b.created_at),
          ),
        };
      });
  } else {
    const url = `${baseUrl}/2.0/repositories/${encodeURIComponent(projectKey)}/${encodeURIComponent(params.repoSlug)}/pullrequests/${params.prId}/comments?pagelen=100`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: authHeader, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Bitbucket Cloud comments returned HTTP ${res.status}`);
    }
    const parsed = BitbucketCloudCommentsSchema.parse(await res.json());
    const topLevel = parsed.values.filter((v) => !v.parent?.id);
    const repliesByParent = new Map<string, PrCommentReply[]>();

    for (const v of parsed.values) {
      if (!v.parent?.id) continue;
      const parentKey = String(v.parent.id);
      const list = repliesByParent.get(parentKey) ?? [];
      list.push({
        id: String(v.id),
        author: v.user?.display_name ?? v.user?.nickname ?? 'Reviewer',
        text: (v.content?.raw ?? '').trim(),
        created_at: v.created_on ?? new Date().toISOString(),
      });
      repliesByParent.set(parentKey, list);
    }

    threads = topLevel.map((v): PrCommentThread => {
      const resolved = Boolean(v.resolution);
      return {
        id: String(v.id),
        author: v.user?.display_name ?? v.user?.nickname ?? 'Reviewer',
        text: (v.content?.raw ?? '').trim(),
        created_at: v.created_on ?? new Date().toISOString(),
        state: resolved ? 'RESOLVED' : 'OPEN',
        severity: 'NORMAL',
        resolved,
        file_path: v.inline?.path ?? null,
        line: v.inline?.to ?? v.inline?.from ?? null,
        line_type: null,
        orphaned: false,
        code_snippet: null,
        replies: (repliesByParent.get(String(v.id)) ?? []).sort((a, b) =>
          a.created_at.localeCompare(b.created_at),
        ),
      };
    });
  }

  prCommentsCache.set(cacheKey, {
    expiresAt: Date.now() + PR_COMMENTS_CACHE_TTL_MS,
    threads,
  });
  return threads;
}
