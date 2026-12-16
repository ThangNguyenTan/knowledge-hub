import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { stripJsonCodeFences } from '../server/ai/omniroute.js';
import { TodayBriefDatabase } from '../server/db/database.js';
import { buildInstantRequirementResponse } from '../shared/requirement-md.js';
import {
  AiAskResponseSchema,
  AiProbeResultSchema,
  AiStatusSchema,
  ClusterTriageBriefSchema,
  RequirementMdResponseSchema,
  TodayBriefSchema,
} from '../shared/types.js';

const AI_ENV_KEYS = [
  'AI_PROVIDER',
  'OMNIROUTE_BASE_URL',
  'OMNIROUTE_MODEL',
  'OMNIROUTE_API_KEY',
  'OPENAI_API_KEY',
];

describe('OmniRoute AI Gateway Integration', () => {
  const envBackup = new Map<string, string | undefined>();

  function setAiEnv(vars: Record<string, string | undefined>): void {
    for (const k of AI_ENV_KEYS) {
      if (!envBackup.has(k)) envBackup.set(k, process.env[k]);
    }
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [k, v] of envBackup.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    envBackup.clear();
  });

  it('strips markdown JSON code fences cleanly', () => {
    const fenced = '```json\n{"summary":"ok","next_action":"act"}\n```';
    expect(stripJsonCodeFences(fenced)).toBe('{"summary":"ok","next_action":"act"}');
  });

  it('probes OmniRoute /v1/models and lists discovered models', async () => {
    setAiEnv({
      AI_PROVIDER: 'omniroute',
      OMNIROUTE_BASE_URL: 'http://localhost:20128/v1',
      OMNIROUTE_MODEL: 'auto',
      OMNIROUTE_API_KEY: undefined,
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(String(input)).toBe('http://localhost:20128/v1/models');
      return new Response(
        JSON.stringify({ data: [{ id: 'auto' }, { id: 'claude-sonnet-4-5' }] }),
        { status: 200 },
      );
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      const res = await app.request('/api/ai/test', { method: 'POST', body: '{}' });
      expect(res.status).toBe(200);
      const probe = AiProbeResultSchema.parse(await res.json());
      expect(probe.ok).toBe(true);
      expect(probe.models).toEqual(['auto', 'claude-sonnet-4-5']);
    } finally {
      db.close();
    }
  });

  it('polishes brief rationales via OmniRoute while preserving deterministic rank order and caching', async () => {
    setAiEnv({
      AI_PROVIDER: 'omniroute',
      OMNIROUTE_BASE_URL: 'http://localhost:20128/v1',
      OMNIROUTE_MODEL: 'auto',
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      // Seed mock brief first to know exact top rank order
      const baseBrief = TodayBriefSchema.parse(await (await app.request('/api/brief')).json());
      const originalOrder = baseBrief.execution_sequence.map((s) => s.cluster_key);
      expect(originalOrder.length).toBe(5);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        expect(String(input)).toBe('http://localhost:20128/v1/chat/completions');
        return new Response(
          JSON.stringify({
            model: 'omniroute/auto:claude-sonnet',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: 'Unblock WFM-1289 Safari flush and fix WFM-1234 CI failure first.',
                    rationales: {
                      [originalOrder[0]!]: 'Ship Safari beacon fix on WFM-1289 before 18:00 cut.',
                      [originalOrder[1]!]: 'Fix PKCE 401 test failure on PR #842 (WFM-1234).',
                    },
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 180, completion_tokens: 60, total_tokens: 240 },
          }),
          { status: 200 },
        );
      });

      const synthRes = await app.request('/api/ai/synthesize-brief', {
        method: 'POST',
        body: '{}',
      });
      expect(synthRes.status).toBe(200);
      const synthJson = (await synthRes.json()) as { brief: unknown; status: unknown };
      const polished = TodayBriefSchema.parse(synthJson.brief);
      const status = AiStatusSchema.parse(synthJson.status);

      expect(polished.synthesis_source).toBe('llm');
      expect(polished.ai_model).toBe('omniroute/auto:claude-sonnet');
      expect(polished.ai_summary).toContain('WFM-1289');
      // Deterministic rank order MUST NOT change
      expect(polished.execution_sequence.map((s) => s.cluster_key)).toEqual(originalOrder);
      expect(polished.execution_sequence[0]?.rationale).toContain('18:00 cut');
      expect(status.usage.calls_today).toBe(1);
      expect(status.usage.tokens_today).toBe(240);

      // Subsequent GET /api/brief uses SQLite cache without calling OmniRoute again
      const cachedBrief = TodayBriefSchema.parse(await (await app.request('/api/brief')).json());
      expect(cachedBrief.synthesis_source).toBe('llm');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });

  it('generates cluster triage brief and answers grounded work-graph questions', async () => {
    setAiEnv({
      AI_PROVIDER: 'omniroute',
      OMNIROUTE_BASE_URL: 'http://localhost:20128/v1',
      OMNIROUTE_MODEL: 'auto',
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      await app.request('/api/brief');

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        const bodyStr = String(init?.body ?? '');
        if (bodyStr.includes('cluster_key')) {
          return new Response(
            JSON.stringify({
              model: 'omniroute/auto',
              choices: [
                {
                  message: {
                    content:
                      '```json\n{"summary":"WFM-1234 has a failing CI build on PR #842.","next_action":"Fix PKCE lock in PR #842","blockers_or_risks":["CI unit-auth-race failed"],"suggested_reply":"@Maya updating PR #842 now."}\n```',
                  },
                },
              ],
              usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            model: 'omniroute/auto',
            choices: [
              {
                message: {
                  content:
                    'Focus on WFM-1289 (Blocker) and WFM-1234 / PR #842 (Build Failed) first.',
                },
              },
            ],
            usage: { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 },
          }),
          { status: 200 },
        );
      });

      const triageRes = await app.request('/api/ai/cluster-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cluster_key: 'jira:WFM-1234' }),
      });
      expect(triageRes.status).toBe(200);
      const triageJson = (await triageRes.json()) as { triage: unknown };
      const triage = ClusterTriageBriefSchema.parse(triageJson.triage);
      expect(triage.suggested_reply).toContain('PR #842');

      const askRes = await app.request('/api/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'What should I unblock first?' }),
      });
      expect(askRes.status).toBe(200);
      const askJson = (await askRes.json()) as { response: unknown; status: unknown };
      const ask = AiAskResponseSchema.parse(askJson.response);
      const status = AiStatusSchema.parse(askJson.status);

      expect(ask.cited_ids).toContain('WFM-1289');
      expect(ask.cited_ids).toContain('PR #842');
      expect(status.usage.total_calls).toBe(2);
      expect(status.usage.total_tokens).toBe(345);
    } finally {
      db.close();
    }
  });

  it('forwards multi-turn chat history to OmniRoute on follow-up /api/ai/ask requests', async () => {
    setAiEnv({
      AI_PROVIDER: 'omniroute',
      OMNIROUTE_BASE_URL: 'http://localhost:20128/v1',
      OMNIROUTE_MODEL: 'auto',
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      await app.request('/api/brief');

      let capturedMessages: Array<{ role: string; content: string }> = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>;
        };
        capturedMessages = parsed.messages ?? [];
        return new Response(
          JSON.stringify({
            model: 'omniroute/auto',
            choices: [
              {
                message: {
                  content: 'For **WFM-1289**, ship the `sendBeacon` fix before 18:00.',
                },
              },
            ],
            usage: { prompt_tokens: 190, completion_tokens: 24, total_tokens: 214 },
          }),
          { status: 200 },
        );
      });

      const res = await app.request('/api/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'What is the exact next step for it?',
          history: [
            { role: 'user', content: 'What is my top blocker?' },
            { role: 'assistant', content: 'WFM-1289 is your top release blocker.' },
          ],
        }),
      });
      expect(res.status).toBe(200);
      expect(capturedMessages.map((m) => m.role)).toEqual([
        'system',
        'user',
        'assistant',
        'user',
      ]);
      expect(capturedMessages[1]?.content).toBe('What is my top blocker?');
      expect(capturedMessages[3]?.content).toBe('What is the exact next step for it?');
    } finally {
      db.close();
    }
  });

  it('falls back cleanly to deterministic brief when OmniRoute is unreachable', async () => {
    setAiEnv({
      AI_PROVIDER: 'omniroute',
      OMNIROUTE_BASE_URL: 'http://localhost:20128/v1',
      OMNIROUTE_MODEL: 'auto',
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      await app.request('/api/brief');

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:20128'));

      const res = await app.request('/api/ai/synthesize-brief', {
        method: 'POST',
        body: '{}',
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as { brief: unknown };
      const brief = TodayBriefSchema.parse(json.brief);
      expect(brief.synthesis_source).toBe('deterministic');
      expect(brief.execution_sequence).toHaveLength(5);
    } finally {
      db.close();
    }
  });

  it('generates clean GFM requirement.md instantly by default without calling AI, and supports optional use_ai enhancement', async () => {
    setAiEnv({
      AI_PROVIDER: 'omniroute',
      OMNIROUTE_BASE_URL: 'http://localhost:20128/v1',
      OMNIROUTE_MODEL: 'auto',
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      await app.request('/api/brief');

      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      // Default fast path: does NOT call OmniRoute
      const fastRes = await app.request('/api/ai/requirement-md', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cluster_key: 'jira:WFM-1234' }),
      });
      expect(fastRes.status).toBe(200);
      expect(fetchSpy).not.toHaveBeenCalled();
      const fastJson = (await fastRes.json()) as { requirement: unknown };
      const reqFast = RequirementMdResponseSchema.parse(fastJson.requirement);
      expect(reqFast.enhanced_by_ai).toBe(false);
      expect(reqFast.warning).toBeNull();
      expect(reqFast.filename).toBe('WFM-1234-requirement.md');
      expect(reqFast.markdown).toContain('## Requirement Description');
      expect(reqFast.markdown).toContain('## Discussion & Comments');

      // Optional AI enhancement path when use_ai: true
      fetchSpy.mockImplementationOnce(async (_input, init) => {
        const body = String(init?.body ?? '');
        expect(body).toContain('WFM-1234');
        return new Response(
          JSON.stringify({
            model: 'omniroute/auto:claude-sonnet',
            choices: [
              {
                message: {
                  content:
                    '```markdown\n# WFM-1234: Fix OAuth PKCE token refresh race\n\n## 1. Objective & Context\nDeduplicate concurrent PKCE refresh calls.\n\n## 3. Acceptance Criteria\n- [ ] Single refresh call on burst\n```',
                },
              },
            ],
            usage: { prompt_tokens: 220, completion_tokens: 55, total_tokens: 275 },
          }),
          { status: 200 },
        );
      });

      const aiRes = await app.request('/api/ai/requirement-md', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cluster_key: 'jira:WFM-1234', use_ai: true }),
      });
      expect(aiRes.status).toBe(200);
      const aiJson = (await aiRes.json()) as { requirement: unknown };
      const reqAi = RequirementMdResponseSchema.parse(aiJson.requirement);
      expect(reqAi.enhanced_by_ai).toBe(true);
      expect(reqAi.markdown.startsWith('# WFM-1234:')).toBe(true);
      expect(reqAi.markdown).not.toContain('```markdown');
    } finally {
      db.close();
    }
  });

  it('pre-generates a valid instant requirement.md response synchronously for any cluster', async () => {
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      const res = await app.request('/api/brief');
      const brief = TodayBriefSchema.parse(await res.json());
      expect(brief.clusters.length).toBeGreaterThan(0);

      for (const cluster of brief.clusters) {
        const instant = RequirementMdResponseSchema.parse(
          buildInstantRequirementResponse(cluster),
        );
        expect(instant.cluster_key).toBe(cluster.cluster_key);
        expect(instant.filename).toMatch(/-requirement\.md$/);
        expect(instant.markdown).toContain(cluster.primary_url);
        expect(instant.markdown).toContain('## Requirement Description');
      }
    } finally {
      db.close();
    }
  });
});
