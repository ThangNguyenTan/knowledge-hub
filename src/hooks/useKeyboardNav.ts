import { useEffect, type RefObject } from 'react';
import type { WorkCluster } from '../../shared/types.js';
import type { ViewTab } from '../store/useBriefStore.js';

interface KeyboardNavOptions {
  visibleClusters: WorkCluster[];
  selectedClusterKey: string | null;
  isConfigOpen: boolean;
  isAskOpen: boolean;
  isPaletteOpen: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onSelectCluster: (key: string) => void;
  onToggleDone: (cluster: WorkCluster) => void;
  onToggleSnooze: (cluster: WorkCluster) => void;
  onSync: () => void;
  onSwitchTab: (tab: ViewTab) => void;
  onCloseConfig: () => void;
  onToggleAskAi: () => void;
  onCloseAskAi: () => void;
  onTogglePalette: () => void;
  onClosePalette: () => void;
  onCycleTheme: () => void;
}

const TAB_ORDER: ViewTab[] = [
  'today_focus',
  'all',
  'prs_reviews',
  'waiting',
  'done_snoozed',
  'setup_keys',
];

export function useKeyboardNav({
  visibleClusters,
  selectedClusterKey,
  isConfigOpen,
  isAskOpen,
  isPaletteOpen,
  searchInputRef,
  onSelectCluster,
  onToggleDone,
  onToggleSnooze,
  onSync,
  onSwitchTab,
  onCloseConfig,
  onToggleAskAi,
  onCloseAskAi,
  onTogglePalette,
  onClosePalette,
  onCycleTheme,
}: KeyboardNavOptions): void {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onTogglePalette();
        return;
      }

      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (e.key === 'Escape') {
        if (isPaletteOpen) {
          onClosePalette();
          return;
        }
        if (isAskOpen) {
          onCloseAskAi();
          return;
        }
        if (isConfigOpen) {
          onCloseConfig();
          return;
        }
        if (isInput && target) {
          target.blur();
        }
        return;
      }

      if (isPaletteOpen || isInput || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === 'a') {
        e.preventDefault();
        onToggleAskAi();
        return;
      }

      if (e.key === 't') {
        e.preventDefault();
        onCycleTheme();
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.key === 'r') {
        e.preventDefault();
        onSync();
        return;
      }

      if (['1', '2', '3', '4', '5', '6'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        const tab = TAB_ORDER[idx];
        if (tab) {
          e.preventDefault();
          onSwitchTab(tab);
        }
        return;
      }

      if (visibleClusters.length === 0) return;
      const currentIdx = visibleClusters.findIndex(
        (c) => c.cluster_key === selectedClusterKey,
      );

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx =
          currentIdx < 0 ? 0 : Math.min(visibleClusters.length - 1, currentIdx + 1);
        const next = visibleClusters[nextIdx];
        if (next) onSelectCluster(next.cluster_key);
        return;
      }

      if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = currentIdx < 0 ? 0 : Math.max(0, currentIdx - 1);
        const prev = visibleClusters[prevIdx];
        if (prev) onSelectCluster(prev.cluster_key);
        return;
      }

      const activeCluster =
        currentIdx >= 0 ? visibleClusters[currentIdx] : visibleClusters[0];
      if (!activeCluster) return;

      if (e.key === 'x') {
        e.preventDefault();
        onToggleDone(activeCluster);
        return;
      }

      if (e.key === 's') {
        e.preventDefault();
        onToggleSnooze(activeCluster);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    visibleClusters,
    selectedClusterKey,
    isConfigOpen,
    isAskOpen,
    isPaletteOpen,
    searchInputRef,
    onSelectCluster,
    onToggleDone,
    onToggleSnooze,
    onSync,
    onSwitchTab,
    onCloseConfig,
    onToggleAskAi,
    onCloseAskAi,
    onTogglePalette,
    onClosePalette,
    onCycleTheme,
  ]);
}
