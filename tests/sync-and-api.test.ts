import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { resolveBriefSprintName } from '../server/brief/generator.js';
import { clearBitbucketCommentsCacheForTests } from '../server/connectors/bitbucket.js';
import { clearJiraSprintFieldCacheForTests } from '../server/connectors/jira.js';
import { SyncScheduler } from '../server/connectors/sync-scheduler.js';
import { runIncrementalSync } from '../server/connectors/sync-service.js';
import { TodayBriefDatabase } from '../server/db/database.js';
import { mapJiraStatusToUserState } from '../shared/jira-meta.js';
import { scoreAndBucketClusters } from '../shared/scoring.js';
import {
  PrCommentsResponseSchema,
  SyncScheduleSchema,
  TodayBriefSchema,
} from '../shared/types.js';

describe('SQLite deduplication, state preservation, and Hono API', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearJiraSprintFieldCacheForTests();
    clearBitbucketCommentsCacheForTests();
  });
  it('merges Jira + Bitbucket + Outlook into WFM-1234 and deduplicates overlapping events', async () => {
    const db = new TodayBriefDatabase(':memory:');
    try {
      const report1 = await runIncrementalSync(db, { modeOverride: 'mock' });
      expect(report1.items_upserted).toBeGreaterThanOrEqual(14);
      // mail-101 shares fingerprint with ev-bb-842-fail
      expect(report1.events_deduplicated).toBeGreaterThanOrEqual(1);

      const clusters = db.listClusterInputs();
      const wfm1234 = clusters.find((c) => c.cluster_key === 'jira:WFM-1234');
      expect(wfm1234).toBeDefined();
      expect(wfm1234?.items.some((i) => i.source === 'jira')).toBe(true);
      expect(wfm1234?.items.some((i) => i.source === 'bitbucket')).toBe(true);

      // Mark cluster done and verify re-sync preserves user_state
      expect(db.updateClusterUserState('jira:WFM-1234', 'done')).toBe(true);
      await runIncrementalSync(db, { modeOverride: 'mock' });
      const afterSync = db.listClusterInputs().find((c) => c.cluster_key === 'jira:WFM-1234');
      expect(afterSync?.user_state).toBe('done');
    } finally {
      db.close();
    }
  });

  it('serves /api/brief, /api/clusters/:key/state, /api/sync, /api/seed/reset, and /api/connectors', async () => {
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });

      const briefRes = await app.request('/api/brief');
      expect(briefRes.status).toBe(200);
      const briefJson = TodayBriefSchema.parse(await briefRes.json());
      expect(briefJson.execution_sequence.length).toBe(5);
      for (const step of briefJson.execution_sequence) {
        expect(step.canonical_id.length).toBeGreaterThan(0);
        expect(step.url).toMatch(/^https?:\/\//);
      }

      const patchRes = await app.request(
        `/api/clusters/${encodeURIComponent('jira:WFM-1234')}/state`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_state: 'done' }),
        },
      );
      expect(patchRes.status).toBe(200);
      const updatedBrief = TodayBriefSchema.parse(await patchRes.json());
      expect(
        updatedBrief.execution_sequence.some((s) => s.cluster_key === 'jira:WFM-1234'),
      ).toBe(false);

      const resetRes = await app.request('/api/seed/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(resetRes.status).toBe(200);
      const resetJson = (await resetRes.json()) as { brief: unknown };
      const parsedReset = TodayBriefSchema.parse(resetJson.brief);
      expect(
        parsedReset.execution_sequence.some((s) => s.cluster_key === 'jira:WFM-1234'),
      ).toBe(true);

      const connRes = await app.request('/api/connectors');
      expect(connRes.status).toBe(200);
      const connData = (await connRes.json()) as {
        diagnostics: Array<{ read_only: boolean }>;
      };
      expect(connData.diagnostics.every((d) => d.read_only === true)).toBe(true);
    } finally {
      db.close();
    }
  });

  it('handles re-syncs across later 15-min windows without UNIQUE source_events.id errors and wipes mock data on live switch', async () => {
    const db = new TodayBriefDatabase(':memory:');
    try {
      const t1 = new Date('2026-12-07T10:00:00.000Z');
      const t2 = new Date('2026-12-07T12:00:00.000Z');
      await runIncrementalSync(db, { modeOverride: 'mock', now: t1 });
      const second = await runIncrementalSync(db, { modeOverride: 'mock', now: t2 });
      expect(second.events_deduplicated).toBeGreaterThanOrEqual(1);

      // Switching from mock to live wipes mock items even if live connectors return empty/unconfigured
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }));
      const cfg = db.getConnectorConfig();
      db.saveConnectorConfig({
        ...cfg,
        outlookCdpUrl: '',
        outlookProfileDir: path.join(os.tmpdir(), 'todaybrief-nonexistent-owa-profile'),
      });
      await runIncrementalSync(db, { modeOverride: 'live', now: t2 });
      expect(db.listClusterInputs()).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('aligns cluster user_state with Jira status on sync and updates on status change unless manually overridden', async () => {
    expect(mapJiraStatusToUserState('In Progress')).toBe('in_progress');
    expect(mapJiraStatusToUserState('Done')).toBe('done');
    expect(mapJiraStatusToUserState('Resolved', 'Done')).toBe('done');
    expect(mapJiraStatusToUserState('New')).toBe('active');
    expect(mapJiraStatusToUserState('In Review')).toBe('active');

    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    let jiraStatus = 'In Progress';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('watcher')) {
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      if (url.includes('jira.schwarz/rest/api/2/search')) {
        return new Response(
          JSON.stringify({
            issues: [
              {
                key: 'SCOWFM-777',
                fields: {
                  summary: 'Sync state test ticket',
                  status: { name: jiraStatus },
                  issuetype: { name: 'Story', subtask: false },
                  updated: '2026-12-09T10:00:00.000Z',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const cfg = db.getConnectorConfig();
      db.saveConnectorConfig({
        ...cfg,
        mode: 'live',
        outlookCdpUrl: '',
        outlookProfileDir: path.join(os.tmpdir(), 'todaybrief-nonexistent-owa-profile'),
      });

      await runIncrementalSync(db, { modeOverride: 'live' });
      let cluster = db.listClusterInputs().find((c) => c.cluster_key === 'jira:SCOWFM-777');
      expect(cluster?.user_state).toBe('in_progress');

      // Jira moves to Done -> sync updates cluster automatically
      jiraStatus = 'Done';
      await runIncrementalSync(db, { modeOverride: 'live' });
      cluster = db.listClusterInputs().find((c) => c.cluster_key === 'jira:SCOWFM-777');
      expect(cluster?.user_state).toBe('done');

      // Manual override -> preserved across subsequent Jira syncs
      expect(db.updateClusterUserState('jira:SCOWFM-777', 'snoozed', '2026-12-10T10:00:00.000Z')).toBe(true);
      jiraStatus = 'In Progress';
      await runIncrementalSync(db, { modeOverride: 'live' });
      cluster = db.listClusterInputs().find((c) => c.cluster_key === 'jira:SCOWFM-777');
      expect(cluster?.user_state).toBe('snoozed');
    } finally {
      delete process.env.JIRA_API_TOKEN;
      db.close();
    }
  });

  it('resolveBriefSprintName prefers open current-window sprint over Done/expired sprint', () => {
    const now = new Date('2026-12-10T06:49:51.000Z');
    const { clusters } = scoreAndBucketClusters(
      [
        {
          cluster_key: 'jira:SCOWFM-36382',
          user_state: 'active',
          snoozed_until: null,
          events: [],
          items: [
            {
              id: 'jira-scowfm-36382',
              canonical_key: 'jira:SCOWFM-36382',
              cluster_key: 'jira:SCOWFM-36382',
              source: 'jira',
              type: 'issue',
              title: 'Done Sprint 45 item',
              url: 'https://jira.schwarz/browse/SCOWFM-36382',
              status: 'Done',
              priority_label: 'Medium',
              role: 'assignee',
              due_date: null,
              updated_at: '2026-12-09T09:00:00.000Z',
              last_actor: null,
              raw_metadata_json: JSON.stringify({
                sprint: 'BSD Stream - Sprint 45',
                sprintState: 'ACTIVE',
                sprintActive: true,
                sprintEndDate: '2026-12-09T09:36:00.000+01:00',
              }),
              user_state: 'active',
              snoozed_until: null,
            },
          ],
        },
        {
          cluster_key: 'jira:SCOWFM-36665',
          user_state: 'in_progress',
          snoozed_until: null,
          events: [],
          items: [
            {
              id: 'jira-scowfm-36665',
              canonical_key: 'jira:SCOWFM-36665',
              cluster_key: 'jira:SCOWFM-36665',
              source: 'jira',
              type: 'issue',
              title: 'Open Sprint 46 item',
              url: 'https://jira.schwarz/browse/SCOWFM-36665',
              status: 'In Progress',
              priority_label: 'Medium',
              role: 'assignee',
              due_date: null,
              updated_at: '2026-12-10T06:00:00.000Z',
              last_actor: null,
              raw_metadata_json: JSON.stringify({
                sprint: 'BSD Stream - Sprint 46',
                sprintState: 'FUTURE',
                sprintActive: true,
                sprintEndDate: '2027-01-06T11:26:00.000+01:00',
              }),
              user_state: 'in_progress',
              snoozed_until: null,
            },
          ],
        },
      ],
      now,
    );

    expect(
      resolveBriefSprintName(clusters, 'Sprint 42 — Core Telemetry & Reviews', 'live', now),
    ).toBe('BSD Stream - Sprint 46');
  });

  it('reconciles live snapshot by pruning stale items on healthy sync and preserving items on degraded sync', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    let jiraResponseMode: 'both' | 'only_new' | 'error' = 'both';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('watcher')) {
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      if (url.includes('jira.schwarz/rest/api/2/search')) {
        if (jiraResponseMode === 'error') {
          return new Response('Service Unavailable', { status: 503 });
        }
        const issues =
          jiraResponseMode === 'both'
            ? [
                {
                  key: 'SCOWFM-100',
                  fields: {
                    summary: 'Old Sprint 45 ticket',
                    status: { name: 'In Progress' },
                    updated: '2026-12-09T10:00:00.000Z',
                  },
                },
                {
                  key: 'SCOWFM-200',
                  fields: {
                    summary: 'Current Sprint 46 ticket',
                    status: { name: 'In Progress' },
                    updated: '2026-12-10T06:00:00.000Z',
                  },
                },
              ]
            : [
                {
                  key: 'SCOWFM-200',
                  fields: {
                    summary: 'Current Sprint 46 ticket',
                    status: { name: 'In Progress' },
                    updated: '2026-12-10T06:00:00.000Z',
                  },
                },
              ];
        return new Response(JSON.stringify({ issues }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const cfg = db.getConnectorConfig();
      db.saveConnectorConfig({
        ...cfg,
        mode: 'live',
        outlookCdpUrl: '',
        outlookProfileDir: path.join(os.tmpdir(), 'todaybrief-nonexistent-owa-profile'),
      });

      await runIncrementalSync(db, { modeOverride: 'live' });
      expect(db.listClusterInputs().map((c) => c.cluster_key).sort()).toEqual([
        'jira:SCOWFM-100',
        'jira:SCOWFM-200',
      ]);

      // Healthy sync that drops SCOWFM-100 prunes it and its cluster
      jiraResponseMode = 'only_new';
      await runIncrementalSync(db, { modeOverride: 'live' });
      expect(db.listClusterInputs().map((c) => c.cluster_key)).toEqual(['jira:SCOWFM-200']);

      // Degraded sync does NOT prune SCOWFM-200
      jiraResponseMode = 'error';
      const degradedReport = await runIncrementalSync(db, { modeOverride: 'live' });
      expect(degradedReport.sources.find((s) => s.source === 'jira')?.status).toBe('degraded');
      expect(db.listClusterInputs().map((c) => c.cluster_key)).toEqual(['jira:SCOWFM-200']);
    } finally {
      delete process.env.JIRA_API_TOKEN;
      db.close();
    }
  });

  it('proxies Jira attachments with Bearer auth, rejects invalid paths, and disables inline SVG', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/secure/attachment/7347763/Mockup.png')) {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.includes('/secure/attachment/999/evil.svg')) {
        return new Response('<svg></svg>', {
          status: 200,
          headers: { 'Content-Type': 'image/svg+xml' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });

      const okRes = await app.request('/api/jira/attachment/7347763/Mockup.png');
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('content-type')).toBe('image/png');
      expect(okRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(okRes.headers.get('content-disposition')).toBeNull();
      expect(new Uint8Array(await okRes.arrayBuffer())).toEqual(pngBytes);

      const svgRes = await app.request('/api/jira/attachment/999/evil.svg');
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get('content-disposition')).toContain('attachment');

      const badIdRes = await app.request('/api/jira/attachment/abc/Mockup.png');
      expect(badIdRes.status).toBe(400);

      const traversalRes = await app.request('/api/jira/attachment/7347763/..%2Fsecret.txt');
      expect(traversalRes.status).toBe(400);
    } finally {
      delete process.env.JIRA_API_TOKEN;
      db.close();
    }
  });

  it('deduplicates concurrent attachment fetches, caches results, falls back to /rest/api/2/attachment/:id, and serves Range 206', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    let upstreamCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      upstreamCount += 1;
      if (url.includes('/secure/attachment/888/actual.png')) {
        return new Response('Not Found', { status: 404 });
      }
      if (url.endsWith('/rest/api/2/attachment/888')) {
        return new Response(
          JSON.stringify({
            content: 'https://jira.schwarz/secure/attachment/888/888_actual.png',
            mimeType: 'image/png',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/secure/attachment/888/888_actual.png')) {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.includes('/secure/attachment/555/cached.png')) {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });

      // Concurrent + repeat request hits upstream only once
      const [r1, r2] = await Promise.all([
        app.request('/api/jira/attachment/555/cached.png'),
        app.request('/api/jira/attachment/555/cached.png'),
      ]);
      const r3 = await app.request('/api/jira/attachment/555/cached.png');
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(200);
      expect(upstreamCount).toBe(1);

      // Range 206 request served from cache
      const rangeRes = await app.request('/api/jira/attachment/555/cached.png', {
        headers: { Range: 'bytes=0-3' },
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('content-range')).toBe('bytes 0-3/8');
      expect(new Uint8Array(await rangeRes.arrayBuffer())).toEqual(pngBytes.slice(0, 4));
      expect(upstreamCount).toBe(1);

      // Fallback via /rest/api/2/attachment/888 when direct filename URL returns 404
      const fallbackRes = await app.request('/api/jira/attachment/888/actual.png');
      expect(fallbackRes.status).toBe(200);
      expect(new Uint8Array(await fallbackRes.arrayBuffer())).toEqual(pngBytes);
    } finally {
      delete process.env.JIRA_API_TOKEN;
      db.close();
    }
  });

  it('serves POST /api/bitbucket/pr-comments with valid schema and returns 404 for unknown PR', async () => {
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      await app.request('/api/brief');

      const okRes = await app.request('/api/bitbucket/pr-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cluster_key: 'jira:WFM-1234',
          canonical_key: 'bb:wfm-bsd-client-next#842',
        }),
      });
      expect(okRes.status).toBe(200);
      const parsed = PrCommentsResponseSchema.parse(await okRes.json());
      expect(parsed.pr_id).toBe(842);
      expect(parsed.total_count).toBe(2);
      expect(parsed.open_count).toBe(1);
      expect(parsed.open_only_markdown).toContain('src/auth/pkceRefresh.ts:42');

      const missingRes = await app.request('/api/bitbucket/pr-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cluster_key: 'jira:WFM-1234',
          canonical_key: 'bb:nonexistent#999',
        }),
      });
      expect(missingRes.status).toBe(404);
    } finally {
      db.close();
    }
  });

  it('serves GET/PATCH /api/sync/schedule, advances schedule on POST /api/sync, and validates bounds', async () => {
    const db = new TodayBriefDatabase(':memory:');
    const changes: Array<{ interval_minutes: number; next_sync_at: string | null }> = [];
    try {
      const app = createApp(db, {
        writeBriefFiles: false,
        onSyncScheduleChange: (s) => changes.push(s),
      });

      const getRes = await app.request('/api/sync/schedule');
      expect(getRes.status).toBe(200);
      const initial = SyncScheduleSchema.parse(await getRes.json());
      expect(initial.interval_minutes).toBe(15);
      expect(initial.next_sync_at).not.toBeNull();
      expect(Date.parse(initial.next_sync_at!)).toBeGreaterThan(Date.now());

      const patchRes = await app.request('/api/sync/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval_minutes: 30 }),
      });
      expect(patchRes.status).toBe(200);
      const updated = SyncScheduleSchema.parse(await patchRes.json());
      expect(updated.interval_minutes).toBe(30);
      expect(updated.next_sync_at).not.toBeNull();
      expect(db.getSyncSchedule().interval_minutes).toBe(30);
      expect(changes.at(-1)?.interval_minutes).toBe(30);

      const syncRes = await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(syncRes.status).toBe(200);
      const syncJson = (await syncRes.json()) as { schedule: unknown };
      const afterSync = SyncScheduleSchema.parse(syncJson.schedule);
      expect(afterSync.interval_minutes).toBe(30);
      expect(afterSync.next_sync_at).not.toBeNull();

      const offRes = await app.request('/api/sync/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval_minutes: 0 }),
      });
      expect(offRes.status).toBe(200);
      const offSchedule = SyncScheduleSchema.parse(await offRes.json());
      expect(offSchedule.interval_minutes).toBe(0);
      expect(offSchedule.next_sync_at).toBeNull();

      for (const bad of [-1, 1441, 1.5]) {
        const badRes = await app.request('/api/sync/schedule', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interval_minutes: bad }),
        });
        expect(badRes.status).toBe(400);
      }
    } finally {
      db.close();
    }
  });

  it('SyncScheduler schedules, reschedules, and stops cleanly with fake timers', async () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-11T06:00:00.000Z');
    vi.setSystemTime(baseNow);

    const db = new TodayBriefDatabase(':memory:');
    try {
      let runCount = 0;
      const scheduler = new SyncScheduler(
        db,
        async () => {
          runCount += 1;
        },
        0,
      );

      db.saveSyncSchedule({
        interval_minutes: 10,
        next_sync_at: new Date(baseNow.getTime() + 10 * 60_000).toISOString(),
      });
      scheduler.start();

      // Reschedule to 1 minute
      const oneMinLater = new Date(baseNow.getTime() + 60_000).toISOString();
      db.saveSyncSchedule({ interval_minutes: 1, next_sync_at: oneMinLater });
      scheduler.reschedule({ interval_minutes: 1, next_sync_at: oneMinLater });

      await vi.advanceTimersByTimeAsync(59_000);
      expect(runCount).toBe(0);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(runCount).toBe(1);

      // Next run should be scheduled 1 minute later
      await vi.advanceTimersByTimeAsync(60_000);
      expect(runCount).toBe(2);

      // Stopping prevents further runs
      scheduler.stop();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(runCount).toBe(2);
    } finally {
      vi.useRealTimers();
      db.close();
    }
  });

  it('syncs a single Jira ticket on demand in mock mode, pins it, and rejects invalid IDs', async () => {
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });
      await app.request('/api/brief');

      const badRes = await app.request('/api/sync/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_id: 'invalid-key' }),
      });
      expect(badRes.status).toBe(400);

      const customRes = await app.request('/api/sync/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_id: 'https://jira.schwarz/browse/scowfm-9001' }),
      });
      expect(customRes.status).toBe(200);
      const customJson = (await customRes.json()) as {
        ticket_key: string;
        cluster_key: string;
        pinned_keys: string[];
        brief: unknown;
      };
      expect(customJson.ticket_key).toBe('SCOWFM-9001');
      expect(customJson.cluster_key).toBe('jira:SCOWFM-9001');
      expect(customJson.pinned_keys).toEqual(['SCOWFM-9001']);
      const parsedBrief = TodayBriefSchema.parse(customJson.brief);
      expect(parsedBrief.clusters.some((c) => c.cluster_key === 'jira:SCOWFM-9001')).toBe(true);

      const pinnedRes = await app.request('/api/sync/pinned');
      expect(pinnedRes.status).toBe(200);
      expect((await pinnedRes.json()) as { pinned_keys: string[] }).toEqual({
        pinned_keys: ['SCOWFM-9001'],
      });

      // Survives subsequent mock sync while pinned
      await runIncrementalSync(db, { modeOverride: 'mock' });
      expect(db.listClusterInputs().some((c) => c.cluster_key === 'jira:SCOWFM-9001')).toBe(true);
    } finally {
      db.close();
    }
  });

  it('syncs a single Jira ticket on demand in live mode via GET, preserves across auto-sync while pinned, and prunes after unpin', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const methodsUsed: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      methodsUsed.push((init?.method ?? 'GET').toUpperCase());
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/rest/api/2/issue/SCOWFM-888')) {
        return new Response(
          JSON.stringify({
            key: 'SCOWFM-888',
            fields: {
              summary: 'On-demand live ticket',
              status: { name: 'In Progress' },
              issuetype: { name: 'Story', subtask: false },
              updated: '2026-12-15T03:00:00.000Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/rest/api/2/issue/SCOWFM-404')) {
        return new Response('Not Found', { status: 404 });
      }
      if (url.includes('jira.schwarz/rest/api/2/search')) {
        const parsedUrl = new URL(url);
        const jql = parsedUrl.searchParams.get('jql') ?? '';
        if (jql.includes('SCOWFM-888')) {
          return new Response(
            JSON.stringify({
              issues: [
                {
                  key: 'SCOWFM-888',
                  fields: {
                    summary: 'On-demand live ticket (refreshed)',
                    status: { name: 'In Progress' },
                    issuetype: { name: 'Story', subtask: false },
                    updated: '2026-12-15T03:05:00.000Z',
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const cfg = db.getConnectorConfig();
      db.saveConnectorConfig({
        ...cfg,
        mode: 'live',
        outlookCdpUrl: '',
        outlookProfileDir: path.join(os.tmpdir(), 'todaybrief-nonexistent-owa-profile'),
      });
      const app = createApp(db, { writeBriefFiles: false });

      const missingRes = await app.request('/api/sync/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_id: 'SCOWFM-404' }),
      });
      expect(missingRes.status).toBe(404);

      const okRes = await app.request('/api/sync/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_id: 'SCOWFM-888' }),
      });
      expect(okRes.status).toBe(200);
      expect(methodsUsed.every((m) => m === 'GET')).toBe(true);
      expect(db.listClusterInputs().some((c) => c.cluster_key === 'jira:SCOWFM-888')).toBe(true);

      // Subsequent full live sync retains pinned SCOWFM-888 even when primary JQL returns []
      await runIncrementalSync(db, { modeOverride: 'live' });
      const refreshed = db
        .listClusterInputs()
        .find((c) => c.cluster_key === 'jira:SCOWFM-888');
      expect(refreshed?.items[0]?.title).toBe('On-demand live ticket (refreshed)');

      // Unpinning allows normal live reconciliation to prune it when absent from JQL
      const unpinRes = await app.request('/api/sync/pinned/SCOWFM-888', {
        method: 'DELETE',
      });
      expect(unpinRes.status).toBe(200);
      await runIncrementalSync(db, { modeOverride: 'live' });
      expect(db.listClusterInputs().some((c) => c.cluster_key === 'jira:SCOWFM-888')).toBe(false);
    } finally {
      delete process.env.JIRA_API_TOKEN;
      db.close();
    }
  });

  it('persists local private cluster notes via GET /api/notes and PUT /api/clusters/:key/note', async () => {
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false });

      const emptyRes = await app.request('/api/notes');
      expect(emptyRes.status).toBe(200);
      expect((await emptyRes.json()) as { notes: Record<string, unknown> }).toEqual({
        notes: {},
      });

      const putRes = await app.request(
        `/api/clusters/${encodeURIComponent('jira:WFM-1234')}/note`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: '  Verify token lock in Safari  ' }),
        },
      );
      expect(putRes.status).toBe(200);
      const putJson = (await putRes.json()) as {
        note: { cluster_key: string; content: string } | null;
      };
      expect(putJson.note?.content).toBe('Verify token lock in Safari');

      const listRes = await app.request('/api/notes');
      const listJson = (await listRes.json()) as {
        notes: Record<string, { content: string }>;
      };
      expect(listJson.notes['jira:WFM-1234']?.content).toBe('Verify token lock in Safari');

      // Clearing content deletes the note
      const clearRes = await app.request(
        `/api/clusters/${encodeURIComponent('jira:WFM-1234')}/note`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: '   ' }),
        },
      );
      expect(clearRes.status).toBe(200);
      expect(((await clearRes.json()) as { note: unknown }).note).toBeNull();
      expect(db.getClusterNote('jira:WFM-1234')).toBeNull();

      const tooLongRes = await app.request(
        `/api/clusters/${encodeURIComponent('jira:WFM-1234')}/note`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: 'x'.repeat(8001) }),
        },
      );
      expect(tooLongRes.status).toBe(400);
    } finally {
      db.close();
    }
  });
});
