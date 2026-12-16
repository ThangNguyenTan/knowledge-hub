import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { normalizeJiraIssueKey } from '../shared/canonical.js';
import {
  buildPrCommentsFilename,
  buildPrCommentsMarkdown,
} from '../shared/pr-comments-md.js';
import { filterWorkClusters, parseMetadata } from '../shared/scoring.js';
import {
  AiAskRequestSchema,
  ClusterTriageRequestSchema,
  ConnectorConfigSchema,
  ConnectorProbeRequestSchema,
  EnvUpdateRequestSchema,
  OwaSessionIngestRequestSchema,
  PrCommentsRequestSchema,
  RequirementMdRequestSchema,
  type SyncSchedule,
  SyncRequestSchema,
  SyncTicketRequestSchema,
  UpdateClusterNoteSchema,
  UpdateClusterStateSchema,
  UpdateSyncScheduleSchema,
} from '../shared/types.js';
import {
  askAboutWorkGraph,
  generateClusterTriageBrief,
  generateRequirementMarkdown,
  getAiStatus,
  probeOmniRoute,
} from './ai/omniroute.js';
import { generateTodayBrief } from './brief/generator.js';
import {
  applyEnvUpdates,
  getEnvSetupState,
  syncEnvIntoConnectorConfig,
} from './config/env-manager.js';
import { fetchBitbucketPrComments } from './connectors/bitbucket.js';
import {
  fetchJiraAttachmentContent,
  fetchJiraIssueDetail,
} from './connectors/jira.js';
import { isWorkSignalEmail } from './connectors/outlook.js';
import { parseOutlookSignal } from './connectors/outlook-parser.js';
import {
  buildOwaScannerSnippet,
  DEFAULT_OWA_CACHE_PATH,
  openOwaSignInWindow,
  savePushedOwaSignals,
} from './connectors/owa-session.js';
import { JiraTicketSyncError } from './connectors/jira.js';
import { probeConnector } from './connectors/probe.js';
import {
  advanceSyncScheduleAfterSync,
  resolveSyncSchedule,
  updateSyncScheduleInterval,
} from './connectors/sync-scheduler.js';
import {
  getConnectorDiagnostics,
  runIncrementalSync,
  syncSingleJiraTicket,
  type SyncReport,
} from './connectors/sync-service.js';
import type { TodayBriefDatabase } from './db/database.js';
import type { TodayBrief } from '../shared/types.js';

export interface CreateAppOptions {
  writeBriefFiles?: boolean;
  dataDir?: string;
  envFilePath?: string;
  owaCachePath?: string;
  serveStaticDist?: boolean;
  onSyncScheduleChange?: (schedule: SyncSchedule) => void;
}

