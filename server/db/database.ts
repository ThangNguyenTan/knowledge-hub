import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  type AiUsageSummary,
  type ClusterNote,
  type ConnectorConfig,
  ConnectorConfigSchema,
  MAX_SYNC_INTERVAL_MINUTES,
  PinnedJiraKeysSchema,
  type Role,
  type Source,
  type SourceEvent,
  type SyncSchedule,
  SyncScheduleSchema,
  type UserState,
  type WorkItem,
} from '../../shared/types.js';

export interface ClusterNoteRecord {
  content: string;
  updated_at: string;
}

export interface AiBriefCacheRecord {
  signature: string;
  model: string;
  summary: string | null;
  rationales: Record<string, string>;
}

export interface AiUsageEntry {
  id: string;
  created_at: string;
  provider: string;
  model: string;
  feature: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  latency_ms: number;
  ok: boolean;
}
import type { ClusterInput } from '../../shared/scoring.js';

export interface SyncStateRecord {
  source: Source;
  last_synced_at: string | null;
  cursor: string | null;
  status: 'ok' | 'degraded' | 'unconfigured';
  items_count: number;
  detail: string;
}

function toPlainRow<T extends object>(row: unknown): T {
  return Object.assign({}, row) as T;
}

export function getDefaultSyncIntervalMinutes(): number {
  const raw = process.env.TODAYBRIEF_AUTO_SYNC_MINUTES;
  if (raw === undefined || raw.trim() === '') {
    return 15;
  }
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_SYNC_INTERVAL_MINUTES) {
    return Math.round(parsed);
  }
  return 15;
}

export function getDefaultConnectorConfig(): ConnectorConfig {
  const reposRaw = process.env.BITBUCKET_REPOS ?? '';
  const outlookModeRaw = process.env.OUTLOOK_MODE;
  const outlookMode =
    outlookModeRaw === 'ews' ||
    outlookModeRaw === 'eml' ||
    outlookModeRaw === 'imap' ||
    outlookModeRaw === 'graph'
      ? outlookModeRaw
      : 'owa_session';

  return {
    mode: process.env.TODAYBRIEF_MODE === 'live' ? 'live' : 'mock',
    sprintName: 'Sprint 42 — Core Telemetry & Reviews',
    jiraProvider: process.env.JIRA_PROVIDER === 'cloud' ? 'cloud' : 'datacenter',
    jiraBaseUrl: process.env.JIRA_BASE_URL || 'https://jira.schwarz',
    jiraJql:
      process.env.JIRA_JQL ||
      'assignee = currentUser() AND statusCategory != Done ORDER BY priority DESC, updated DESC',
    bitbucketProvider:
      process.env.BITBUCKET_PROVIDER === 'cloud' ? 'cloud' : 'datacenter',
    bitbucketBaseUrl: process.env.BITBUCKET_BASE_URL || 'https://bitbucket.mgm-tp.com',
    bitbucketWorkspace:
      process.env.BITBUCKET_PROJECT || process.env.BITBUCKET_WORKSPACE || 'WFM',
    bitbucketRepos: reposRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    outlookMode,
    outlookWebmailUrl:
      process.env.OUTLOOK_WEBMAIL_URL || 'https://webmail.mgm-tp.com/owa/#path=/mail',
    outlookEwsUrl:
      process.env.OUTLOOK_EWS_URL || 'https://webmail.mgm-tp.com/EWS/Exchange.asmx',
    outlookCdpUrl: process.env.OUTLOOK_CDP_URL || '',
    outlookProfileDir: process.env.OUTLOOK_PROFILE_DIR || 'data/owa-profile',
    outlookFolderId: process.env.OUTLOOK_FOLDER_ID || 'inbox',
    outlookEmlDir: process.env.OUTLOOK_EML_DIR || '',
  };
}

export class TodayBriefDatabase {
  public readonly db: DatabaseSync;

