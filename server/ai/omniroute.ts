import crypto from 'node:crypto';
import { z } from 'zod';
import { extractJiraKeys } from '../../shared/canonical.js';
import {
  buildDeterministicRequirementMarkdown,
  buildRequirementFilename,
} from '../../shared/requirement-md.js';
import { parseMetadata } from '../../shared/scoring.js';
import type {
  AiAskResponse,
  AiChatTurn,
  AiProbeResult,
  AiProvider,
  AiStatus,
  ClusterTriageBrief,
  RequirementMdResponse,
  TodayBrief,
  WorkCluster,
} from '../../shared/types.js';
import type { JiraIssueDetail } from '../connectors/jira.js';
import type { TodayBriefDatabase } from '../db/database.js';

export interface AiRuntimeConfig {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  apiKey: string | null;
  ready: boolean;
}

export function resolveAiRuntimeConfig(): AiRuntimeConfig {
  const rawProvider = process.env.AI_PROVIDER;
  const provider: AiProvider =
    rawProvider === 'openai' || rawProvider === 'disabled' ? rawProvider : 'omniroute';

  if (provider === 'disabled') {
    return {
      provider: 'disabled',
      baseUrl: '',
      model: '',
      apiKey: null,
      ready: false,
    };
  }

  if (provider === 'openai') {
    const key = process.env.OPENAI_API_KEY?.trim() || null;
    return {
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
      apiKey: key,
      ready: Boolean(key),
    };
  }

  const baseUrl = (
    process.env.OMNIROUTE_BASE_URL?.trim() || 'http://localhost:20128/v1'
  ).replace(/\/+$/, '');
  const model = process.env.OMNIROUTE_MODEL?.trim() || 'auto';
  const apiKey = process.env.OMNIROUTE_API_KEY?.trim() || null;

  return {
    provider: 'omniroute',
    baseUrl,
    model,
    apiKey,
    // OmniRoute supports keyless local 'auto' routing as well as Bearer key auth
    ready: Boolean(baseUrl),
  };
}

export function getAiStatus(db: TodayBriefDatabase): AiStatus {
  const cfg = resolveAiRuntimeConfig();
  return {
    provider: cfg.provider,
    base_url: cfg.baseUrl,
    model: cfg.model,
    has_api_key: Boolean(cfg.apiKey),
    ready: cfg.ready,
    usage: db.getAiUsageSummary(),
  };
}

export function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function buildHeaders(apiKey: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

const ChatCompletionResponseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z.string().nullable().optional(),
          })
          .optional(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      total_tokens: z.number().optional(),
    })
    .optional(),
});

async function invokeChatCompletion(opts: {
  db?: TodayBriefDatabase;
  feature: string;
  system: string;
  user: string;
  messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  timeoutMs?: number;
}): Promise<{
  content: string;
  model: string;
  latency_ms: number;
  total_tokens: number;
}> {
  const cfg = resolveAiRuntimeConfig();
  if (!cfg.ready) {
    throw new Error(
      cfg.provider === 'disabled'
        ? 'AI gateway is disabled (AI_PROVIDER=disabled).'
        : 'AI provider is missing required credentials or base URL.',
    );
  }

  const start = Date.now();
  const endpoint = `${cfg.baseUrl}/chat/completions`;
  let ok = false;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let usedModel = cfg.model;

  try {
    const messages = opts.messages ?? [
      { role: 'system' as const, content: opts.system },
      { role: 'user' as const, content: opts.user },
    ];
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildHeaders(cfg.apiKey),
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        messages,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `AI gateway returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ''}`,
      );
    }

    const rawJson: unknown = await res.json();
    const parsed = ChatCompletionResponseSchema.parse(rawJson);
    const content = parsed.choices[0]?.message?.content?.trim();
    if (!content) {
      throw new Error('AI gateway returned an empty completion.');
    }

    usedModel = parsed.model || cfg.model;
    promptTokens = parsed.usage?.prompt_tokens ?? 0;
    completionTokens = parsed.usage?.completion_tokens ?? 0;
    totalTokens = parsed.usage?.total_tokens ?? promptTokens + completionTokens;
    ok = true;

    return {
      content,
      model: usedModel,
      latency_ms: Date.now() - start,
      total_tokens: totalTokens,
    };
  } finally {
    opts.db?.recordAiUsage({
      id: `ai-${crypto.randomUUID()}`,
      created_at: new Date().toISOString(),
      provider: cfg.provider,
      model: usedModel,
      feature: opts.feature,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
      latency_ms: Date.now() - start,
      ok,
    });
  }
}