export function createApp(db: TodayBriefDatabase, options: CreateAppOptions = {}): Hono {
  const app = new Hono();
  const writeFiles = options.writeBriefFiles ?? true;
  const envFilePath = options.envFilePath ?? path.resolve('.env');
  const owaCachePath = options.owaCachePath ?? DEFAULT_OWA_CACHE_PATH;
  let activeDefaultSync: Promise<{
    report: SyncReport;
    brief: TodayBrief;
    schedule: SyncSchedule;
  }> | null = null;

  async function ensureSeededInMockMode(): Promise<void> {
    const config = db.getConnectorConfig();
    if (db.isEmpty() && config.mode === 'mock') {
      await runIncrementalSync(db, { modeOverride: 'mock' });
    }
  }

  app.get('/api/health', (c) => {
    return c.json({ ok: true, service: 'todaybrief', timestamp: new Date().toISOString() });
  });

  app.get('/api/brief', async (c) => {
    await ensureSeededInMockMode();
    const jsonPath = path.resolve(options.dataDir ?? 'data', 'today_brief.json');
    const shouldWrite = writeFiles && !fs.existsSync(jsonPath);
    const brief = await generateTodayBrief(db, { writeFiles: shouldWrite, dataDir: options.dataDir });
    return c.json(brief);
  });

  app.get('/api/clusters', async (c) => {
    await ensureSeededInMockMode();
    const tab = c.req.query('tab') ?? 'all';
    const q = c.req.query('q') ?? '';
    const brief = await generateTodayBrief(db, { writeFiles: false });
    const filtered = filterWorkClusters(brief, tab, q);
    return c.json({ clusters: filtered, total: filtered.length });
  });

  app.get('/api/clusters/:clusterKey', async (c) => {
    const clusterKey = decodeURIComponent(c.req.param('clusterKey'));
    const brief = await generateTodayBrief(db, { writeFiles: false });
    const found = brief.clusters.find((cl) => cl.cluster_key === clusterKey);
    if (!found) {
      return c.json({ error: `Cluster not found: ${clusterKey}` }, 404);
    }
    return c.json(found);
  });

  app.patch('/api/clusters/:clusterKey/state', async (c) => {
    const clusterKey = decodeURIComponent(c.req.param('clusterKey'));
    const rawBody: unknown = await c.req.json();
    const parsed = UpdateClusterStateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid state payload', issues: parsed.error.issues }, 400);
    }

    const updated = db.updateClusterUserState(
      clusterKey,
      parsed.data.user_state,
      parsed.data.snoozed_until ?? null,
    );
    if (!updated) {
      return c.json({ error: `Cluster not found: ${clusterKey}` }, 404);
    }

    const brief = await generateTodayBrief(db, { writeFiles, dataDir: options.dataDir });
    return c.json(brief);
  });

  app.get('/api/notes', (c) => {
    return c.json({ notes: db.getAllClusterNotes() });
  });

  app.put('/api/clusters/:clusterKey/note', async (c) => {
    const clusterKey = decodeURIComponent(c.req.param('clusterKey'));
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }
    const parsed = UpdateClusterNoteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid note payload', issues: parsed.error.issues }, 400);
    }
    const note = db.saveClusterNote(clusterKey, parsed.data.content);
    return c.json({ cluster_key: clusterKey, note });
  });

  app.post('/api/sync', async (c) => {
    let modeOverride: 'mock' | 'live' | undefined;
    let clearBeforeSync = false;
    try {
      const rawBody: unknown = await c.req.json();
      const parsed = SyncRequestSchema.safeParse(rawBody);
      if (parsed.success) {
        modeOverride = parsed.data.mode;
        clearBeforeSync = parsed.data.clearBeforeSync === true;
      }
    } catch {
      // Empty body is valid
    }

    const executeSync = async (): Promise<{
      report: SyncReport;
      brief: TodayBrief;
      schedule: SyncSchedule;
    }> => {
      const report = await runIncrementalSync(db, { modeOverride, clearBeforeSync });
      const brief = await generateTodayBrief(db, { writeFiles, dataDir: options.dataDir });
      const schedule = advanceSyncScheduleAfterSync(db);
      options.onSyncScheduleChange?.(schedule);
      return { report, brief, schedule };
    };

    if (!modeOverride && !clearBeforeSync) {
      if (!activeDefaultSync) {
        activeDefaultSync = executeSync().finally(() => {
          activeDefaultSync = null;
        });
      }
      const result = await activeDefaultSync;
      return c.json(result);
    }

    const result = await executeSync();
    return c.json(result);
  });

  app.get('/api/sync/schedule', (c) => {
    return c.json(resolveSyncSchedule(db));
  });

  app.patch('/api/sync/schedule', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = UpdateSyncScheduleSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid sync schedule payload', issues: parsed.error.issues }, 400);
    }
    const schedule = updateSyncScheduleInterval(db, parsed.data.interval_minutes);
    options.onSyncScheduleChange?.(schedule);
    return c.json(schedule);
  });

  app.post('/api/sync/ticket', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }
    const parsed = SyncTicketRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Enter a valid Jira ticket ID (e.g. SCOWFM-1234).' }, 400);
    }

    try {
      const result = await syncSingleJiraTicket(db, parsed.data.ticket_id);
      const brief = await generateTodayBrief(db, { writeFiles, dataDir: options.dataDir });
      return c.json({ ...result, brief });
    } catch (err) {
      if (err instanceof JiraTicketSyncError) {
        const status =
          err.statusCode === 400
            ? 400
            : err.statusCode === 403
              ? 403
              : err.statusCode === 404
                ? 404
                : 502;
        return c.json({ error: err.message }, status);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to sync Jira ticket' },
        502,
      );
    }
  });

  app.get('/api/sync/pinned', (c) => {
    return c.json({ pinned_keys: db.getPinnedJiraKeys() });
  });

  app.delete('/api/sync/pinned/:ticketKey', (c) => {
    const rawKey = decodeURIComponent(c.req.param('ticketKey'));
    const normalized = normalizeJiraIssueKey(rawKey);
    if (!normalized) {
      return c.json({ error: `Invalid Jira ticket ID: ${rawKey}` }, 400);
    }
    const pinned_keys = db.removePinnedJiraKey(normalized);
    return c.json({ pinned_keys });
  });

  app.post('/api/seed/reset', async (c) => {
    db.resetAllData();
    const current = db.getConnectorConfig();
    if (current.mode !== 'mock') {
      db.saveConnectorConfig({ ...current, mode: 'mock' });
    }
    const report = await runIncrementalSync(db, { modeOverride: 'mock' });
    const brief = await generateTodayBrief(db, { writeFiles, dataDir: options.dataDir });
    return c.json({ report, brief });
  });

  app.get('/api/connectors', (c) => {
    const config = db.getConnectorConfig();
    const diagnostics = getConnectorDiagnostics(db, config);
    return c.json({ config, diagnostics });
  });

  app.patch('/api/connectors/config', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = ConnectorConfigSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid connector config', issues: parsed.error.issues }, 400);
    }
    db.saveConnectorConfig(parsed.data);
    const diagnostics = getConnectorDiagnostics(db, parsed.data);
    return c.json({ config: parsed.data, diagnostics });
  });

  app.get('/api/setup/env', (c) => {
    const config = db.getConnectorConfig();
    return c.json(getEnvSetupState(envFilePath, config));
  });

  app.post('/api/setup/env', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = EnvUpdateRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid env update payload', issues: parsed.error.issues }, 400);
    }

    try {
      const { appliedKeys } = applyEnvUpdates(parsed.data.updates, envFilePath);
      const currentConfig = db.getConnectorConfig();
      const nextConfig = syncEnvIntoConnectorConfig(currentConfig, parsed.data.updates);
      db.saveConnectorConfig(nextConfig);

      const setup = getEnvSetupState(envFilePath, nextConfig);
      const diagnostics = getConnectorDiagnostics(db, nextConfig);
      return c.json({
        applied_keys: appliedKeys,
        setup,
        config: nextConfig,
        diagnostics,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to update .env' },
        400,
      );
    }
  });

  app.post('/api/connectors/test', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = ConnectorProbeRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid probe payload', issues: parsed.error.issues }, 400);
    }
    const result = await probeConnector(parsed.data.source, db.getConnectorConfig());
    return c.json(result);
  });

  app.options('/api/outlook/ingest-session', (c) => {
    const origin = c.req.header('origin') ?? '*';
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type');
    return c.body(null, 204);
  });

  app.post('/api/outlook/ingest-session', async (c) => {
    const origin = c.req.header('origin') ?? '*';
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type');

    const rawBody: unknown = await c.req.json();
    const parsed = OwaSessionIngestRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid OWA session payload', issues: parsed.error.issues }, 400);
    }

    const config = db.getConnectorConfig();
    savePushedOwaSignals(parsed.data.emails, owaCachePath);
    const workEmails = parsed.data.emails.filter(isWorkSignalEmail);

    let eventsInserted = 0;
    let eventsDeduplicated = 0;
    for (const email of workEmails) {
      const signal = parseOutlookSignal(email, config.outlookWebmailUrl);
      db.upsertClusterPreservingUserState(signal.clusterKey, signal.occurredAt);
      if (signal.workItem) {
        db.upsertWorkItemPreservingUserState(signal.workItem);
      }
      if (db.insertSourceEventDedup(signal.event)) {
        eventsInserted += 1;
      } else {
        eventsDeduplicated += 1;
      }
    }

    const nowIso = new Date().toISOString();
    db.upsertSyncState({
      source: 'outlook',
      last_synced_at: nowIso,
      cursor: nowIso,
      status: 'ok',
      items_count: workEmails.length,
      detail: `Ingested ${workEmails.length} work signal(s) from active OWA tab`,
    });

    const brief = await generateTodayBrief(db, { writeFiles, dataDir: options.dataDir });
    return c.json({
      received: parsed.data.emails.length,
      matched_work_signals: workEmails.length,
      events_inserted: eventsInserted,
      events_deduplicated: eventsDeduplicated,
      brief,
    });
  });

  app.post('/api/outlook/owa-login', async (c) => {
    const config = db.getConnectorConfig();
    try {
      const result = await openOwaSignInWindow(
        config.outlookWebmailUrl,
        config.outlookProfileDir,
      );
      return c.json(result);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to open OWA browser window' },
        500,
      );
    }
  });

  app.get('/api/outlook/scanner-snippet', (c) => {
    let apiOrigin = `http://localhost:${process.env.PORT || '4811'}`;
    try {
      apiOrigin = new URL(c.req.url).origin;
    } catch {
      // Fallback to default API origin
    }
    return c.json(buildOwaScannerSnippet(apiOrigin));
  });

  app.get('/api/ai/status', (c) => {
    return c.json(getAiStatus(db));
  });

  app.post('/api/ai/test', async (c) => {
    const result = await probeOmniRoute();
    return c.json(result);
  });

  app.post('/api/ai/synthesize-brief', async (c) => {
    await ensureSeededInMockMode();
    const brief = await generateTodayBrief(db, {
      writeFiles,
      dataDir: options.dataDir,
      synthesizeWithAi: true,
    });
    return c.json({ brief, status: getAiStatus(db) });
  });

  app.post('/api/ai/cluster-brief', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = ClusterTriageRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid cluster triage payload', issues: parsed.error.issues }, 400);
    }

    const brief = await generateTodayBrief(db, { writeFiles: false });
    const cluster = brief.clusters.find((cl) => cl.cluster_key === parsed.data.cluster_key);
    if (!cluster) {
      return c.json({ error: `Cluster not found: ${parsed.data.cluster_key}` }, 404);
    }

    try {
      const triage = await generateClusterTriageBrief(db, cluster);
      return c.json({ triage, status: getAiStatus(db) });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'AI cluster triage failed' },
        502,
      );
    }
  });

  app.post('/api/ai/ask', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = AiAskRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid question payload', issues: parsed.error.issues }, 400);
    }

    await ensureSeededInMockMode();
    const brief = await generateTodayBrief(db, { writeFiles: false });
    try {
      const response = await askAboutWorkGraph(
        db,
        brief,
        parsed.data.question,
        parsed.data.history ?? [],
      );
      return c.json({ response, status: getAiStatus(db) });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'AI query failed' },
        502,
      );
    }
  });

  app.post('/api/ai/requirement-md', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = RequirementMdRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid requirement-md payload', issues: parsed.error.issues }, 400);
    }

    await ensureSeededInMockMode();
    const brief = await generateTodayBrief(db, { writeFiles: false });
    const cluster = brief.clusters.find((cl) => cl.cluster_key === parsed.data.cluster_key);
    if (!cluster) {
      return c.json({ error: `Cluster not found: ${parsed.data.cluster_key}` }, 404);
    }

    const primaryJira = cluster.items.find((i) => i.source === 'jira');
    const jiraKeyMatch = primaryJira?.canonical_key.startsWith('jira:')
      ? primaryJira.canonical_key.slice('jira:'.length)
      : null;
    const issueKey =
      jiraKeyMatch ??
      (cluster.cluster_key.startsWith('jira:') ? cluster.display_id : null);

    const detail = issueKey
      ? await fetchJiraIssueDetail(issueKey, db.getConnectorConfig())
      : null;

    const requirement = await generateRequirementMarkdown(db, cluster, detail, {
      useAi: parsed.data.use_ai === true,
    });
    return c.json({ requirement, status: getAiStatus(db) });
  });

  app.post('/api/bitbucket/pr-comments', async (c) => {
    const rawBody: unknown = await c.req.json();
    const parsed = PrCommentsRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid PR comments payload', issues: parsed.error.issues }, 400);
    }

    await ensureSeededInMockMode();
    const brief = await generateTodayBrief(db, { writeFiles: false });
    const cluster = brief.clusters.find((cl) => cl.cluster_key === parsed.data.cluster_key);
    const prItem = cluster?.items.find(
      (i) => i.canonical_key === parsed.data.canonical_key && i.source === 'bitbucket',
    );
    if (!cluster || !prItem) {
      return c.json({ error: `PR not found: ${parsed.data.canonical_key}` }, 404);
    }

    const config = db.getConnectorConfig();
    const meta = parseMetadata(prItem.raw_metadata_json);
    const keyMatch = prItem.canonical_key.match(/^bb:([^#]+)#(\d+)$/);
    const urlMatch = prItem.url.match(
      /\/projects\/([^/]+)\/repos\/([^/]+)\/pull-requests\/(\d+)/i,
    );

    const repoSlug = meta.repoSlug ?? urlMatch?.[2] ?? keyMatch?.[1] ?? 'repo';
    const prId = meta.prId ?? Number(urlMatch?.[3] ?? keyMatch?.[2] ?? 0);
    if (!Number.isFinite(prId) || prId <= 0) {
      return c.json({ error: `Invalid PR identifier: ${prItem.canonical_key}` }, 400);
    }

    const projectKey =
      meta.projectKey ??
      (urlMatch?.[1] ? decodeURIComponent(urlMatch[1]) : config.bitbucketWorkspace || 'WFM');

    try {
      const threads = await fetchBitbucketPrComments({
        projectKey,
        repoSlug,
        prId,
        prUrl: prItem.url,
        config,
      });

      const openCount = threads.filter((t) => !t.resolved).length;
      const markdown = buildPrCommentsMarkdown({
        prId,
        repoSlug,
        title: prItem.title,
        url: prItem.url,
        sourceBranch: meta.sourceBranch ?? null,
        targetBranch: meta.targetBranch ?? null,
        threads,
        openOnly: false,
      });
      const openOnlyMarkdown = buildPrCommentsMarkdown({
        prId,
        repoSlug,
        title: prItem.title,
        url: prItem.url,
        sourceBranch: meta.sourceBranch ?? null,
        targetBranch: meta.targetBranch ?? null,
        threads,
        openOnly: true,
      });

      return c.json({
        canonical_key: prItem.canonical_key,
        pr_id: prId,
        repo_slug: repoSlug,
        project_key: projectKey,
        title: prItem.title,
        url: prItem.url,
        source_branch: meta.sourceBranch ?? null,
        target_branch: meta.targetBranch ?? null,
        filename: buildPrCommentsFilename(repoSlug, prId),
        total_count: threads.length,
        open_count: openCount,
        threads,
        markdown,
        open_only_markdown: openOnlyMarkdown,
        fetched_at: new Date().toISOString(),
      });
    } catch (err) {
      return c.json(
        {
          error: err instanceof Error ? err.message : 'Failed to fetch PR comments from Bitbucket',
        },
        502,
      );
    }
  });

  app.get('/api/jira/attachment/:id/:filename', async (c) => {
    const id = c.req.param('id');
    const rawFilename = c.req.param('filename');
    let filename = rawFilename;
    try {
      filename = decodeURIComponent(rawFilename);
    } catch {
      return c.json({ error: 'Invalid attachment filename' }, 400);
    }

    if (
      !/^\d+$/.test(id) ||
      !filename ||
      filename.includes('/') ||
      filename.includes('\\') ||
      filename.includes('..') ||
      filename.includes('\0')
    ) {
      return c.json({ error: 'Invalid attachment path' }, 400);
    }

    const result = await fetchJiraAttachmentContent(id, filename, db.getConnectorConfig());
    if (!result) {
      return c.json({ error: 'Attachment not found or unavailable' }, 404);
    }

    const total = result.bytes.byteLength;
    c.header('Content-Type', result.contentType);
    c.header('Accept-Ranges', 'bytes');
    c.header('Cache-Control', 'private, max-age=3600');
    c.header('X-Content-Type-Options', 'nosniff');
    if (!result.isSafeInline) {
      const safeName = filename.replace(/["\r\n]/g, '_');
      c.header('Content-Disposition', `attachment; filename="${safeName}"`);
    }

    const rangeHeader = c.req.header('range');
    if (rangeHeader && total > 0) {
      const rangeMatch = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
      if (rangeMatch && (rangeMatch[1] || rangeMatch[2])) {
        let start = rangeMatch[1] ? Number(rangeMatch[1]) : 0;
        let end = rangeMatch[2] ? Number(rangeMatch[2]) : total - 1;
        if (!rangeMatch[1] && rangeMatch[2]) {
          const suffixLen = Number(rangeMatch[2]);
          start = Math.max(0, total - suffixLen);
          end = total - 1;
        }
        if (start >= total || start > end || start < 0) {
          c.header('Content-Range', `bytes */${total}`);
          return c.body(null, 416);
        }
        end = Math.min(end, total - 1);
        const chunk = result.bytes.slice(start, end + 1);
        c.header('Content-Range', `bytes ${start}-${end}/${total}`);
        c.header('Content-Length', String(chunk.byteLength));
        return c.body(chunk.buffer as ArrayBuffer, 206);
      }
    }

    c.header('Content-Length', String(total));
    const copy = result.bytes.slice();
    return c.body(copy.buffer as ArrayBuffer, 200);
  });

  if (options.serveStaticDist) {
    app.use('/*', serveStatic({ root: './dist' }));
    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'Not found' }, 404);
      }
      const indexPath = path.resolve('dist/index.html');
      if (fs.existsSync(indexPath)) {
        return c.html(fs.readFileSync(indexPath, 'utf8'));
      }
      return c.text('TodayBrief UI not built. Run npm run build.', 503);
    });
  }

  return app;
}
