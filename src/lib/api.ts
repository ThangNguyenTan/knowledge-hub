import type {
  AiAskResponse,
  AiChatTurn,
  AiProbeResult,
  AiStatus,
  ClusterTriageBrief,
  ConnectorConfig,
  ConnectorDiagnostic,
  ConnectorProbeResult,
  EnvSetupState,
  PrCommentsResponse,
  RequirementMdResponse,
  Source,
  SyncSchedule,
  TodayBrief,
  UserState,
} from '../../shared/types.js';

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    let message = text || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim().length > 0) {
        message = parsed.error;
      }
    } catch {
      // Keep raw text when response is not JSON
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function fetchTodayBrief(): Promise<TodayBrief> {
  return requestJson<TodayBrief>('/api/brief');
}

export function triggerSync(
  mode?: 'mock' | 'live',
  clearBeforeSync = false,
): Promise<{
  report: {
    mode: 'mock' | 'live';
    synced_at: string;
    items_upserted: number;
    events_inserted: number;
    events_deduplicated: number;
  };
  brief: TodayBrief;
  schedule?: SyncSchedule;
}> {
  return requestJson('/api/sync', {
    method: 'POST',
    body: JSON.stringify({
      ...(mode ? { mode } : {}),
      ...(clearBeforeSync ? { clearBeforeSync: true } : {}),
    }),
  });
}

export function fetchSyncSchedule(): Promise<SyncSchedule> {
  return requestJson<SyncSchedule>('/api/sync/schedule');
}

export function patchSyncSchedule(intervalMinutes: number): Promise<SyncSchedule> {
  return requestJson<SyncSchedule>('/api/sync/schedule', {
    method: 'PATCH',
    body: JSON.stringify({ interval_minutes: intervalMinutes }),
  });
}

export function syncTicketById(ticketId: string): Promise<{
  ticket_key: string;
  cluster_key: string;
  title: string;
  events_inserted: number;
  events_deduplicated: number;
  pinned_keys: string[];
  brief: TodayBrief;
}> {
  return requestJson('/api/sync/ticket', {
    method: 'POST',
    body: JSON.stringify({ ticket_id: ticketId }),
  });
}

export function fetchPinnedTickets(): Promise<{ pinned_keys: string[] }> {
  return requestJson('/api/sync/pinned');
}

export function unpinTicket(ticketKey: string): Promise<{ pinned_keys: string[] }> {
  return requestJson(`/api/sync/pinned/${encodeURIComponent(ticketKey)}`, {
    method: 'DELETE',
  });
}

export function fetchClusterNotes(): Promise<{
  notes: Record<string, { content: string; updated_at: string }>;
}> {
  return requestJson('/api/notes');
}

export function saveClusterNoteApi(
  clusterKey: string,
  content: string,
): Promise<{
  cluster_key: string;
  note: { cluster_key: string; content: string; updated_at: string } | null;
}> {
  return requestJson(`/api/clusters/${encodeURIComponent(clusterKey)}/note`, {
    method: 'PUT',
    body: JSON.stringify({ content }),
  });
}

export function patchClusterState(
  clusterKey: string,
  userState: UserState,
  snoozedUntil: string | null = null,
): Promise<TodayBrief> {
  return requestJson(`/api/clusters/${encodeURIComponent(clusterKey)}/state`, {
    method: 'PATCH',
    body: JSON.stringify({ user_state: userState, snoozed_until: snoozedUntil }),
  });
}

export function fetchConnectors(): Promise<{
  config: ConnectorConfig;
  diagnostics: ConnectorDiagnostic[];
}> {
  return requestJson('/api/connectors');
}

export function patchConnectorConfig(config: ConnectorConfig): Promise<{
  config: ConnectorConfig;
  diagnostics: ConnectorDiagnostic[];
}> {
  return requestJson('/api/connectors/config', {
    method: 'PATCH',
    body: JSON.stringify(config),
  });
}

export function fetchEnvSetup(): Promise<EnvSetupState> {
  return requestJson<EnvSetupState>('/api/setup/env');
}

export function saveEnvUpdates(
  updates: Record<string, string | null>,
): Promise<{
  applied_keys: string[];
  setup: EnvSetupState;
  config: ConnectorConfig;
  diagnostics: ConnectorDiagnostic[];
}> {
  return requestJson('/api/setup/env', {
    method: 'POST',
    body: JSON.stringify({ updates }),
  });
}

export function testConnectorConnection(source: Source): Promise<ConnectorProbeResult> {
  return requestJson<ConnectorProbeResult>('/api/connectors/test', {
    method: 'POST',
    body: JSON.stringify({ source }),
  });
}

export function openOwaSignIn(): Promise<{
  launched: boolean;
  browser: string;
  profile_dir: string;
  url: string;
}> {
  return requestJson('/api/outlook/owa-login', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchOwaScannerSnippet(): Promise<{
  api_endpoint: string;
  bookmarklet: string;
  console_script: string;
}> {
  return requestJson('/api/outlook/scanner-snippet');
}

export function fetchAiStatus(): Promise<AiStatus> {
  return requestJson<AiStatus>('/api/ai/status');
}

export function testAiGateway(): Promise<AiProbeResult> {
  return requestJson<AiProbeResult>('/api/ai/test', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function synthesizeBriefWithAi(): Promise<{
  brief: TodayBrief;
  status: AiStatus;
}> {
  return requestJson('/api/ai/synthesize-brief', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchClusterTriageBrief(clusterKey: string): Promise<{
  triage: ClusterTriageBrief;
  status: AiStatus;
}> {
  return requestJson('/api/ai/cluster-brief', {
    method: 'POST',
    body: JSON.stringify({ cluster_key: clusterKey }),
  });
}

export function askAiWorkGraph(
  question: string,
  history?: AiChatTurn[],
): Promise<{
  response: AiAskResponse;
  status: AiStatus;
}> {
  return requestJson('/api/ai/ask', {
    method: 'POST',
    body: JSON.stringify(history && history.length > 0 ? { question, history } : { question }),
  });
}

export function fetchRequirementMarkdown(clusterKey: string): Promise<{
  requirement: RequirementMdResponse;
  status: AiStatus;
}> {
  return requestJson('/api/ai/requirement-md', {
    method: 'POST',
    body: JSON.stringify({ cluster_key: clusterKey }),
  });
}

export function fetchPrComments(
  clusterKey: string,
  canonicalKey: string,
): Promise<PrCommentsResponse> {
  return requestJson('/api/bitbucket/pr-comments', {
    method: 'POST',
    body: JSON.stringify({
      cluster_key: clusterKey,
      canonical_key: canonicalKey,
    }),
  });
}