export async function chatCompleteJson<TSchema extends z.ZodTypeAny>(opts: {
  db?: TodayBriefDatabase;
  feature: string;
  system: string;
  user: string;
  schema: TSchema;
  timeoutMs?: number;
}): Promise<{
  data: z.infer<TSchema>;
  model: string;
  latency_ms: number;
  total_tokens: number;
}> {
  const completion = await invokeChatCompletion(opts);
  const cleaned = stripJsonCodeFences(completion.content);
  const parsedJson: unknown = JSON.parse(cleaned);
  const validated = opts.schema.parse(parsedJson) as z.infer<TSchema>;
  return {
    data: validated,
    model: completion.model,
    latency_ms: completion.latency_ms,
    total_tokens: completion.total_tokens,
  };
}

export async function probeOmniRoute(): Promise<AiProbeResult> {
  const cfg = resolveAiRuntimeConfig();
  const start = Date.now();

  if (cfg.provider === 'disabled') {
    return {
      ok: false,
      provider: cfg.provider,
      base_url: cfg.baseUrl,
      http_status: null,
      latency_ms: 0,
      models: [],
      message: 'AI gateway is disabled (AI_PROVIDER=disabled).',
      hint: 'Set AI_PROVIDER=omniroute in Setup & Keys.',
    };
  }

  if (cfg.provider === 'openai' && !cfg.apiKey) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url: cfg.baseUrl,
      http_status: null,
      latency_ms: 0,
      models: [],
      message: 'Missing OPENAI_API_KEY.',
      hint: 'Switch AI_PROVIDER to omniroute or set OPENAI_API_KEY.',
    };
  }

  const endpoint = `${cfg.baseUrl}/models`;
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildHeaders(cfg.apiKey),
      signal: AbortSignal.timeout(8_000),
    });
    const latency_ms = Date.now() - start;

    if (!res.ok) {
      return {
        ok: false,
        provider: cfg.provider,
        base_url: cfg.baseUrl,
        http_status: res.status,
        latency_ms,
        models: [],
        message: `${cfg.provider} returned HTTP ${res.status} from ${endpoint}`,
        hint:
          res.status === 401 || res.status === 403
            ? 'Set OMNIROUTE_API_KEY in Setup & Keys if your OmniRoute dashboard requires API key auth.'
            : null,
      };
    }

    const raw = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = Array.isArray(raw.data)
      ? raw.data
          .map((m) => m.id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
          .slice(0, 30)
      : [];

    return {
      ok: true,
      provider: cfg.provider,
      base_url: cfg.baseUrl,
      http_status: res.status,
      latency_ms,
      models,
      message: `Connected to ${cfg.provider} (${models.length} model(s) available, active: ${cfg.model}).`,
      hint: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      provider: cfg.provider,
      base_url: cfg.baseUrl,
      http_status: null,
      latency_ms: Date.now() - start,
      models: [],
      message: `Could not reach ${endpoint}: ${msg}`,
      hint:
        cfg.provider === 'omniroute'
          ? 'Start OmniRoute locally (default http://localhost:20128/v1) or update OMNIROUTE_BASE_URL.'
          : null,
    };
  }
}

const ClusterTriagePayloadSchema = z.object({
  summary: z.string().min(1),
  next_action: z.string().min(1),
  blockers_or_risks: z.array(z.string()).default([]),
  suggested_reply: z.string().nullable().optional(),
});