  constructor(dbPath: string = process.env.TODAYBRIEF_DB_PATH || 'data/todaybrief.db') {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(dbPath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS work_clusters (
        cluster_key TEXT PRIMARY KEY,
        user_state TEXT NOT NULL DEFAULT 'active',
        user_state_source TEXT NOT NULL DEFAULT 'sync',
        snoozed_until TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS work_items (
        id TEXT PRIMARY KEY,
        canonical_key TEXT NOT NULL UNIQUE,
        cluster_key TEXT NOT NULL,
        source TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        status TEXT NOT NULL,
        priority_label TEXT,
        role TEXT NOT NULL,
        due_date TEXT,
        updated_at TEXT NOT NULL,
        last_actor TEXT,
        raw_metadata_json TEXT NOT NULL,
        user_state TEXT NOT NULL DEFAULT 'active',
        snoozed_until TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_work_items_cluster_key ON work_items(cluster_key);

      CREATE TABLE IF NOT EXISTS source_events (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        canonical_key TEXT NOT NULL,
        cluster_key TEXT NOT NULL,
        source TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        summary TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        url TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        raw_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_source_events_cluster_key ON source_events(cluster_key);

      CREATE TABLE IF NOT EXISTS sync_state (
        source TEXT PRIMARY KEY,
        last_synced_at TEXT,
        cursor TEXT,
        status TEXT NOT NULL DEFAULT 'ok',
        items_count INTEGER NOT NULL DEFAULT 0,
        detail TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_usage_log (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        feature TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        ok INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS cluster_notes (
        cluster_key TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const clusterCols = this.db
      .prepare('PRAGMA table_info(work_clusters)')
      .all()
      .map((r) => toPlainRow<{ name: string }>(r).name);
    if (!clusterCols.includes('user_state_source')) {
      this.db.exec(
        "ALTER TABLE work_clusters ADD COLUMN user_state_source TEXT NOT NULL DEFAULT 'sync';",
      );
    }
  }

  public isEmpty(): boolean {
    const row = this.db
      .prepare('SELECT COUNT(*) as cnt FROM work_items')
      .get() as { cnt: number } | undefined;
    return !row || row.cnt === 0;
  }

  /**
   * Executes a synchronous callback inside a single atomic SQLite transaction.
   */
  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors if transaction was already closed
      }
      throw err;
    }
  }

  public upsertClusterPreservingUserState(
    clusterKey: string,
    updatedAt: string,
    syncedUserState?: UserState,
  ): void {
    const existing = this.db
      .prepare('SELECT cluster_key, user_state_source FROM work_clusters WHERE cluster_key = ?')
      .get(clusterKey) as
      | { cluster_key: string; user_state_source?: string }
      | undefined;

    if (!existing) {
      this.db
        .prepare(
          "INSERT INTO work_clusters (cluster_key, user_state, user_state_source, snoozed_until, updated_at) VALUES (?, ?, 'sync', NULL, ?)",
        )
        .run(clusterKey, syncedUserState ?? 'active', updatedAt);
    } else if (syncedUserState && existing.user_state_source !== 'manual') {
      this.db
        .prepare(
          'UPDATE work_clusters SET user_state = ?, snoozed_until = NULL, updated_at = ? WHERE cluster_key = ?',
        )
        .run(syncedUserState, updatedAt, clusterKey);
      this.db
        .prepare(
          'UPDATE work_items SET user_state = ?, snoozed_until = NULL WHERE cluster_key = ?',
        )
        .run(syncedUserState, clusterKey);
    } else {
      this.db
        .prepare('UPDATE work_clusters SET updated_at = ? WHERE cluster_key = ?')
        .run(updatedAt, clusterKey);
    }
  }

  public upsertWorkItemPreservingUserState(item: WorkItem): void {
    const existing = this.db
      .prepare('SELECT user_state, snoozed_until FROM work_items WHERE canonical_key = ?')
      .get(item.canonical_key) as { user_state: string; snoozed_until: string | null } | undefined;

    if (!existing) {
      const clusterRow = this.db
        .prepare('SELECT user_state, snoozed_until FROM work_clusters WHERE cluster_key = ?')
        .get(item.cluster_key) as { user_state: string; snoozed_until: string | null } | undefined;
      const effectiveState = clusterRow?.user_state ?? item.user_state;
      const effectiveSnooze = clusterRow ? clusterRow.snoozed_until : item.snoozed_until;

      this.db
        .prepare(`
          INSERT INTO work_items (
            id, canonical_key, cluster_key, source, type, title, url, status,
            priority_label, role, due_date, updated_at, last_actor,
            raw_metadata_json, user_state, snoozed_until
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          item.id,
          item.canonical_key,
          item.cluster_key,
          item.source,
          item.type,
          item.title,
          item.url,
          item.status,
          item.priority_label,
          item.role,
          item.due_date,
          item.updated_at,
          item.last_actor,
          item.raw_metadata_json,
          effectiveState,
          effectiveSnooze,
        );
    } else {
      this.db
        .prepare(`
          UPDATE work_items SET
            cluster_key = ?,
            source = ?,
            type = ?,
            title = ?,
            url = ?,
            status = ?,
            priority_label = ?,
            role = ?,
            due_date = ?,
            updated_at = ?,
            last_actor = ?,
            raw_metadata_json = ?
          WHERE canonical_key = ?
        `)
        .run(
          item.cluster_key,
          item.source,
          item.type,
          item.title,
          item.url,
          item.status,
          item.priority_label,
          item.role,
          item.due_date,
          item.updated_at,
          item.last_actor,
          item.raw_metadata_json,
          item.canonical_key,
        );
    }
  }

  /**
   * Inserts a source event unless its dedup fingerprint or id already exists.
   * Returns true if inserted, false if deduplicated.
   */
  public insertSourceEventDedup(event: SourceEvent): boolean {
    const existing = this.db
      .prepare('SELECT id FROM source_events WHERE fingerprint = ? OR id = ?')
      .get(event.fingerprint, event.id);
    if (existing) return false;

    const result = this.db
      .prepare(`
        INSERT OR IGNORE INTO source_events (
          id, fingerprint, canonical_key, cluster_key, source,
          event_type, actor, summary, excerpt, url, occurred_at, raw_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        event.id,
        event.fingerprint,
        event.canonical_key,
        event.cluster_key,
        event.source,
        event.event_type,
        event.actor,
        event.summary,
        event.excerpt,
        event.url,
        event.occurred_at,
        event.raw_json,
      );
    return Number(result.changes) > 0;
  }

  public listClusterInputs(): ClusterInput[] {
    const clusterRows = this.db
      .prepare('SELECT cluster_key, user_state, snoozed_until FROM work_clusters')
      .all()
      .map((r) =>
        toPlainRow<{ cluster_key: string; user_state: UserState; snoozed_until: string | null }>(r),
      );

    const itemRows = this.db
      .prepare('SELECT * FROM work_items')
      .all()
      .map((r) => toPlainRow<WorkItem>(r));

    const eventRows = this.db
      .prepare('SELECT * FROM source_events ORDER BY occurred_at DESC')
      .all()
      .map((r) => toPlainRow<SourceEvent>(r));

    const itemsByCluster = new Map<string, WorkItem[]>();
    for (const item of itemRows) {
      const list = itemsByCluster.get(item.cluster_key) ?? [];
      list.push(item);
      itemsByCluster.set(item.cluster_key, list);
    }

    const eventsByCluster = new Map<string, SourceEvent[]>();
    for (const ev of eventRows) {
      const list = eventsByCluster.get(ev.cluster_key) ?? [];
      list.push(ev);
      eventsByCluster.set(ev.cluster_key, list);
    }

    return clusterRows.map((c) => ({
      cluster_key: c.cluster_key,
      user_state: c.user_state,
      snoozed_until: c.snoozed_until,
      items: itemsByCluster.get(c.cluster_key) ?? [],
      events: eventsByCluster.get(c.cluster_key) ?? [],
    }));
  }

  public updateClusterUserState(
    clusterKey: string,
    userState: UserState,
    snoozedUntil: string | null = null,
  ): boolean {
    const existing = this.db
      .prepare('SELECT cluster_key FROM work_clusters WHERE cluster_key = ?')
      .get(clusterKey);
    if (!existing) return false;

    const effectiveSnooze = userState === 'snoozed' ? snoozedUntil : null;
    this.db
      .prepare(
        "UPDATE work_clusters SET user_state = ?, user_state_source = 'manual', snoozed_until = ? WHERE cluster_key = ?",
      )
      .run(userState, effectiveSnooze, clusterKey);

    this.db
      .prepare('UPDATE work_items SET user_state = ?, snoozed_until = ? WHERE cluster_key = ?')
      .run(userState, effectiveSnooze, clusterKey);

    return true;
  }

  public getSyncStates(): SyncStateRecord[] {
    const rows = this.db
      .prepare('SELECT source, last_synced_at, cursor, status, items_count, detail FROM sync_state')
      .all();
    return rows.map((r) => toPlainRow<SyncStateRecord>(r));
  }

  public upsertSyncState(record: SyncStateRecord): void {
    this.db
      .prepare(`
        INSERT INTO sync_state (source, last_synced_at, cursor, status, items_count, detail)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(source) DO UPDATE SET
          last_synced_at = excluded.last_synced_at,
          cursor = excluded.cursor,
          status = excluded.status,
          items_count = excluded.items_count,
          detail = excluded.detail
      `)
      .run(
        record.source,
        record.last_synced_at,
        record.cursor,
        record.status,
        record.items_count,
        record.detail,
      );
  }

  public getConnectorConfig(): ConnectorConfig {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('connector_config') as { value_json: string } | undefined;
    if (!row) {
      return getDefaultConnectorConfig();
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json);
      const validated = ConnectorConfigSchema.safeParse(parsed);
      return validated.success ? validated.data : getDefaultConnectorConfig();
    } catch {
      return getDefaultConnectorConfig();
    }
  }

  public saveConnectorConfig(config: ConnectorConfig): void {
    const validated = ConnectorConfigSchema.parse(config);
    this.db
      .prepare(`
        INSERT INTO app_settings (key, value_json) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `)
      .run('connector_config', JSON.stringify(validated));
  }

  public getSyncSchedule(): SyncSchedule {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('sync_schedule') as { value_json: string } | undefined;
    if (!row) {
      return {
        interval_minutes: getDefaultSyncIntervalMinutes(),
        next_sync_at: null,
      };
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json);
      const validated = SyncScheduleSchema.safeParse(parsed);
      if (validated.success) {
        return validated.data;
      }
    } catch {
      // Fallback to default schedule on malformed JSON
    }
    return {
      interval_minutes: getDefaultSyncIntervalMinutes(),
      next_sync_at: null,
    };
  }

  public saveSyncSchedule(schedule: SyncSchedule): SyncSchedule {
    const validated = SyncScheduleSchema.parse(schedule);
    this.db
      .prepare(`
        INSERT INTO app_settings (key, value_json) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `)
      .run('sync_schedule', JSON.stringify(validated));
    return validated;
  }

  public getPinnedJiraKeys(): string[] {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('pinned_jira_keys') as { value_json: string } | undefined;
    if (!row) return [];
    try {
      const parsed: unknown = JSON.parse(row.value_json);
      const validated = PinnedJiraKeysSchema.safeParse(parsed);
      return validated.success ? validated.data : [];
    } catch {
      return [];
    }
  }

  public addPinnedJiraKey(issueKey: string): string[] {
    const upper = issueKey.trim().toUpperCase();
    const existing = this.getPinnedJiraKeys().filter((k) => k !== upper);
    const next = PinnedJiraKeysSchema.parse([upper, ...existing].slice(0, 50));
    this.db
      .prepare(`
        INSERT INTO app_settings (key, value_json) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `)
      .run('pinned_jira_keys', JSON.stringify(next));
    return next;
  }

  public removePinnedJiraKey(issueKey: string): string[] {
    const upper = issueKey.trim().toUpperCase();
    const next = this.getPinnedJiraKeys().filter((k) => k !== upper);
    this.db
      .prepare(`
        INSERT INTO app_settings (key, value_json) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `)
      .run('pinned_jira_keys', JSON.stringify(next));
    return next;
  }

  public getWorkItemRole(canonicalKey: string): Role | null {
    const row = this.db
      .prepare('SELECT role FROM work_items WHERE canonical_key = ?')
      .get(canonicalKey) as { role?: string } | undefined;
    const role = row?.role;
    if (
      role === 'assignee' ||
      role === 'author' ||
      role === 'reviewer' ||
      role === 'mentioned' ||
      role === 'watcher'
    ) {
      return role;
    }
    return null;
  }

  public getClusterNote(clusterKey: string): ClusterNote | null {
    const row = this.db
      .prepare('SELECT cluster_key, content, updated_at FROM cluster_notes WHERE cluster_key = ?')
      .get(clusterKey);
    if (!row) return null;
    return toPlainRow<ClusterNote>(row);
  }

  public getAllClusterNotes(): Record<string, ClusterNoteRecord> {
    const rows = this.db
      .prepare('SELECT cluster_key, content, updated_at FROM cluster_notes')
      .all()
      .map((r) => toPlainRow<ClusterNote>(r));
    const result: Record<string, ClusterNoteRecord> = {};
    for (const row of rows) {
      result[row.cluster_key] = {
        content: row.content,
        updated_at: row.updated_at,
      };
    }
    return result;
  }

  public saveClusterNote(
    clusterKey: string,
    content: string,
    nowIso: string = new Date().toISOString(),
  ): ClusterNote | null {
    const trimmed = content.trim();
    if (!trimmed) {
      this.db.prepare('DELETE FROM cluster_notes WHERE cluster_key = ?').run(clusterKey);
      return null;
    }
    this.db
      .prepare(`
        INSERT INTO cluster_notes (cluster_key, content, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(cluster_key) DO UPDATE SET
          content = excluded.content,
          updated_at = excluded.updated_at
      `)
      .run(clusterKey, trimmed, nowIso);
    return {
      cluster_key: clusterKey,
      content: trimmed,
      updated_at: nowIso,
    };
  }

  public recordAiUsage(entry: AiUsageEntry): void {
    this.db
      .prepare(`
        INSERT INTO ai_usage_log (
          id, created_at, provider, model, feature,
          prompt_tokens, completion_tokens, total_tokens, latency_ms, ok
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        entry.id,
        entry.created_at,
        entry.provider,
        entry.model,
        entry.feature,
        entry.prompt_tokens,
        entry.completion_tokens,
        entry.total_tokens,
        entry.latency_ms,
        entry.ok ? 1 : 0,
      );
  }

  public getAiUsageSummary(todayPrefixUtc = new Date().toISOString().slice(0, 10)): AiUsageSummary {
    const row = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total_calls,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN 1 ELSE 0 END), 0) AS calls_today,
          COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN total_tokens ELSE 0 END), 0) AS tokens_today
        FROM ai_usage_log
        WHERE ok = 1
      `)
      .get(todayPrefixUtc, todayPrefixUtc) as
      | {
          total_calls: number;
          total_tokens: number;
          calls_today: number;
          tokens_today: number;
        }
      | undefined;

    return {
      calls_today: Number(row?.calls_today ?? 0),
      total_calls: Number(row?.total_calls ?? 0),
      tokens_today: Number(row?.tokens_today ?? 0),
      total_tokens: Number(row?.total_tokens ?? 0),
    };
  }

  public getAiBriefCache(): AiBriefCacheRecord | null {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('ai_brief_cache') as { value_json: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value_json) as AiBriefCacheRecord;
      if (
        typeof parsed?.signature === 'string' &&
        typeof parsed?.model === 'string' &&
        parsed?.rationales &&
        typeof parsed.rationales === 'object'
      ) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  public saveAiBriefCache(cache: AiBriefCacheRecord): void {
    this.db
      .prepare(`
        INSERT INTO app_settings (key, value_json) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `)
      .run('ai_brief_cache', JSON.stringify(cache));
  }

  /**
   * Prunes live work_items for `source` that are no longer in `activeCanonicalKeys`,
   * then removes any orphaned source_events and work_clusters with zero remaining items.
   */
  public reconcileLiveSourceSnapshot(
    source: 'jira' | 'bitbucket',
    activeCanonicalKeys: Set<string>,
  ): number {
    const existingRows = this.db
      .prepare('SELECT canonical_key FROM work_items WHERE source = ?')
      .all(source)
      .map((r) => toPlainRow<{ canonical_key: string }>(r));

    const staleKeys = existingRows
      .map((r) => r.canonical_key)
      .filter((key) => !activeCanonicalKeys.has(key));

    if (staleKeys.length === 0) return 0;

    const deleteItemStmt = this.db.prepare(
      'DELETE FROM work_items WHERE source = ? AND canonical_key = ?',
    );
    for (const key of staleKeys) {
      deleteItemStmt.run(source, key);
    }

    this.db.exec(`
      DELETE FROM source_events
      WHERE cluster_key NOT IN (SELECT DISTINCT cluster_key FROM work_items);
      DELETE FROM work_clusters
      WHERE cluster_key NOT IN (SELECT DISTINCT cluster_key FROM work_items);
    `);

    return staleKeys.length;
  }

  public resetAllData(): void {
    this.db.exec(`
      DELETE FROM source_events;
      DELETE FROM work_items;
      DELETE FROM work_clusters;
      DELETE FROM sync_state;
      DELETE FROM cluster_notes;
      DELETE FROM app_settings WHERE key IN ('ai_brief_cache', 'pinned_jira_keys');
    `);
  }

  public close(): void {
    this.db.close();
  }
}
