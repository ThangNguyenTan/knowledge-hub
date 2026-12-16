import { z } from 'zod';
import { displayIdFromCanonical } from '../../shared/canonical.js';
import { parseMetadata } from '../../shared/scoring.js';
import type { ExecutionStep, SecondaryLink, WorkCluster } from '../../shared/types.js';
import { chatCompleteJson, resolveAiRuntimeConfig } from '../ai/omniroute.js';
import type { TodayBriefDatabase } from '../db/database.js';

const LlmBriefSynthesisSchema = z.object({
  summary: z.string().nullable().optional(),
  rationales: z.record(z.string(), z.string()),
});

function buildDeterministicRationale(cluster: WorkCluster): string {
  const topItem = cluster.items[0];
  if (!topItem) return `Act on ${cluster.display_id}.`;

  const meta = parseMetadata(topItem.raw_metadata_json);

  if (meta.buildStatus === 'FAILED' && meta.approvalStatus === 'NEEDS_WORK') {
    return `Unblock ${topItem.display_id} (${cluster.display_id}): CI build failed and reviewer requested changes.`;
  }
  if (meta.buildStatus === 'FAILED') {
    return `Fix failing CI pipeline on ${topItem.display_id} (${cluster.display_id}) before other sprint work.`;
  }
  if (meta.approvalStatus === 'NEEDS_WORK') {
    return `Address Needs Work review feedback on ${topItem.display_id} (${cluster.display_id}).`;
  }
  if (
    cluster.reasons.includes('Blocker') ||
    cluster.reasons.includes('Highest Priority') ||
    cluster.reasons.includes('Due Today') ||
    cluster.reasons.includes('Overdue')
  ) {
    return `Resolve ${cluster.display_id} (${cluster.reasons.slice(0, 2).join(', ')}) assigned to you.`;
  }

  const reviewReason = cluster.reasons.find((r) => r.startsWith('Reviewer >'));
  if (reviewReason) {
    return `Unblock teammate PR ${topItem.display_id} (${cluster.display_id}) — waiting ${reviewReason.replace('Reviewer > ', '')}.`;
  }

  if (cluster.reasons.includes('Direct @mention')) {
    const actor = topItem.last_actor ?? 'Teammate';
    return `Reply to ${actor}'s direct @mention on ${cluster.display_id}.`;
  }

  return `Continue active sprint execution on ${cluster.display_id} (${cluster.status}).`;
}

function buildSecondaryLinks(cluster: WorkCluster, primaryUrl: string): SecondaryLink[] {
  const seen = new Set<string>([primaryUrl]);
  const links: SecondaryLink[] = [];

  for (const item of cluster.items) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    links.push({
      label: displayIdFromCanonical(item.canonical_key),
      url: item.url,
    });
  }

  return links;
}

export interface SynthesizeOptions {
  db?: TodayBriefDatabase;
  forceAi?: boolean;
}

/**
 * Builds the 1–5 Execution Sequence from ALREADY deterministically scored clusters.
 * Optional AI synthesis (OmniRoute / OpenAI) only refines rationale text & adds a brief summary;
 * it NEVER drops or reorders deterministic priority ranks.
 */
export async function synthesizeExecutionSequence(
  mustActClusters: WorkCluster[],
  options: SynthesizeOptions = {},
): Promise<{
  steps: ExecutionStep[];
  source: 'deterministic' | 'llm';
  ai_summary: string | null;
  ai_model: string | null;
}> {
  const baseSteps: ExecutionStep[] = mustActClusters.slice(0, 5).map((cluster, idx) => {
    const topItem = cluster.items[0]!;
    const canonicalId = cluster.display_id;
    return {
      rank: idx + 1,
      cluster_key: cluster.cluster_key,
      item_id: topItem.id,
      canonical_id: canonicalId,
      title: cluster.title,
      url: cluster.primary_url,
      score: cluster.score,
      reasons: cluster.reasons.slice(0, 3),
      rationale: buildDeterministicRationale(cluster),
      issue_type: cluster.issue_type ?? null,
      is_subtask: cluster.is_subtask ?? false,
      user_state: cluster.user_state,
      secondary_links: buildSecondaryLinks(cluster, cluster.primary_url),
    };
  });

  if (baseSteps.length === 0) {
    return { steps: baseSteps, source: 'deterministic', ai_summary: null, ai_model: null };
  }

  const signature = baseSteps.map((s) => `${s.cluster_key}:${s.score}`).join('|');

  if (!options.forceAi) {
    const cached = options.db?.getAiBriefCache();
    if (cached && cached.signature === signature) {
      const steps = baseSteps.map((step) => {
        const line = cached.rationales[step.cluster_key];
        return line && line.trim().length > 0 ? { ...step, rationale: line.trim() } : step;
      });
      return {
        steps,
        source: 'llm',
        ai_summary: cached.summary,
        ai_model: cached.model,
      };
    }
    return { steps: baseSteps, source: 'deterministic', ai_summary: null, ai_model: null };
  }

  const aiConfig = resolveAiRuntimeConfig();
  if (!aiConfig.ready) {
    return { steps: baseSteps, source: 'deterministic', ai_summary: null, ai_model: null };
  }

  try {
    const promptPayload = baseSteps.map((s) => ({
      cluster_key: s.cluster_key,
      rank: s.rank,
      canonical_id: s.canonical_id,
      issue_type: s.issue_type ?? null,
      is_subtask: s.is_subtask ?? false,
      title: s.title,
      score: s.score,
      reasons: s.reasons,
      fallback: s.rationale,
    }));

    const res = await chatCompleteJson({
      db: options.db,
      feature: 'brief_synthesis',
      system:
        'You are a terse engineering chief-of-staff. Return ONLY valid JSON: {"summary": "<1-2 crisp sentences summarizing today\'s top focus citing canonical IDs>", "rationales": {"<cluster_key>": "<1 concise concrete action sentence <= 130 chars citing canonical ID>"}}. Do not invent tasks or reorder ranks.',
      user: JSON.stringify(promptPayload),
      schema: LlmBriefSynthesisSchema,
      timeoutMs: 20_000,
    });

    const rationalesMap: Record<string, string> = {};
    const refined = baseSteps.map((step) => {
      const llmLine = res.data.rationales[step.cluster_key];
      if (llmLine && llmLine.trim().length > 0) {
        const clean = llmLine.trim();
        rationalesMap[step.cluster_key] = clean;
        return { ...step, rationale: clean };
      }
      return step;
    });

    const summary = res.data.summary?.trim() || null;
    options.db?.saveAiBriefCache({
      signature,
      model: res.model,
      summary,
      rationales: rationalesMap,
    });

    return {
      steps: refined,
      source: 'llm',
      ai_summary: summary,
      ai_model: res.model,
    };
  } catch {
    return { steps: baseSteps, source: 'deterministic', ai_summary: null, ai_model: null };
  }
}
