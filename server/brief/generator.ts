import fs from 'node:fs';
import path from 'node:path';
import { classifyJiraIssueType, mapJiraStatusToUserState } from '../../shared/jira-meta.js';
import { isActivelySnoozed, parseMetadata, scoreAndBucketClusters } from '../../shared/scoring.js';
import type { TodayBrief, WorkCluster } from '../../shared/types.js';
import { getConnectorDiagnostics } from '../connectors/sync-service.js';
import type { TodayBriefDatabase } from '../db/database.js';
import { synthesizeExecutionSequence } from './synthesizer.js';

export function renderBriefMarkdown(brief: TodayBrief): string {
  const lines: string[] = [
    `# TodayBrief — ${brief.date}`,
    '',
    `- **Sprint:** ${brief.sprint}`,
    `- **Mode:** ${brief.mode} (${brief.synthesis_source})`,
    `- **Generated:** ${brief.generated_at}`,
    `- **Must Act Today:** ${brief.stats.must_act_today} | **PRs & Reviews:** ${brief.stats.prs_and_reviews} | **Waiting:** ${brief.stats.waiting_blocked}`,
    '',
    '## Must Act Today (Execution Sequence)',
    '',
  ];

  if (brief.ai_summary) {
    lines.push(`> **AI Focus (${brief.ai_model ?? 'llm'}):** ${brief.ai_summary}`, '');
  }

  if (brief.execution_sequence.length === 0) {
    lines.push('_All priority items are cleared or snoozed._', '');
  } else {
    for (const step of brief.execution_sequence) {
      const secondary = step.secondary_links
        .map((l) => `[${l.label}](${l.url})`)
        .join(' · ');
      const extraLinks = secondary ? ` · ${secondary}` : '';
      const typeInfo = classifyJiraIssueType(step.issue_type, step.is_subtask);
      const typeTag = typeInfo ? ` [${typeInfo.compactLabel}]` : '';
      lines.push(
        `${step.rank}. **[${step.canonical_id}](${step.url})**${typeTag} (Score \`${step.score}\` · ${step.reasons.join(', ')}) — ${step.title}`,
      );
      lines.push(`   - ${step.rationale}${extraLinks}`);
    }
    lines.push('');
  }

  if (brief.buckets.prs_and_reviews.length > 0) {
    lines.push('## PRs & Code Reviews', '');
    for (const c of brief.buckets.prs_and_reviews) {
      const typeInfo = classifyJiraIssueType(c.issue_type, c.is_subtask);
      const typeTag = typeInfo ? ` [${typeInfo.compactLabel}]` : '';
      lines.push(`- **[${c.display_id}](${c.primary_url})**${typeTag} (${c.score}) — ${c.title} [${c.reasons.join(', ') || c.status}]`);
    }
    lines.push('');
  }

  if (brief.buckets.waiting_blocked.length > 0) {
    lines.push('## Waiting / Blocked', '');
    for (const c of brief.buckets.waiting_blocked) {
      const typeInfo = classifyJiraIssueType(c.issue_type, c.is_subtask);
      const typeTag = typeInfo ? ` [${typeInfo.compactLabel}]` : '';
      lines.push(`- **[${c.display_id}](${c.primary_url})**${typeTag} (${c.score}) — ${c.title} [${c.reasons.join(', ') || c.status}]`);
    }
    lines.push('');
  }

  if (brief.buckets.fyi_signals.length > 0) {
    lines.push('## FYI / Recent Signals', '');
    for (const c of brief.buckets.fyi_signals) {
      const typeInfo = classifyJiraIssueType(c.issue_type, c.is_subtask);
      const typeTag = typeInfo ? ` [${typeInfo.compactLabel}]` : '';
      lines.push(`- **[${c.display_id}](${c.primary_url})**${typeTag} — ${c.title} (${c.status})`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

interface SprintBucketStat {
  count: number;
  latestEndDate: string;
}

function recordSprintStat(
  map: Map<string, SprintBucketStat>,
  sprintName: string,
  endDate?: string,
): void {
  const prev = map.get(sprintName);
  const candidateEnd = endDate ?? '';
  if (!prev) {
    map.set(sprintName, { count: 1, latestEndDate: candidateEnd });
  } else {
    map.set(sprintName, {
      count: prev.count + 1,
      latestEndDate:
        candidateEnd.localeCompare(prev.latestEndDate) > 0
          ? candidateEnd
          : prev.latestEndDate,
    });
  }
}

function pickBestSprint(stats: Map<string, SprintBucketStat>): string | null {
  let bestName: string | null = null;
  let bestStat: SprintBucketStat | null = null;
  for (const [name, stat] of stats.entries()) {
    if (
      !bestStat ||
      stat.count > bestStat.count ||
      (stat.count === bestStat.count &&
        (stat.latestEndDate.localeCompare(bestStat.latestEndDate) > 0 ||
          (stat.latestEndDate === bestStat.latestEndDate &&
            name.localeCompare(bestName ?? '') > 0)))
    ) {
      bestName = name;
      bestStat = stat;
    }
  }
  return bestName;
}

export function resolveBriefSprintName(
  clusters: WorkCluster[],
  fallbackSprintName: string,
  mode: 'mock' | 'live',
  now: Date = new Date(),
): string {
  const currentActiveCounts = new Map<string, SprintBucketStat>();
  const activeCounts = new Map<string, SprintBucketStat>();
  const openAnyCounts = new Map<string, SprintBucketStat>();
  const allAnyCounts = new Map<string, SprintBucketStat>();
  const nowMs = now.getTime();

  for (const cluster of clusters) {
    const clusterIsDone = cluster.user_state === 'done';
    for (const item of cluster.items) {
      if (item.source !== 'jira') continue;
      const meta = parseMetadata(item.raw_metadata_json);
      const sprintName = meta.sprint?.trim();
      if (!sprintName) continue;

      recordSprintStat(allAnyCounts, sprintName, meta.sprintEndDate);

      const jiraDone =
        clusterIsDone ||
        mapJiraStatusToUserState(item.status, meta.statusCategory) === 'done';
      if (jiraDone) continue;

      recordSprintStat(openAnyCounts, sprintName, meta.sprintEndDate);

      if (meta.sprintActive === true) {
        recordSprintStat(activeCounts, sprintName, meta.sprintEndDate);
        const endMs = meta.sprintEndDate ? Date.parse(meta.sprintEndDate) : Number.NaN;
        if (!meta.sprintEndDate || Number.isNaN(endMs) || endMs >= nowMs) {
          recordSprintStat(currentActiveCounts, sprintName, meta.sprintEndDate);
        }
      }
    }
  }

  const currentWinner = pickBestSprint(currentActiveCounts);
  if (currentWinner) return currentWinner;

  const activeWinner = pickBestSprint(activeCounts);
  if (activeWinner) return activeWinner;

  if (mode === 'live') {
    const openWinner = pickBestSprint(openAnyCounts);
    if (openWinner) return openWinner;

    const anyWinner = pickBestSprint(allAnyCounts);
    if (anyWinner) return anyWinner;
  }

  return fallbackSprintName;
}

export async function generateTodayBrief(
  db: TodayBriefDatabase,
  options: {
    now?: Date;
    writeFiles?: boolean;
    dataDir?: string;
    synthesizeWithAi?: boolean;
  } = {},
): Promise<TodayBrief> {
  const now = options.now ?? new Date();
  const config = db.getConnectorConfig();
  const clusterInputs = db.listClusterInputs();
  const { clusters, buckets } = scoreAndBucketClusters(clusterInputs, now);
  const { steps, source, ai_summary, ai_model } = await synthesizeExecutionSequence(
    buckets.must_act_today,
    { db, forceAi: options.synthesizeWithAi === true },
  );
  const connectors = getConnectorDiagnostics(db, config);

  const lastSyncedAt =
    connectors
      .map((c) => c.last_synced_at)
      .filter((d): d is string => d !== null)
      .sort()
      .at(-1) ?? null;

  const doneSnoozedCount = clusters.filter(
    (c) => c.user_state === 'done' || isActivelySnoozed(c.user_state, c.snoozed_until, now),
  ).length;

  const brief: TodayBrief = {
    generated_at: now.toISOString(),
    date: now.toISOString().slice(0, 10),
    mode: config.mode,
    sprint: resolveBriefSprintName(clusters, config.sprintName, config.mode, now),
    synthesis_source: source,
    ai_summary,
    ai_model,
    execution_sequence: steps,
    buckets,
    clusters,
    stats: {
      total_clusters: clusters.length,
      must_act_today: buckets.must_act_today.length,
      prs_and_reviews: buckets.prs_and_reviews.length,
      waiting_blocked: buckets.waiting_blocked.length,
      fyi_signals: buckets.fyi_signals.length,
      done_snoozed: doneSnoozedCount,
      last_synced_at: lastSyncedAt,
    },
    connectors,
  };

  if (options.writeFiles !== false) {
    const outDir = path.resolve(options.dataDir ?? 'data');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'today_brief.json'), JSON.stringify(brief, null, 2), 'utf8');
    fs.writeFileSync(path.join(outDir, 'today_brief.md'), renderBriefMarkdown(brief), 'utf8');
  }

  return brief;
}