export async function generateClusterTriageBrief(
  db: TodayBriefDatabase,
  cluster: WorkCluster,
): Promise<ClusterTriageBrief> {
  const context = {
    cluster_key: cluster.cluster_key,
    display_id: cluster.display_id,
    title: cluster.title,
    status: cluster.status,
    priority: cluster.priority_label,
    deterministic_score: cluster.score,
    reasons: cluster.reasons,
    items: cluster.items.map((item) => {
      const meta = parseMetadata(item.raw_metadata_json);
      return {
        id: item.display_id,
        source: item.source,
        type: item.type,
        role: item.role,
        status: item.status,
        issueType: meta.issueType,
        isSubtask: meta.isSubtask,
        description: meta.description?.slice(0, 600),
        parent: meta.parent ? { key: meta.parent.key, summary: meta.parent.summary } : undefined,
        subtasks: meta.subtasks?.map((st) => ({ key: st.key, status: st.status })),
        components: meta.components,
        fixVersions: meta.fixVersions,
        labels: meta.labels,
        assignee: meta.assignee,
        reporter: meta.reporter,
        resolution: meta.resolution,
        createdAt: meta.createdAt,
        buildStatus: meta.buildStatus,
        approvalStatus: meta.approvalStatus,
        unresolvedComments: meta.unresolvedComments,
        waitingOn: meta.waitingOn,
        excerpt: meta.excerpt,
      };
    }),
    recent_events: cluster.events.slice(0, 8).map((ev) => ({
      source: ev.source,
      type: ev.event_type,
      actor: ev.actor,
      summary: ev.summary,
      excerpt: ev.excerpt,
      occurred_at: ev.occurred_at,
    })),
    private_note: db.getClusterNote(cluster.cluster_key)?.content ?? undefined,
  };

  const res = await chatCompleteJson({
    db,
    feature: 'cluster_triage',
    system:
      'You are a terse principal engineering assistant. Analyze the work cluster and return ONLY valid JSON with keys: "summary" (1-2 crisp sentences), "next_action" (1 concrete action citing canonical ID), "blockers_or_risks" (array of 0-3 short strings), "suggested_reply" (short copyable reply if someone @mentioned or asked a question, else null). Never invent IDs or links.',
    user: JSON.stringify(context),
    schema: ClusterTriagePayloadSchema,
  });

  return {
    cluster_key: cluster.cluster_key,
    summary: res.data.summary,
    next_action: res.data.next_action,
    blockers_or_risks: (res.data.blockers_or_risks ?? []).slice(0, 3),
    suggested_reply: res.data.suggested_reply ?? null,
    model: res.model,
    latency_ms: res.latency_ms,
    total_tokens: res.total_tokens,
  };
}

