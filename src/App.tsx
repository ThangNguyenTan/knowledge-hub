import { useEffect, useMemo, useRef, useState } from 'react';
import { buildStandupMarkdown } from '../shared/standup.js';
import { AskAiDrawer } from './components/AskAiDrawer.js';
import { ClusterInspector } from './components/ClusterInspector.js';
import { ClusterList } from './components/ClusterList.js';
import { CommandPalette } from './components/CommandPalette.js';
import { ConnectorSlideOver } from './components/ConnectorSlideOver.js';
import { ExecutionQueue } from './components/ExecutionQueue.js';
import { HeaderStrip } from './components/HeaderStrip.js';
import { SegmentedTabs } from './components/SegmentedTabs.js';
import { SetupKeysPage } from './components/SetupKeysPage.js';
import { useKeyboardNav } from './hooks/useKeyboardNav.js';
import { isSnoozedCluster } from './lib/format.js';
import {
  applyAccent,
  applyDensity,
  applyTheme,
  getSavedAccent,
  getSavedDensity,
  getSavedTheme,
  THEMES,
  type AccentId,
  type DensityId,
  type ThemeId,
} from './lib/themes.js';
import { filterClustersForView, useBriefStore } from './store/useBriefStore.js';

export function App() {
  const {
    brief,
    connectorConfig,
    connectorDiagnostics,
    envSetup,
    probeResults,
    probingSource,
    aiStatus,
    aiProbe,
    isProbingAi,
    isSynthesizingAi,
    clusterTriageByKey,
    triagingClusterKey,
    requirementByKey,
    generatingRequirementKey,
    prCommentsByKey,
    loadingPrCommentsKey,
    isAskOpen,
    isAskingAi,
    askHistory,
    isSavingEnv,
    activeTab,
    selectedClusterKey,
    searchQuery,
    isLoading,
    isSyncing,
    isSyncingTicket,
    pinnedTickets,
    notesByCluster,
    savingNoteKey,
    isPaletteOpen,
    syncSchedule,
    isSavingSyncSchedule,
    isConfigOpen,
    error,
    toast,
    initialize,
    saveEnvKeys,
    probeSource,
    probeAi,
    synthesizeBriefAi,
    triageClusterAi,
    dismissClusterTriage,
    ensureRequirementMd,
    ensurePrComments,
    askAi,
    retryAskEntry,
    clearAskHistory,
    setAskOpen,
    setActiveTab,
    setSelectedClusterKey,
    setSearchQuery,
    setConfigOpen,
    setPaletteOpen,
    showToast,
    clearToast,
    saveClusterNote,
    syncNow,
    syncTicket,
    removePinnedTicket,
    updateSyncSchedule,
    setClusterState,
    saveConfigAndSync,
  } = useBriefStore();

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [theme, setTheme] = useState<ThemeId>(() => getSavedTheme());
  const [accent, setAccent] = useState<AccentId>(() => getSavedAccent());
  const [density, setDensity] = useState<DensityId>(() => getSavedDensity());
  const [copiedStandup, setCopiedStandup] = useState(false);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  useEffect(() => {
    applyAccent(accent);
  }, [accent]);

  useEffect(() => {
    applyDensity(density);
  }, [density]);

  const handleSelectTheme = (nextTheme: ThemeId): void => {
    setTheme(nextTheme);
    applyTheme(nextTheme);
  };

  const handleSelectAccent = (nextAccent: AccentId): void => {
    setAccent(nextAccent);
    applyAccent(nextAccent);
  };

  const handleSelectDensity = (nextDensity: DensityId): void => {
    setDensity(nextDensity);
    applyDensity(nextDensity);
  };

  const handleCycleTheme = (): void => {
    const idx = THEMES.findIndex((t) => t.id === theme);
    const next = THEMES[(idx + 1) % THEMES.length]!;
    handleSelectTheme(next.id);
  };

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => clearToast(), 3200);
    return () => clearTimeout(timer);
  }, [toast, clearToast]);

  useEffect(() => {
    if (!syncSchedule || syncSchedule.interval_minutes <= 0 || !syncSchedule.next_sync_at || isSyncing) {
      return;
    }
    const targetMs = Date.parse(syncSchedule.next_sync_at);
    if (!Number.isFinite(targetMs)) return;

    const delayMs = Math.max(0, targetMs - Date.now());
    const timer = window.setTimeout(() => {
      void syncNow();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [syncSchedule, isSyncing, syncNow]);

  const visibleClusters = useMemo(
    () => filterClustersForView(brief, activeTab, searchQuery),
    [brief, activeTab, searchQuery],
  );

  const visibleExecutionSteps = useMemo(() => {
    if (!brief || activeTab !== 'today_focus') return [];
    const allowed = new Set(visibleClusters.map((c) => c.cluster_key));
    return brief.execution_sequence.filter((s) => allowed.has(s.cluster_key));
  }, [brief, activeTab, visibleClusters]);

  const degradedConnectors = useMemo(
    () =>
      connectorDiagnostics
        .filter((d) => d.status === 'degraded')
        .map((d) => d.source),
    [connectorDiagnostics],
  );

  const prsAndReviewsTotal = useMemo(() => {
    if (!brief) return 0;
    return brief.clusters.filter(
      (c) =>
        c.user_state !== 'done' &&
        !isSnoozedCluster(c.user_state, c.snoozed_until) &&
        (c.bucket === 'prs_and_reviews' ||
          c.items.some(
            (i) =>
              i.source === 'bitbucket' ||
              i.type === 'pr' ||
              i.type === 'review_request' ||
              i.type === 'ci_failure',
          )),
    ).length;
  }, [brief]);

  const readyConnectorsCount = useMemo(() => {
    if (!envSetup) return 0;
    return [
      envSetup.groups_ready.jira,
      envSetup.groups_ready.bitbucket,
      envSetup.groups_ready.outlook,
    ].filter(Boolean).length;
  }, [envSetup]);

  const selectedCluster = useMemo(() => {
    if (!brief) return null;
    return (
      brief.clusters.find((c) => c.cluster_key === selectedClusterKey) ??
      visibleClusters[0] ??
      null
    );
  }, [brief, selectedClusterKey, visibleClusters]);

  const knownClusterKeys = useMemo(
    () => new Set((brief?.clusters ?? []).map((c) => c.cluster_key)),
    [brief],
  );

  useEffect(() => {
    const key = selectedCluster?.cluster_key;
    if (!key || requirementByKey[key]) return;
    void ensureRequirementMd(key);
  }, [selectedCluster?.cluster_key, requirementByKey, ensureRequirementMd]);

  useEffect(() => {
    if (!selectedCluster) return;
    for (const item of selectedCluster.items) {
      if (item.source !== 'bitbucket') continue;
      if (prCommentsByKey[item.canonical_key]) continue;
      void ensurePrComments(selectedCluster.cluster_key, item.canonical_key);
    }
  }, [selectedCluster, prCommentsByKey, ensurePrComments]);

  useKeyboardNav({
    visibleClusters,
    selectedClusterKey,
    isConfigOpen,
    isAskOpen,
    isPaletteOpen,
    searchInputRef,
    onSelectCluster: setSelectedClusterKey,
    onToggleDone: (cluster) =>
      void setClusterState(
        cluster.cluster_key,
        cluster.user_state === 'done' ? 'active' : 'done',
      ),
    onToggleSnooze: (cluster) =>
      void setClusterState(
        cluster.cluster_key,
        isSnoozedCluster(cluster.user_state, cluster.snoozed_until)
          ? 'active'
          : 'snoozed',
        4,
      ),
    onSync: () => void syncNow(),
    onSwitchTab: setActiveTab,
    onCloseConfig: () => setConfigOpen(false),
    onToggleAskAi: () => setAskOpen(!isAskOpen),
    onCloseAskAi: () => setAskOpen(false),
    onTogglePalette: () => setPaletteOpen(!isPaletteOpen),
    onClosePalette: () => setPaletteOpen(false),
    onCycleTheme: handleCycleTheme,
  });

  function handleCopyStandup(): void {
    if (!brief) return;
    const { markdown, itemCount } = buildStandupMarkdown(brief, notesByCluster);
    void navigator.clipboard.writeText(markdown).then(() => {
      setCopiedStandup(true);
      showToast(`Copied standup (${itemCount} items)`);
      window.setTimeout(() => setCopiedStandup(false), 2000);
    }).catch(() => {
      showToast('Clipboard write blocked by browser');
    });
  }

  if (isLoading && !brief) {
    return (
      <div className="min-h-screen bg-[var(--tb-canvas)] flex items-center justify-center">
        <span className="font-mono text-xs text-[var(--tb-ink-secondary)]">
          Initializing TodayBrief work graph...
        </span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--tb-canvas)] text-[var(--tb-ink)] lg:flex lg:h-screen lg:flex-col lg:overflow-hidden">
      <HeaderStrip
        date={brief?.date ?? new Date().toISOString().slice(0, 10)}
        sprint={brief?.sprint ?? 'Active Sprint'}
        lastSyncedAt={brief?.stats.last_synced_at ?? null}
        searchQuery={searchQuery}
        isSyncing={isSyncing}
        syncSchedule={syncSchedule}
        isSavingSyncSchedule={isSavingSyncSchedule}
        pinnedTickets={pinnedTickets}
        isSyncingTicket={isSyncingTicket}
        degradedConnectors={degradedConnectors}
        theme={theme}
        accent={accent}
        density={density}
        searchInputRef={searchInputRef}
        onSearchChange={setSearchQuery}
        onSyncNow={() => void syncNow()}
        onSelectSyncInterval={(minutes) => void updateSyncSchedule(minutes)}
        onSyncTicket={syncTicket}
        onUnpinTicket={(key) => void removePinnedTicket(key)}
        onSelectCluster={(key) => {
          setActiveTab('all');
          setSelectedClusterKey(key);
        }}
        onOpenConfig={() => setConfigOpen(true)}
        onOpenAskAi={() => setAskOpen(true)}
        onSelectTheme={handleSelectTheme}
        onSelectAccent={handleSelectAccent}
        onSelectDensity={handleSelectDensity}
      />

      {brief && (
        <SegmentedTabs
          activeTab={activeTab}
          stats={brief.stats}
          prsAndReviewsTotal={prsAndReviewsTotal}
          readyConnectorsCount={readyConnectorsCount}
          copiedStandup={copiedStandup}
          onSelectTab={setActiveTab}
          onCopyStandup={handleCopyStandup}
          onOpenCommandPalette={() => setPaletteOpen(true)}
        />
      )}

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 py-4 sm:px-6 lg:min-h-0 lg:flex-1 lg:overflow-hidden">
        {error && (
          <div className="shrink-0 rounded-[10px] bg-[var(--tb-accent-tint)] px-4 py-2.5 text-xs font-medium text-[var(--tb-accent-text)]">
            {error}
          </div>
        )}

        {activeTab === 'setup_keys' ? (
          <div className="tb-scroll-pane lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            <SetupKeysPage
              setup={envSetup}
              probeResults={probeResults}
              probingSource={probingSource}
              aiStatus={aiStatus}
              aiProbe={aiProbe}
              isProbingAi={isProbingAi}
              isSaving={isSavingEnv}
              isSyncing={isSyncing}
              onSaveKeys={saveEnvKeys}
              onProbeSource={probeSource}
              onProbeAi={probeAi}
              onSwitchLiveAndSync={async () => {
                await syncNow('live', true);
                setActiveTab('today_focus');
              }}
            />
          </div>
        ) : (
          <section className="grid grid-cols-1 gap-5 lg:min-h-0 lg:flex-1 lg:grid-cols-12 lg:overflow-hidden">
            <div className="lg:col-span-5 lg:flex lg:min-h-0 lg:flex-col">
              {brief && activeTab === 'today_focus' ? (
                <ExecutionQueue
                  steps={visibleExecutionSteps}
                  synthesisSource={brief.synthesis_source}
                  aiSummary={brief.ai_summary}
                  aiModel={brief.ai_model}
                  isSynthesizingAi={isSynthesizingAi}
                  selectedClusterKey={selectedCluster?.cluster_key ?? null}
                  searchQuery={searchQuery}
                  isSyncingTicket={isSyncingTicket}
                  onSelectCluster={setSelectedClusterKey}
                  onSetState={(key, state, hours) => void setClusterState(key, state, hours)}
                  onPolishWithAi={() => void synthesizeBriefAi()}
                  onSyncTicket={syncTicket}
                />
              ) : (
                <ClusterList
                  clusters={visibleClusters}
                  selectedClusterKey={selectedCluster?.cluster_key ?? null}
                  searchQuery={searchQuery}
                  pinnedTickets={pinnedTickets}
                  isSyncingTicket={isSyncingTicket}
                  onSelectCluster={setSelectedClusterKey}
                  onSetState={(key, state, hours) => void setClusterState(key, state, hours)}
                  onSyncTicket={syncTicket}
                  onUnpinTicket={(key) => void removePinnedTicket(key)}
                />
              )}
            </div>
            <div className="lg:col-span-7 lg:flex lg:min-h-0 lg:flex-col">
                <ClusterInspector
                  cluster={selectedCluster}
                  knownClusterKeys={knownClusterKeys}
                  triageBrief={
                    selectedCluster
                      ? (clusterTriageByKey[selectedCluster.cluster_key] ?? null)
                      : null
                  }
                  isTriaging={
                    selectedCluster !== null &&
                    triagingClusterKey === selectedCluster.cluster_key
                  }
                  requirementMd={
                    selectedCluster
                      ? (requirementByKey[selectedCluster.cluster_key] ?? null)
                      : null
                  }
                  isHydratingRequirement={
                    selectedCluster !== null &&
                    generatingRequirementKey === selectedCluster.cluster_key
                  }
                  prCommentsByKey={prCommentsByKey}
                  loadingPrCommentsKey={loadingPrCommentsKey}
                  note={
                    selectedCluster
                      ? (notesByCluster[selectedCluster.cluster_key] ?? null)
                      : null
                  }
                  isSavingNote={
                    selectedCluster !== null &&
                    savingNoteKey === selectedCluster.cluster_key
                  }
                  isSyncingTicket={isSyncingTicket}
                  onEnsurePrComments={ensurePrComments}
                  onSelectCluster={setSelectedClusterKey}
                  onSetState={(key, state, hoursOrIso) => void setClusterState(key, state, hoursOrIso)}
                  onRequestTriage={(key) => void triageClusterAi(key)}
                  onDismissTriage={dismissClusterTriage}
                  onSaveNote={saveClusterNote}
                  onSyncTicket={syncTicket}
                />
            </div>
          </section>
        )}
      </main>

      <AskAiDrawer
        isOpen={isAskOpen}
        aiStatus={aiStatus}
        isAsking={isAskingAi}
        history={askHistory}
        knownClusterKeys={knownClusterKeys}
        onClose={() => setAskOpen(false)}
        onAsk={askAi}
        onRetry={retryAskEntry}
        onClearHistory={clearAskHistory}
        onSelectCluster={(key) => {
          setActiveTab('all');
          setSelectedClusterKey(key);
        }}
      />

      <ConnectorSlideOver
        isOpen={isConfigOpen}
        config={connectorConfig}
        diagnostics={connectorDiagnostics}
        isSyncing={isSyncing}
        onClose={() => setConfigOpen(false)}
        onSaveAndSync={saveConfigAndSync}
      />

      <CommandPalette
        isOpen={isPaletteOpen}
        clusters={brief?.clusters ?? []}
        isSyncingTicket={isSyncingTicket}
        onClose={() => setPaletteOpen(false)}
        onSelectCluster={(key) => {
          setActiveTab('all');
          setSelectedClusterKey(key);
        }}
        onSyncTicket={syncTicket}
        onCopyStandup={handleCopyStandup}
        onSyncAll={() => void syncNow()}
        onOpenAskAi={() => setAskOpen(true)}
        onOpenConfig={() => setConfigOpen(true)}
        onSwitchTab={setActiveTab}
        onCycleTheme={handleCycleTheme}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          onClick={clearToast}
          title="Click to dismiss"
          className="tb-toast-in fixed bottom-4 right-4 z-50 inline-flex cursor-pointer items-center gap-2 rounded-[12px] bg-[var(--tb-surface)] px-4 py-2.5 text-xs font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-overlay)]"
        >
          <span className="h-2 w-2 rounded-full bg-[var(--tb-sticker-green)]" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
