import { describe, expect, it } from 'vitest';
import {
  bitbucketCanonicalKey,
  buildEventFingerprint,
  displayIdFromCanonical,
  extractJiraKeys,
  jiraCanonicalKey,
  normalizeJiraIssueKey,
  resolveClusterKey,
} from '../shared/canonical.js';

describe('canonical keys & cross-source clustering', () => {
  it('formats Jira and Bitbucket canonical keys and display IDs', () => {
    expect(jiraCanonicalKey('wfm-1234')).toBe('jira:WFM-1234');
    expect(bitbucketCanonicalKey('WFM-BSD-Client-Next', 842)).toBe(
      'bb:wfm-bsd-client-next#842',
    );
    expect(displayIdFromCanonical('jira:WFM-1234')).toBe('WFM-1234');
    expect(displayIdFromCanonical('bb:wfm-bsd-client-next#842')).toBe('PR #842');
  });

  it('extracts unique Jira keys from PR titles, branches, and email bodies', () => {
    const keys = extractJiraKeys(
      'fix/WFM-1234-pkce-lock',
      '[Bitbucket] PR #842 WFM-1234 & CORE-99 duplicate WFM-1234',
    );
    expect(keys).toEqual(['WFM-1234', 'CORE-99']);
  });

  it('clusters Bitbucket PRs under linked Jira issue when key is present', () => {
    const prKey = bitbucketCanonicalKey('wfm-bsd-client-next', 842);
    expect(resolveClusterKey(prKey, 'fix/WFM-1234-pkce-refresh')).toBe('jira:WFM-1234');
    expect(resolveClusterKey(prKey, 'chore/tabular-mono-tokens')).toBe(prKey);
  });

  it('produces identical dedup fingerprints within the same 15-minute bucket', () => {
    const t1 = '2026-12-07T08:02:00.000Z';
    const t2 = '2026-12-07T08:11:30.000Z';
    const t3 = '2026-12-07T08:20:00.000Z';
    const fp1 = buildEventFingerprint('bb:repo#842', 'ci_failure', t1, 15);
    const fp2 = buildEventFingerprint('bb:repo#842', 'ci_failure', t2, 15);
    const fp3 = buildEventFingerprint('bb:repo#842', 'ci_failure', t3, 15);

    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fp3);
  });

  it('normalizes Jira ticket IDs from plain keys, canonical keys, and browse URLs', () => {
    expect(normalizeJiraIssueKey('scowfm-36665')).toBe('SCOWFM-36665');
    expect(normalizeJiraIssueKey('  jira:wfm-1234  ')).toBe('WFM-1234');
    expect(normalizeJiraIssueKey('https://jira.schwarz/browse/SCOWFM-999?focusedCommentId=1')).toBe(
      'SCOWFM-999',
    );
    expect(normalizeJiraIssueKey('not-a-ticket')).toBeNull();
    expect(normalizeJiraIssueKey('12345')).toBeNull();
    expect(normalizeJiraIssueKey('   ')).toBeNull();
  });
});
