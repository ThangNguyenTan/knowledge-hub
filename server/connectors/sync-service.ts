import { jiraCanonicalKey, normalizeJiraIssueKey } from '../../shared/canonical.js';
import type { ConnectorConfig, ConnectorDiagnostic, UserState } from '../../shared/types.js';
import type { TodayBriefDatabase } from '../db/database.js';
import { hasBitbucketCredentials, syncBitbucket } from './bitbucket.js';
import {
  fetchSingleJiraIssueForSync,
  hasJiraCredentials,
  JiraTicketSyncError,
  syncJira,
} from './jira.js';
import { hasOutlookCredentials, syncOutlook } from './outlook.js';
import type { ConnectorContext, ConnectorSyncOutput } from './types.js';

export interface SyncReport {
  mode: 'mock' | 'live';
  synced_at: string;
  items_upserted: number;
  events_inserted: number;
  events_deduplicated: number;
  sources: ConnectorDiagnostic[];
}

export async function runIncrementalSync(
  db: TodayBriefDatabase,
  options: { modeOverride?: 'mock' | 'live'; clearBeforeSync?: boolean; now?: Date } = {},
): Promise<SyncReport> {
  const now = options.now ?? new Date();
  const baseConfig = db.getConnectorConfig();
  const modeChanged = Boolean(options.modeOverride && options.modeOverride !== baseConfig.mode);
  const config: ConnectorConfig = modeChanged
    ? { ...baseConfig, mode: options.modeOverride! }
    : baseConfig;
  if (modeChanged) {
    db.saveConnectorConfig(config);
  }
  if (modeChanged || options.clearBeforeSync === true) {
    db.resetAllData();
  }

  const existingStates = new Map(db.getSyncStates().map((s) => [s.source, s]));
  const pinnedJiraKeys = db.getPinnedJiraKeys();

  const makeCtx = (source: 'jira' | 'bitbucket' | 'outlook'): ConnectorContext => ({
    config,
    now,
    lastCursor: existingStates.get(source)?.cursor ?? null,
    ...(source === 'jira' ? { pinnedJiraKeys } : {}),
  });

  const outputs: ConnectorSyncOutput[] = await Promise.all([
    syncJira(makeCtx('jira')),
    syncBitbucket(makeCtx('bitbucket')),
    syncOutlook(makeCtx('outlook')),
  ]);

  let itemsUpserted = 0;
  let eventsInserted = 0;
  let eventsDeduplicated = 0;

  const doneClusterSet = new Set<string>();
  const jiraStateByCluster = new Map<string, UserState>();
  for (const out of outputs) {
    for (const k of out.defaultDoneClusters ?? []) {
      doneClusterSet.add(k);
    }
    if (out.source === 'jira') {
      for (const item of out.items) {
        jiraStateByCluster.set(item.cluster_key, item.user_state);
      }
    }
  }

  db.transaction(() => {
    for (const out of outputs) {
      for (const item of out.items) {
        const syncedState = doneClusterSet.has(item.cluster_key)
          ? 'done'
          : jiraStateByCluster.get(item.cluster_key);
        db.upsertClusterPreservingUserState(item.cluster_key, item.updated_at, syncedState);
        db.upsertWorkItemPreservingUserState(item);
        itemsUpserted += 1;
      }

      if (
        config.mode === 'live' &&
        out.status === 'ok' &&
        (out.source === 'jira' || out.source === 'bitbucket')
      ) {
        db.reconcileLiveSourceSnapshot(
          out.source,
          new Set(out.items.map((i) => i.canonical_key)),
        );
      }

      for (const ev of out.events) {
        db.upsertClusterPreservingUserState(ev.cluster_key, ev.occurred_at);
        const inserted = db.insertSourceEventDedup(ev);
        if (inserted) eventsInserted += 1;
        else eventsDeduplicated += 1;
      }

      db.upsertSyncState({
        source: out.source,
        last_synced_at: now.toISOString(),
        cursor: out.cursor,
        status: out.status,
        items_count: out.items.length,
        detail: out.detail,
      });
    }
  });

  const diagnostics = getConnectorDiagnostics(db, config);

  return {
    mode: config.mode,
    synced_at: now.toISOString(),
    items_upserted: itemsUpserted,
    events_inserted: eventsInserted,
    events_deduplicated: eventsDeduplicated,
    sources: diagnostics,
  };
}

export function getConnectorDiagnostics(
  db: TodayBriefDatabase,
  configOverride?: ConnectorConfig,
): ConnectorDiagnostic[] {
  const config = configOverride ?? db.getConnectorConfig();
  const stateMap = new Map(db.getSyncStates().map((s) => [s.source, s]));

  const sources: Array<'jira' | 'bitbucket' | 'outlook'> = ['jira', 'bitbucket', 'outlook'];
  return sources.map((source) => {
    const state = stateMap.get(source);
    const hasCreds =
      source === 'jira'
        ? hasJiraCredentials(config.jiraProvider)
        : source === 'bitbucket'
          ? hasBitbucketCredentials(config.bitbucketProvider)
          : hasOutlookCredentials(config.outlookMode, {
              emlDir: config.outlookEmlDir,
              cdpUrl: config.outlookCdpUrl,
              profileDir: config.outlookProfileDir,
            });

    return {
      source,
      mode: config.mode,
      status: state?.status ?? (config.mode === 'mock' || hasCreds ? 'ok' : 'unconfigured'),
      read_only: true,
      has_credentials: hasCreds,
      last_synced_at: state?.last_synced_at ?? null,
      items_count: state?.items_count ?? 0,
      detail:
        state?.detail ??
        (config.mode === 'mock'
          ? 'Ready in mock mode'
          : hasCreds
            ? 'Credentials detected'
            : 'Credentials not set'),
    };
  });
}

export interface SingleTicketSyncReport {
  ticket_key: string;
  cluster_key: string;
  title: string;
  events_inserted: number;
  events_deduplicated: number;
  pinned_keys: string[];
}

export async function syncSingleJiraTicket(
  db: TodayBriefDatabase,
  rawTicketId: string,
  options: { now?: Date } = {},
): Promise<SingleTicketSyncReport> {
  const issueKey = normalizeJiraIssueKey(rawTicketId);
  if (!issueKey) {
    throw new JiraTicketSyncError(
      400,
      'Enter a valid Jira ticket ID (e.g. SCOWFM-1234) or Jira browse URL.',
    );
  }

  const now = options.now ?? new Date();
  const config = db.getConnectorConfig();
  const canonicalKey = jiraCanonicalKey(issueKey);
  const existingRole = db.getWorkItemRole(canonicalKey);

  const { item, events } = await fetchSingleJiraIssueForSync(issueKey, config, {
    now,
    existingRole,
  });

  let eventsInserted = 0;
  let eventsDeduplicated = 0;
  let pinnedKeys: string[] = [];

  db.transaction(() => {
    db.upsertClusterPreservingUserState(item.cluster_key, item.updated_at, item.user_state);
    db.upsertWorkItemPreservingUserState(item);
    for (const ev of events) {
      if (db.insertSourceEventDedup(ev)) {
        eventsInserted += 1;
      } else {
        eventsDeduplicated += 1;
      }
    }
    pinnedKeys = db.addPinnedJiraKey(issueKey);
  });

  return {
    ticket_key: issueKey,
    cluster_key: item.cluster_key,
    title: item.title,
    events_inserted: eventsInserted,
    events_deduplicated: eventsDeduplicated,
    pinned_keys: pinnedKeys,
  };
}
