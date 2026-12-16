import { describe, expect, it } from 'vitest';
import { classifyJiraIssueType } from '../shared/jira-meta.js';
import { scoreAndBucketClusters, scoreWorkItem } from '../shared/scoring.js';
import type { WorkItem } from '../shared/types.js';

const NOW = new Date('2026-12-07T12:00:00.000Z');

function makeItem(overrides: Partial<WorkItem>): WorkItem {
  return {
    id: 'item-1',
    canonical_key: 'jira:WFM-1',
    cluster_key: 'jira:WFM-1',
    source: 'jira',
    type: 'issue',
    title: 'Sample work item',
    url: 'https://acme.atlassian.net/browse/WFM-1',
    status: 'In Progress',
    priority_label: 'Medium',
    role: 'assignee',
    due_date: null,
    updated_at: '2026-12-07T10:00:00.000Z',
    last_actor: 'You',
    raw_metadata_json: JSON.stringify({ sprintActive: true }),
    user_state: 'active',
    snoozed_until: null,
    ...overrides,
  };
}

describe('deterministic priority scorer', () => {
  it('scores +100 for authored PR with FAILED build or NEEDS_WORK', () => {
    const item = makeItem({
      canonical_key: 'bb:repo#842',
      source: 'bitbucket',
      type: 'ci_failure',
      role: 'author',
      status: 'OPEN',
      raw_metadata_json: JSON.stringify({
        buildStatus: 'FAILED',
        approvalStatus: 'NEEDS_WORK',
      }),
    });
    const scored = scoreWorkItem(item, NOW);
    expect(scored.score).toBe(100);
    expect(scored.reasons).toEqual(['Build Failed', 'Needs Work']);
  });

  it('scores +90 for Blocker or Due Today Jira ticket assigned to me', () => {
    const item = makeItem({
      priority_label: 'Blocker',
      due_date: '2026-12-07',
      status: 'Selected for Development',
    });
    const scored = scoreWorkItem(item, NOW);
    // +90 (Blocker + Due Today) + 60 (Active Sprint)
    expect(scored.score).toBe(150);
    expect(scored.reasons).toContain('Blocker');
    expect(scored.reasons).toContain('Due Today');
  });

  it('scores +80 for unapproved PR review > 4h old', () => {
    const item = makeItem({
      canonical_key: 'bb:repo#851',
      source: 'bitbucket',
      type: 'review_request',
      role: 'reviewer',
      status: 'OPEN',
      updated_at: '2026-12-07T05:00:00.000Z', // 7h ago
      raw_metadata_json: JSON.stringify({ approvalStatus: 'UNAPPROVED' }),
    });
    const scored = scoreWorkItem(item, NOW);
    expect(scored.score).toBe(80);
    expect(scored.reasons).toEqual(['Reviewer > 7h']);
  });

  it('applies -50 for active snooze, 0 penalty for expired snooze, and -1000 for done', () => {
    const base = makeItem({ status: 'In Progress' }); // +60
    const snoozed = scoreWorkItem(
      { ...base, user_state: 'snoozed', snoozed_until: '2026-12-07T16:00:00.000Z' },
      NOW,
    );
    expect(snoozed.score).toBe(10);
    expect(snoozed.reasons).toContain('Snoozed');

    const expiredSnooze = scoreWorkItem(
      { ...base, user_state: 'snoozed', snoozed_until: '2026-12-07T11:00:00.000Z' },
      NOW,
    );
    expect(expiredSnooze.score).toBe(60);

    const done = scoreWorkItem({ ...base, user_state: 'done' }, NOW);
    expect(done.score).toBe(-940);
    expect(done.reasons).toContain('Done');
  });

  it('hard-caps must_act_today at 5 items and assigns remaining items to proper buckets', () => {
    const clustersInput = Array.from({ length: 7 }, (_, i) => ({
      cluster_key: `jira:WFM-${100 + i}`,
      user_state: 'active' as const,
      snoozed_until: null,
      items: [
        makeItem({
          id: `i-${i}`,
          canonical_key: `jira:WFM-${100 + i}`,
          cluster_key: `jira:WFM-${100 + i}`,
          priority_label: i < 2 ? 'Blocker' : 'Medium',
        }),
      ],
      events: [],
    }));

    const { buckets } = scoreAndBucketClusters(clustersInput, NOW);
    expect(buckets.must_act_today).toHaveLength(5);
    expect(buckets.must_act_today[0]?.score).toBe(150);
  });

  it('classifies Jira issue types and propagates issue_type & is_subtask onto WorkCluster without altering scores', () => {
    expect(classifyJiraIssueType('Bug')?.category).toBe('bug');
    expect(classifyJiraIssueType('Feature')?.category).toBe('feature');
    expect(classifyJiraIssueType('Story')?.category).toBe('story');
    expect(classifyJiraIssueType('Task')?.category).toBe('task');
    expect(classifyJiraIssueType('Epic')?.category).toBe('epic');
    expect(classifyJiraIssueType('Spike')?.category).toBe('spike');
    expect(classifyJiraIssueType('Sub-task')?.category).toBe('subtask');

    const implTask = classifyJiraIssueType('Implementation task', true);
    expect(implTask?.category).toBe('subtask');
    expect(implTask?.compactLabel).toBe('Sub-task');
    expect(implTask?.detailedLabel).toBe('Sub-task · Implementation task');

    const { clusters } = scoreAndBucketClusters(
      [
        {
          cluster_key: 'jira:WFM-500',
          user_state: 'active',
          snoozed_until: null,
          items: [
            makeItem({
              canonical_key: 'jira:WFM-500',
              cluster_key: 'jira:WFM-500',
              raw_metadata_json: JSON.stringify({
                sprintActive: true,
                issueType: 'Implementation task',
                isSubtask: true,
              }),
            }),
          ],
          events: [],
        },
      ],
      NOW,
    );

    expect(clusters[0]?.issue_type).toBe('Implementation task');
    expect(clusters[0]?.is_subtask).toBe(true);
    expect(clusters[0]?.score).toBe(60);
  });
});
