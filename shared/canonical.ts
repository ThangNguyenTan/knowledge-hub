export const JIRA_KEY_REGEX = /\b([A-Z]{2,10}-\d+)\b/g;

/**
 * Extracts unique Jira issue keys (e.g. WFM-1234) in order of first appearance.
 */
export function extractJiraKeys(...texts: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const text of texts) {
    if (!text) continue;
    const regex = new RegExp(JIRA_KEY_REGEX.source, 'g');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const key = match[1];
      if (key && !seen.has(key)) {
        seen.add(key);
        result.push(key);
      }
    }
  }

  return result;
}

export function jiraCanonicalKey(issueKey: string): string {
  return `jira:${issueKey.trim().toUpperCase()}`;
}

/**
 * Normalizes a Jira ticket ID, canonical key (`jira:WFM-1234`), or browse URL
 * into an uppercase Jira issue key (e.g. `WFM-1234`), or returns null if invalid.
 */
export function normalizeJiraIssueKey(input: string): string | null {
  const normalized = input.trim().toUpperCase();
  if (!normalized) return null;
  const regex = new RegExp(JIRA_KEY_REGEX.source);
  const match = regex.exec(normalized);
  return match?.[1] ?? null;
}

export function bitbucketCanonicalKey(repoSlug: string, prId: number): string {
  return `bb:${repoSlug.trim().toLowerCase()}#${prId}`;
}

/**
 * Resolves the unified Work Cluster key. If the item is a Jira issue or any
 * context text references a Jira key, clusters under `jira:<KEY>`.
 * Otherwise falls back to the item's own canonicalKey.
 */
export function resolveClusterKey(
  canonicalKey: string,
  ...contextTexts: Array<string | null | undefined>
): string {
  if (canonicalKey.startsWith('jira:')) {
    return canonicalKey;
  }
  const keys = extractJiraKeys(...contextTexts);
  const primaryKey = keys[0];
  if (primaryKey) {
    return jiraCanonicalKey(primaryKey);
  }
  return canonicalKey;
}

/**
 * Formats a canonical key into a concise human-scannable ID (`WFM-1234` or `PR #842`).
 */
export function displayIdFromCanonical(canonicalKey: string): string {
  if (canonicalKey.startsWith('jira:')) {
    return canonicalKey.slice('jira:'.length);
  }
  if (canonicalKey.startsWith('bb:')) {
    const hashIndex = canonicalKey.lastIndexOf('#');
    if (hashIndex !== -1) {
      return `PR #${canonicalKey.slice(hashIndex + 1)}`;
    }
    return canonicalKey.slice('bb:'.length);
  }
  return canonicalKey;
}

/**
 * Deterministic time-windowed fingerprint for cross-source event deduplication.
 */
export function buildEventFingerprint(
  canonicalKey: string,
  eventType: string,
  occurredAtIso: string,
  windowMinutes = 15,
): string {
  const parsedMs = Date.parse(occurredAtIso);
  const safeMs = Number.isNaN(parsedMs) ? 0 : parsedMs;
  const safeWindow =
    Number.isFinite(windowMinutes) && windowMinutes > 0 ? windowMinutes : 15;
  const bucketMs = safeWindow * 60_000;
  const bucket = Math.floor(safeMs / bucketMs);
  return `${canonicalKey}::${eventType.toLowerCase()}::${bucket}`;
}
