import type { TodayBrief, WorkCluster } from './types.js';

function singleLineSnippet(text: string | undefined, maxLen = 110): string {
  if (!text) return '';
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1).trimEnd()}…` : collapsed;
}

function formatClusterBullet(
  cluster: WorkCluster,
  extra?: string,
  noteText?: string,
): string {
  const parts = [`- **${cluster.display_id}** ${cluster.title}`];
  if (extra) parts.push(`_(${extra})_`);
  const snippet = singleLineSnippet(noteText);
  if (snippet) parts.push(`— Note: ${snippet}`);
  return parts.join(' ');
}

/**
 * Generates a crisp Slack/Teams-ready daily standup update from the deterministic brief
 * and optional local private notes, citing canonical IDs (`WFM-1234`, `PR #842`).
 */
export function buildStandupMarkdown(
  brief: TodayBrief,
  notesByCluster: Record<string, { content: string }> = {},
  now: Date = new Date(),
): { markdown: string; itemCount: number } {
  const twoDaysAgoMs = now.getTime() - 48 * 3_600_000;
  const clusterMap = new Map(brief.clusters.map((c) => [c.cluster_key, c]));

  const doneRecent = brief.clusters
    .filter((c) => {
      if (c.user_state !== 'done') return false;
      const ms = Date.parse(c.updated_at);
      return Number.isNaN(ms) || ms >= twoDaysAgoMs;
    })
    .slice(0, 5);

  const focusLines: string[] = [];
  const seenFocus = new Set<string>();

  for (const c of brief.clusters) {
    if (c.user_state !== 'in_progress') continue;
    seenFocus.add(c.cluster_key);
    focusLines.push(
      formatClusterBullet(
        c,
        c.reasons[0] ?? 'In Progress',
        notesByCluster[c.cluster_key]?.content,
      ),
    );
    if (focusLines.length >= 5) break;
  }

  for (const step of brief.execution_sequence) {
    if (focusLines.length >= 5) break;
    if (seenFocus.has(step.cluster_key)) continue;
    seenFocus.add(step.cluster_key);
    const cluster = clusterMap.get(step.cluster_key);
    const note = singleLineSnippet(notesByCluster[step.cluster_key]?.content);
    const reason = step.reasons[0];
    const parts = [`- **${step.canonical_id}** ${step.title}`];
    if (reason) parts.push(`_(${reason})_`);
    if (note) parts.push(`— Note: ${note}`);
    else if (cluster && cluster.counts.bitbucket > 0 && step.secondary_links[0]) {
      parts.push(`(${step.secondary_links[0].label})`);
    }
    focusLines.push(parts.join(' '));
  }

  const blockerClusters: WorkCluster[] = [];
  const seenBlockers = new Set<string>();
  for (const c of brief.buckets.waiting_blocked) {
    if (seenBlockers.has(c.cluster_key)) continue;
    seenBlockers.add(c.cluster_key);
    blockerClusters.push(c);
  }
  for (const c of brief.clusters) {
    if (c.user_state === 'done' || seenBlockers.has(c.cluster_key)) continue;
    if (
      c.reasons.some((r) => {
        const l = r.toLowerCase();
        return l.includes('blocker') || l.includes('failed');
      })
    ) {
      seenBlockers.add(c.cluster_key);
      blockerClusters.push(c);
    }
  }
  const blockerLines = blockerClusters
    .slice(0, 4)
    .map((c) =>
      formatClusterBullet(
        c,
        c.reasons[0] ?? c.status,
        notesByCluster[c.cluster_key]?.content,
      ),
    );

  const lines: string[] = [
    `**Daily Standup — ${brief.date}** (${brief.sprint})`,
    '',
    '**Done recently**',
    ...(doneRecent.length > 0
      ? doneRecent.map((c) =>
          formatClusterBullet(c, undefined, notesByCluster[c.cluster_key]?.content),
        )
      : ['- _Nothing marked done yet_']),
    '',
    '**Today’s focus**',
    ...(focusLines.length > 0 ? focusLines : ['- _No active focus items_']),
    '',
    '**Blockers / Waiting**',
    ...(blockerLines.length > 0 ? blockerLines : ['- _None_']),
  ];

  const itemCount = doneRecent.length + focusLines.length + blockerLines.length;
  return { markdown: lines.join('\n'), itemCount };
}