function extractCitedIds(text: string): string[] {
  const jiraIds = extractJiraKeys(text);
  const prMatches = text.match(/PR\s*#\d+/gi) ?? [];
  return [...new Set([...jiraIds, ...prMatches.map((m) => m.replace(/\s+/g, ' ').toUpperCase())])];
}

export async function askAboutWorkGraph(
  db: TodayBriefDatabase,
  brief: TodayBrief,
  question: string,
  history: AiChatTurn[] = [],
): Promise<AiAskResponse> {
  const allNotes = db.getAllClusterNotes();
  const privateNotes = Object.entries(allNotes)
    .filter(([, n]) => n.content.trim().length > 0)
    .slice(0, 20)
    .map(([clusterKey, n]) => ({
      cluster_key: clusterKey,
      note: n.content.slice(0, 300),
    }));

  const context = {
    date: brief.date,
    sprint: brief.sprint,
    must_act_today: brief.execution_sequence.map((s) => ({
      rank: s.rank,
      id: s.canonical_id,
      issue_type: s.issue_type ?? null,
      is_subtask: s.is_subtask ?? false,
      score: s.score,
      reasons: s.reasons,
      title: s.title,
      rationale: s.rationale,
      url: s.url,
    })),
    prs_and_reviews: brief.buckets.prs_and_reviews.slice(0, 8).map((c) => ({
      id: c.display_id,
      issue_type: c.issue_type ?? null,
      is_subtask: c.is_subtask ?? false,
      score: c.score,
      status: c.status,
      title: c.title,
      reasons: c.reasons,
    })),
    waiting_blocked: brief.buckets.waiting_blocked.slice(0, 8).map((c) => ({
      id: c.display_id,
      issue_type: c.issue_type ?? null,
      is_subtask: c.is_subtask ?? false,
      status: c.status,
      title: c.title,
      reasons: c.reasons,
    })),
    fyi_signals: brief.buckets.fyi_signals.slice(0, 10).map((c) => ({
      id: c.display_id,
      issue_type: c.issue_type ?? null,
      is_subtask: c.is_subtask ?? false,
      status: c.status,
      title: c.title,
    })),
    ...(privateNotes.length > 0 ? { private_notes: privateNotes } : {}),
  };

  const systemPrompt =
    'You are TodayBrief, a crisp engineering chief-of-staff. Answer the user using ONLY the provided work graph JSON. Always cite canonical IDs (e.g. WFM-1234, PR #842). Format responses cleanly with Markdown (short headings, bullet lists, bold keys) when helpful. Never fabricate tickets or PRs.\n\nWork Graph JSON:\n' +
    JSON.stringify(context);

  const sanitizedHistory = history
    .slice(-10)
    .map((t) => ({ role: t.role, content: t.content.trim() }))
    .filter((t) => t.content.length > 0);

  const completion = await invokeChatCompletion({
    db,
    feature: 'ask_work_graph',
    system: systemPrompt,
    user: question,
    messages: [
      { role: 'system', content: systemPrompt },
      ...sanitizedHistory,
      { role: 'user', content: question },
    ],
  });

  return {
    answer: completion.content,
    cited_ids: extractCitedIds(completion.content),
    model: completion.model,
    latency_ms: completion.latency_ms,
    total_tokens: completion.total_tokens,
  };
}

function stripOuterMarkdownFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

export { buildDeterministicRequirementMarkdown, buildRequirementFilename };

export async function generateRequirementMarkdown(
  db: TodayBriefDatabase,
  cluster: WorkCluster,
  detail: JiraIssueDetail | null,
  options: { useAi?: boolean } = {},
): Promise<RequirementMdResponse> {
  const start = Date.now();
  const filename = buildRequirementFilename(cluster.display_id);
  const commentsCount =
    detail?.comments.length ??
    cluster.events.filter((ev) => ev.source === 'jira').length;

  const deterministicMd = buildDeterministicRequirementMarkdown(cluster, detail);

  if (options.useAi !== true) {
    return {
      cluster_key: cluster.cluster_key,
      canonical_id: cluster.display_id,
      filename,
      markdown: deterministicMd,
      enhanced_by_ai: false,
      model: null,
      comments_count: commentsCount,
      latency_ms: Date.now() - start,
      total_tokens: 0,
      warning: null,
    };
  }

  const cfg = resolveAiRuntimeConfig();

  if (!cfg.ready) {
    return {
      cluster_key: cluster.cluster_key,
      canonical_id: cluster.display_id,
      filename,
      markdown: deterministicMd,
      enhanced_by_ai: false,
      model: null,
      comments_count: commentsCount,
      latency_ms: Date.now() - start,
      total_tokens: 0,
      warning: 'AI gateway not configured — generated structured Markdown directly from Jira.',
    };
  }

  try {
    const completion = await invokeChatCompletion({
      db,
      feature: 'requirement_md',
      timeoutMs: 45_000,
      system: [
        'You are a principal software architect preparing a crystal-clear `requirement.md` handoff document for an autonomous coding agent.',
        'Transform the provided Jira ticket, full description, all comments, and linked PR/issue context into clean, well-structured GitHub-Flavored Markdown.',
        'Rules:',
        '1. Output ONLY raw Markdown (no outer ```markdown fence, no conversational preamble).',
        '2. Keep the structure:',
        '   - `# <CANONICAL_ID>: <Clear Title>`',
        '   - Concise metadata bullets citing the canonical ID and deep link URL',
        '   - `## 1. Objective & Context`',
        '   - `## 2. Functional & Technical Requirements` (convert Jira wiki syntax cleanly; preserve EVERY concrete field name, state transition, formula, UI label, API detail, and edge case from the description)',
        '   - `## 3. Acceptance Criteria` (verifiable `- [ ]` checklist)',
        '   - `## 4. Clarifications & Decisions from Comments` (distill all relevant decisions, approvals, repro steps, and scope changes chronologically citing author & date)',
        '   - `## 5. Linked Context & Open Questions` (parent/subtasks/linked issues/PRs + any remaining ambiguities for the coding agent to check)',
        '3. NEVER fabricate requirements, file paths, or ticket IDs not present in the source text.',
      ].join('\n'),
      user: deterministicMd,
    });

    const cleaned = stripOuterMarkdownFence(completion.content);
    return {
      cluster_key: cluster.cluster_key,
      canonical_id: cluster.display_id,
      filename,
      markdown: cleaned || deterministicMd,
      enhanced_by_ai: Boolean(cleaned),
      model: completion.model,
      comments_count: commentsCount,
      latency_ms: completion.latency_ms,
      total_tokens: completion.total_tokens,
      warning: null,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'AI gateway error';
    return {
      cluster_key: cluster.cluster_key,
      canonical_id: cluster.display_id,
      filename,
      markdown: deterministicMd,
      enhanced_by_ai: false,
      model: null,
      comments_count: commentsCount,
      latency_ms: 0,
      total_tokens: 0,
      warning: `AI enhancement unavailable (${reason}) — using structured Jira Markdown.`,
    };
  }
}
