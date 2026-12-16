import { create } from 'zustand';
import { filterWorkClusters } from '../../shared/scoring.js';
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
  WorkCluster,
} from '../../shared/types.js';
import {
  askAiWorkGraph,
  fetchAiStatus,
  fetchClusterNotes,
  fetchClusterTriageBrief,
  fetchConnectors,
  fetchEnvSetup,
  fetchPinnedTickets,
  fetchPrComments,
  fetchRequirementMarkdown,
  fetchSyncSchedule,
  fetchTodayBrief,
  patchClusterState,
  patchConnectorConfig,
  patchSyncSchedule,
  saveClusterNoteApi,
  saveEnvUpdates,
  syncTicketById,
  synthesizeBriefWithAi,
  testAiGateway,
  testConnectorConnection,
  triggerSync,
  unpinTicket,
} from '../lib/api.js';
import { computeSnoozeUntil, formatIntervalLabel } from '../lib/format.js';

export type ViewTab =
  | 'today_focus'
  | 'all'
  | 'prs_reviews'
  | 'waiting'
  | 'done_snoozed'
  | 'setup_keys';

export interface AskChatEntry {
  id: string;
  question: string;
  status: 'pending' | 'done' | 'error';
  response?: AiAskResponse;
  error?: string;
  createdAt: string;
}

interface BriefState {
  brief: TodayBrief | null;
  connectorConfig: ConnectorConfig | null;
  connectorDiagnostics: ConnectorDiagnostic[];
  envSetup: EnvSetupState | null;
  probeResults: Partial<Record<Source, ConnectorProbeResult>>;
  probingSource: Source | null;
  isSavingEnv: boolean;
  aiStatus: AiStatus | null;
  aiProbe: AiProbeResult | null;
  isProbingAi: boolean;
  isSynthesizingAi: boolean;
  clusterTriageByKey: Record<string, ClusterTriageBrief>;
  triagingClusterKey: string | null;
  requirementByKey: Record<string, RequirementMdResponse>;
  generatingRequirementKey: string | null;
  prCommentsByKey: Record<string, PrCommentsResponse>;
  loadingPrCommentsKey: string | null;
  isAskOpen: boolean;
  isAskingAi: boolean;
  askHistory: AskChatEntry[];
  activeTab: ViewTab;
  selectedClusterKey: string | null;
  searchQuery: string;
  isLoading: boolean;
  isSyncing: boolean;
  isSyncingTicket: boolean;
  pinnedTickets: string[];
  notesByCluster: Record<string, { content: string; updated_at: string }>;
  savingNoteKey: string | null;
  isPaletteOpen: boolean;
  syncSchedule: SyncSchedule | null;
  isSavingSyncSchedule: boolean;
  isConfigOpen: boolean;
  error: string | null;
  toast: string | null;

  initialize: () => Promise<void>;
  fetchSetup: () => Promise<void>;
  saveEnvKeys: (updates: Record<string, string | null>) => Promise<void>;
  probeSource: (source: Source) => Promise<void>;
  probeAi: () => Promise<void>;
  synthesizeBriefAi: () => Promise<void>;
  triageClusterAi: (clusterKey: string) => Promise<void>;
  dismissClusterTriage: (clusterKey: string) => void;
  ensureRequirementMd: (clusterKey: string) => Promise<RequirementMdResponse | null>;
  ensurePrComments: (
    clusterKey: string,
    canonicalKey: string,
    force?: boolean,
  ) => Promise<PrCommentsResponse | null>;
  askAi: (question: string) => Promise<void>;
  retryAskEntry: (entryId: string) => Promise<void>;
  clearAskHistory: () => void;
  setAskOpen: (open: boolean) => void;
  setActiveTab: (tab: ViewTab) => void;
  setSelectedClusterKey: (key: string | null) => void;
  setSearchQuery: (q: string) => void;
  setConfigOpen: (open: boolean) => void;
  clearToast: () => void;
  showToast: (message: string) => void;
  setPaletteOpen: (open: boolean) => void;
  saveClusterNote: (clusterKey: string, content: string) => Promise<void>;
  syncNow: (mode?: 'mock' | 'live', clearBeforeSync?: boolean) => Promise<void>;
  syncTicket: (
    ticketId: string,
  ) => Promise<{ ok: boolean; clusterKey?: string; error?: string }>;
  removePinnedTicket: (ticketKey: string) => Promise<void>;
  updateSyncSchedule: (intervalMinutes: number) => Promise<void>;
  setClusterState: (
    clusterKey: string,
    userState: UserState,
    snoozedHoursOrIso?: number | string,
  ) => Promise<void>;
  saveConfigAndSync: (config: ConnectorConfig) => Promise<void>;
}

function pickValidSelectedKey(
  brief: TodayBrief,
  currentKey: string | null,
): string | null {
  if (currentKey && brief.clusters.some((c) => c.cluster_key === currentKey)) {
    return currentKey;
  }
  return (
    brief.buckets.must_act_today[0]?.cluster_key ??
    brief.clusters[0]?.cluster_key ??
    null
  );
}

export function filterClustersForView(
  brief: TodayBrief | null,
  tab: ViewTab,
  searchQuery: string,
): WorkCluster[] {
  if (!brief || tab === 'setup_keys') return [];
  return filterWorkClusters(brief, tab, searchQuery);
}

function buildChatTurns(entries: AskChatEntry[]): AiChatTurn[] {
  const turns: AiChatTurn[] = [];
  for (const entry of entries) {
    if (entry.status !== 'done' || !entry.response) continue;
    turns.push({ role: 'user', content: entry.question.slice(0, 4000) });
    turns.push({ role: 'assistant', content: entry.response.answer.slice(0, 4000) });
  }
  return turns.slice(-10);
}

export const useBriefStore = create<BriefState>((set, get) => ({
  brief: null,
  connectorConfig: null,
  connectorDiagnostics: [],
  envSetup: null,
  probeResults: {},
  probingSource: null,
  isSavingEnv: false,
  aiStatus: null,
  aiProbe: null,
  isProbingAi: false,
  isSynthesizingAi: false,
  clusterTriageByKey: {},
  triagingClusterKey: null,
  requirementByKey: {},
  generatingRequirementKey: null,
  prCommentsByKey: {},
  loadingPrCommentsKey: null,
  isAskOpen: false,
  isAskingAi: false,
  askHistory: [],
  activeTab: 'today_focus',
  selectedClusterKey: null,
  searchQuery: '',
  isLoading: true,
  isSyncing: false,
  isSyncingTicket: false,
  pinnedTickets: [],
  notesByCluster: {},
  savingNoteKey: null,
  isPaletteOpen: false,
  syncSchedule: null,
  isSavingSyncSchedule: false,
  isConfigOpen: false,
  error: null,
  toast: null,

  initialize: async () => {
    set({ isLoading: true, error: null });
    try {
      const [brief, conn, setup, aiStatus, syncSchedule, pinnedRes, notesRes] = await Promise.all([
        fetchTodayBrief(),
        fetchConnectors(),
        fetchEnvSetup(),
        fetchAiStatus(),
        fetchSyncSchedule(),
        fetchPinnedTickets(),
        fetchClusterNotes(),
      ]);
      set({
        brief,
        connectorConfig: conn.config,
        connectorDiagnostics: conn.diagnostics,
        envSetup: setup,
        aiStatus,
        syncSchedule,
        pinnedTickets: pinnedRes.pinned_keys,
        notesByCluster: notesRes.notes,
        selectedClusterKey: pickValidSelectedKey(brief, get().selectedClusterKey),
        isLoading: false,
      });
    } catch (err) {
      set({
        isLoading: false,
        error: err instanceof Error ? err.message : 'Failed to load TodayBrief',
      });
    }
  },

  fetchSetup: async () => {
    try {
      const [setup, aiStatus] = await Promise.all([fetchEnvSetup(), fetchAiStatus()]);
      set({ envSetup: setup, aiStatus });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to load setup keys' });
    }
  },

  saveEnvKeys: async (updates) => {
    set({ isSavingEnv: true, error: null });
    try {
      const res = await saveEnvUpdates(updates);
      const aiStatus = await fetchAiStatus();
      set({
        envSetup: res.setup,
        connectorConfig: res.config,
        connectorDiagnostics: res.diagnostics,
        aiStatus,
        isSavingEnv: false,
        toast: `Saved ${res.applied_keys.length} key(s) to local .env`,
      });
    } catch (err) {
      set({
        isSavingEnv: false,
        error: err instanceof Error ? err.message : 'Failed to save .env keys',
      });
    }
  },

  probeSource: async (source) => {
    set({ probingSource: source, error: null });
    try {
      const result = await testConnectorConnection(source);
      set((state) => ({
        probingSource: null,
        probeResults: { ...state.probeResults, [source]: result },
      }));
    } catch (err) {
      set({
        probingSource: null,
        error: err instanceof Error ? err.message : `Failed to test ${source}`,
      });
    }
  },

  probeAi: async () => {
    set({ isProbingAi: true, error: null });
    try {
      const [aiProbe, aiStatus] = await Promise.all([testAiGateway(), fetchAiStatus()]);
      set({ aiProbe, aiStatus, isProbingAi: false });
    } catch (err) {
      set({
        isProbingAi: false,
        error: err instanceof Error ? err.message : 'Failed to probe OmniRoute',
      });
    }
  },

  synthesizeBriefAi: async () => {
    set({ isSynthesizingAi: true, error: null });
    try {
      const res = await synthesizeBriefWithAi();
      set({
        brief: res.brief,
        aiStatus: res.status,
        isSynthesizingAi: false,
        toast:
          res.brief.synthesis_source === 'llm'
            ? `Brief polished via ${res.brief.ai_model ?? 'OmniRoute'}`
            : 'OmniRoute unavailable — kept deterministic brief',
      });
    } catch (err) {
      set({
        isSynthesizingAi: false,
        error: err instanceof Error ? err.message : 'AI brief polish failed',
      });
    }
  },

  triageClusterAi: async (clusterKey) => {
    set({ triagingClusterKey: clusterKey, error: null });
    try {
      const res = await fetchClusterTriageBrief(clusterKey);
      set((state) => ({
        triagingClusterKey: null,
        aiStatus: res.status,
        clusterTriageByKey: {
          ...state.clusterTriageByKey,
          [clusterKey]: res.triage,
        },
      }));
    } catch (err) {
      set({
        triagingClusterKey: null,
        error: err instanceof Error ? err.message : 'AI cluster triage failed',
      });
    }
  },

  dismissClusterTriage: (clusterKey) =>
    set((state) => {
      const next = { ...state.clusterTriageByKey };
      delete next[clusterKey];
      return { clusterTriageByKey: next };
    }),

  ensureRequirementMd: async (clusterKey) => {
    const existing = get().requirementByKey[clusterKey];
    if (existing) return existing;
    if (get().generatingRequirementKey === clusterKey) return null;

    set({ generatingRequirementKey: clusterKey });
    try {
      const res = await fetchRequirementMarkdown(clusterKey);
      set((state) => ({
        generatingRequirementKey:
          state.generatingRequirementKey === clusterKey ? null : state.generatingRequirementKey,
        aiStatus: res.status,
        requirementByKey: {
          ...state.requirementByKey,
          [clusterKey]: res.requirement,
        },
      }));
      return res.requirement;
    } catch {
      set((state) => ({
        generatingRequirementKey:
          state.generatingRequirementKey === clusterKey ? null : state.generatingRequirementKey,
      }));
      return null;
    }
  },

  ensurePrComments: async (clusterKey, canonicalKey, force = false) => {
    const existing = get().prCommentsByKey[canonicalKey];
    if (existing && !force) return existing;
    if (get().loadingPrCommentsKey === canonicalKey) return null;

    set({ loadingPrCommentsKey: canonicalKey });
    try {
      const res = await fetchPrComments(clusterKey, canonicalKey);
      set((state) => ({
        loadingPrCommentsKey:
          state.loadingPrCommentsKey === canonicalKey ? null : state.loadingPrCommentsKey,
        prCommentsByKey: {
          ...state.prCommentsByKey,
          [canonicalKey]: res,
        },
      }));
      return res;
    } catch {
      set((state) => ({
        loadingPrCommentsKey:
          state.loadingPrCommentsKey === canonicalKey ? null : state.loadingPrCommentsKey,
      }));
      return null;
    }
  },

  askAi: async (question) => {
    const trimmed = question.trim();
    if (trimmed.length < 2 || get().isAskingAi) return;

    const entryId = `ask-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const priorHistory = buildChatTurns(get().askHistory);
    const pendingEntry: AskChatEntry = {
      id: entryId,
      question: trimmed,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    set((state) => ({
      isAskingAi: true,
      error: null,
      askHistory: [...state.askHistory, pendingEntry],
    }));

    try {
      const res = await askAiWorkGraph(trimmed, priorHistory);
      set((state) => ({
        isAskingAi: false,
        aiStatus: res.status,
        askHistory: state.askHistory.map((e) =>
          e.id === entryId ? { ...e, status: 'done', response: res.response, error: undefined } : e,
        ),
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI query failed';
      set((state) => ({
        isAskingAi: false,
        askHistory: state.askHistory.map((e) =>
          e.id === entryId ? { ...e, status: 'error', error: msg } : e,
        ),
      }));
    }
  },

  retryAskEntry: async (entryId) => {
    if (get().isAskingAi) return;
    const currentHistory = get().askHistory;
    const targetIdx = currentHistory.findIndex((e) => e.id === entryId);
    if (targetIdx < 0) return;

    const target = currentHistory[targetIdx]!;
    const priorHistory = buildChatTurns(currentHistory.slice(0, targetIdx));

    set((state) => ({
      isAskingAi: true,
      error: null,
      askHistory: state.askHistory.map((e) =>
        e.id === entryId
          ? { ...e, status: 'pending', error: undefined, response: undefined }
          : e,
      ),
    }));

    try {
      const res = await askAiWorkGraph(target.question, priorHistory);
      set((state) => ({
        isAskingAi: false,
        aiStatus: res.status,
        askHistory: state.askHistory.map((e) =>
          e.id === entryId ? { ...e, status: 'done', response: res.response, error: undefined } : e,
        ),
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI query failed';
      set((state) => ({
        isAskingAi: false,
        askHistory: state.askHistory.map((e) =>
          e.id === entryId ? { ...e, status: 'error', error: msg } : e,
        ),
      }));
    }
  },

  clearAskHistory: () => set({ askHistory: [] }),

  setAskOpen: (isAskOpen) => set({ isAskOpen }),

  setActiveTab: (activeTab) => {
    const brief = get().brief;
    const filtered = filterClustersForView(brief, activeTab, get().searchQuery);
    const current = get().selectedClusterKey;
    const stillVisible = filtered.some((c) => c.cluster_key === current);
    set({
      activeTab,
      selectedClusterKey: stillVisible ? current : filtered[0]?.cluster_key ?? current,
    });
  },

  setSelectedClusterKey: (selectedClusterKey) => set({ selectedClusterKey }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setConfigOpen: (isConfigOpen) => set({ isConfigOpen }),
  setPaletteOpen: (isPaletteOpen) => set({ isPaletteOpen }),
  showToast: (toast) => set({ toast }),
  clearToast: () => set({ toast: null }),

  saveClusterNote: async (clusterKey, content) => {
    set({ savingNoteKey: clusterKey });
    try {
      const res = await saveClusterNoteApi(clusterKey, content);
      set((state) => {
        const next = { ...state.notesByCluster };
        if (res.note) {
          next[clusterKey] = {
            content: res.note.content,
            updated_at: res.note.updated_at,
          };
        } else {
          delete next[clusterKey];
        }
        return {
          notesByCluster: next,
          savingNoteKey: state.savingNoteKey === clusterKey ? null : state.savingNoteKey,
        };
      });
    } catch (err) {
      set((state) => ({
        savingNoteKey: state.savingNoteKey === clusterKey ? null : state.savingNoteKey,
        error: err instanceof Error ? err.message : 'Failed to save private note',
      }));
    }
  },

  syncNow: async (mode, clearBeforeSync = false) => {
    set({ isSyncing: true, error: null });
    try {
      const { report, brief, schedule } = await triggerSync(mode, clearBeforeSync);
      const conn = await fetchConnectors();
      const currentSchedule = get().syncSchedule;
      const nextSchedule =
        schedule ??
        (currentSchedule
          ? {
              interval_minutes: currentSchedule.interval_minutes,
              next_sync_at:
                currentSchedule.interval_minutes > 0
                  ? new Date(Date.now() + currentSchedule.interval_minutes * 60_000).toISOString()
                  : null,
            }
          : null);
      set({
        brief,
        connectorConfig: conn.config,
        connectorDiagnostics: conn.diagnostics,
        syncSchedule: nextSchedule,
        requirementByKey: {},
        prCommentsByKey: {},
        selectedClusterKey: pickValidSelectedKey(brief, get().selectedClusterKey),
        isSyncing: false,
        toast: `Synced ${report.items_upserted} items (${report.events_deduplicated} deduped)`,
      });
    } catch (err) {
      const currentSchedule = get().syncSchedule;
      const backoffSchedule =
        currentSchedule && currentSchedule.interval_minutes > 0
          ? {
              interval_minutes: currentSchedule.interval_minutes,
              next_sync_at: new Date(
                Date.now() + currentSchedule.interval_minutes * 60_000,
              ).toISOString(),
            }
          : currentSchedule;
      set({
        isSyncing: false,
        syncSchedule: backoffSchedule,
        error: err instanceof Error ? err.message : 'Sync failed',
      });
    }
  },

  syncTicket: async (ticketId) => {
    set({ isSyncingTicket: true, error: null });
    try {
      const res = await syncTicketById(ticketId);
      const currentTab = get().activeTab;
      const currentQuery = get().searchQuery;
      const visibleInCurrentTab = filterClustersForView(res.brief, currentTab, currentQuery).some(
        (c) => c.cluster_key === res.cluster_key,
      );
      const visibleInAllWithQuery = filterClustersForView(res.brief, 'all', currentQuery).some(
        (c) => c.cluster_key === res.cluster_key,
      );

      set((state) => {
        const nextReq = { ...state.requirementByKey };
        delete nextReq[res.cluster_key];
        return {
          brief: res.brief,
          pinnedTickets: res.pinned_keys,
          requirementByKey: nextReq,
          activeTab: visibleInCurrentTab ? state.activeTab : 'all',
          searchQuery: visibleInCurrentTab || visibleInAllWithQuery ? state.searchQuery : '',
          selectedClusterKey: res.cluster_key,
          isSyncingTicket: false,
          toast: `Synced ${res.ticket_key}`,
        };
      });
      return { ok: true, clusterKey: res.cluster_key };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sync Jira ticket';
      set({ isSyncingTicket: false });
      return { ok: false, error: msg };
    }
  },

  removePinnedTicket: async (ticketKey) => {
    try {
      const res = await unpinTicket(ticketKey);
      set({
        pinnedTickets: res.pinned_keys,
        toast: `Unpinned ${ticketKey}`,
      });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : `Failed to unpin ${ticketKey}`,
      });
    }
  },

  updateSyncSchedule: async (intervalMinutes) => {
    set({ isSavingSyncSchedule: true, error: null });
    try {
      const schedule = await patchSyncSchedule(intervalMinutes);
      set({
        syncSchedule: schedule,
        isSavingSyncSchedule: false,
        toast:
          schedule.interval_minutes <= 0
            ? 'Auto-sync turned off'
            : `Auto-sync set to every ${formatIntervalLabel(schedule.interval_minutes)}`,
      });
    } catch (err) {
      set({
        isSavingSyncSchedule: false,
        error: err instanceof Error ? err.message : 'Failed to update auto-sync schedule',
      });
    }
  },

  setClusterState: async (clusterKey, userState, snoozedHoursOrIso = 4) => {
    set({ error: null });
    try {
      const snoozedUntil =
        userState === 'snoozed'
          ? typeof snoozedHoursOrIso === 'string'
            ? snoozedHoursOrIso
            : computeSnoozeUntil(snoozedHoursOrIso)
          : null;
      const brief = await patchClusterState(clusterKey, userState, snoozedUntil);
      const visible = filterClustersForView(brief, get().activeTab, get().searchQuery);
      const nextSelected = visible.some((c) => c.cluster_key === clusterKey)
        ? clusterKey
        : visible[0]?.cluster_key ?? pickValidSelectedKey(brief, null);

      set({
        brief,
        selectedClusterKey: nextSelected,
        toast: `${clusterKey} marked ${userState.replace('_', ' ')}`,
      });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Failed to update state',
      });
    }
  },

  saveConfigAndSync: async (config) => {
    set({ isSyncing: true, error: null });
    try {
      const saved = await patchConnectorConfig(config);
      const { brief, schedule } = await triggerSync(config.mode);
      set({
        connectorConfig: saved.config,
        connectorDiagnostics: saved.diagnostics,
        brief,
        ...(schedule ? { syncSchedule: schedule } : {}),
        requirementByKey: {},
        prCommentsByKey: {},
        selectedClusterKey: pickValidSelectedKey(brief, get().selectedClusterKey),
        isSyncing: false,
        isConfigOpen: false,
        toast: 'Saved connector config & synced',
      });
    } catch (err) {
      set({
        isSyncing: false,
        error: err instanceof Error ? err.message : 'Failed to save configuration',
      });
    }
  },
}));
