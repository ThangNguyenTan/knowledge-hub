import { describe, expect, it } from 'vitest';
import {
  computeSnoozePreset,
  formatCountdown,
  formatIntervalLabel,
  formatLiveElapsed,
} from '../src/lib/format.js';
import { buildStandupMarkdown } from '../shared/standup.js';
import { scoreAndBucketClusters } from '../shared/scoring.js';
import type { TodayBrief } from '../shared/types.js';

describe('formatLiveElapsed', () => {
  const baseIso = '2026-12-09T10:00:00.000Z';
  const baseMs = Date.parse(baseIso);

  it('handles null, invalid, and future timestamps', () => {
    expect(formatLiveElapsed(null, baseMs)).toBe('never');
    expect(formatLiveElapsed('not-a-date', baseMs)).toBe('unknown');
    expect(formatLiveElapsed(baseIso, baseMs - 5000)).toBe('0s ago');
  });

  it('formats second-by-second boundaries accurately', () => {
    expect(formatLiveElapsed(baseIso, baseMs)).toBe('0s ago');
    expect(formatLiveElapsed(baseIso, baseMs + 1000)).toBe('1s ago');
    expect(formatLiveElapsed(baseIso, baseMs + 59_000)).toBe('59s ago');
    expect(formatLiveElapsed(baseIso, baseMs + 60_000)).toBe('1m 00s ago');
    expect(formatLiveElapsed(baseIso, baseMs + 65_000)).toBe('1m 05s ago');
    expect(formatLiveElapsed(baseIso, baseMs + 3599_000)).toBe('59m 59s ago');
    expect(formatLiveElapsed(baseIso, baseMs + 3600_000)).toBe('1h 00m 00s ago');
    expect(formatLiveElapsed(baseIso, baseMs + (2 * 3600 + 3 * 60 + 4) * 1000)).toBe('2h 03m 04s ago');
    expect(formatLiveElapsed(baseIso, baseMs + (47 * 3600 + 59 * 60 + 59) * 1000)).toBe('47h 59m 59s ago');
    expect(formatLiveElapsed(baseIso, baseMs + 48 * 3600 * 1000)).toBe('2d 0h ago');
  });

  it('produces a distinct string on every 1-second tick below 48h', () => {
    const samples = [0, 1, 58, 59, 60, 61, 3599, 3600, 3601];
    for (const sec of samples) {
      const a = formatLiveElapsed(baseIso, baseMs + sec * 1000);
      const b = formatLiveElapsed(baseIso, baseMs + (sec + 1) * 1000);
      expect(a).not.toBe(b);
    }
  });
});

describe('formatCountdown & formatIntervalLabel', () => {
  const nowMs = Date.parse('2026-12-09T10:00:00.000Z');

  it('formats countdown across off, seconds, minutes, and hours', () => {
    expect(formatCountdown(null, nowMs)).toBe('Off');
    expect(formatCountdown('invalid', nowMs)).toBe('Off');
    expect(formatCountdown('2026-12-09T09:59:55.000Z', nowMs)).toBe('0s');
    expect(formatCountdown('2026-12-09T10:00:45.000Z', nowMs)).toBe('45s');
    expect(formatCountdown('2026-12-09T10:05:09.000Z', nowMs)).toBe('5m 09s');
    expect(formatCountdown('2026-12-09T11:30:00.000Z', nowMs)).toBe('1h 30m');
  });

  it('formats interval labels cleanly', () => {
    expect(formatIntervalLabel(0)).toBe('Off');
    expect(formatIntervalLabel(-5)).toBe('Off');
    expect(formatIntervalLabel(15)).toBe('15m');
    expect(formatIntervalLabel(60)).toBe('1h');
    expect(formatIntervalLabel(90)).toBe('1h 30m');
    expect(formatIntervalLabel(120)).toBe('2h');
  });

  it('computes smart snooze presets (later_today, tomorrow_morning, next_monday)', () => {
    const fridayAfternoon = new Date(2026, 11, 11, 15, 30, 0, 0); // Fri Dec 11 2026 15:30 local
    expect(computeSnoozePreset('later_today', fridayAfternoon)).toBe(
      new Date(fridayAfternoon.getTime() + 3 * 3_600_000).toISOString(),
    );

    const tomorrow = new Date(computeSnoozePreset('tomorrow_morning', fridayAfternoon));
    expect(tomorrow.getDate()).toBe(12);
    expect(tomorrow.getHours()).toBe(9);
    expect(tomorrow.getMinutes()).toBe(0);

    const nextMon = new Date(computeSnoozePreset('next_monday', fridayAfternoon));
    expect(nextMon.getDay()).toBe(1);
    expect(nextMon.getDate()).toBe(14);
    expect(nextMon.getHours()).toBe(9);

    // If already Monday, next_monday jumps 7 days to next Monday
    const mondayMorning = new Date(2026, 11, 14, 10, 0, 0, 0);
    const monAfter = new Date(computeSnoozePreset('next_monday', mondayMorning));
    expect(monAfter.getDay()).toBe(1);
    expect(monAfter.getDate()).toBe(21);
  });

  it('builds standup markdown citing canonical IDs and private note snippets', () => {
    const now = new Date('2026-12-15T08:00:00.000Z');
    const { clusters, buckets } = scoreAndBucketClusters(
      [
        {
          cluster_key: 'jira:WFM-100',
          user_state: 'done',
          snoozed_until: null,
          events: [],
          items: [
            {
              id: 'jira-100',
              canonical_key: 'jira:WFM-100',
              cluster_key: 'jira:WFM-100',
              source: 'jira',
              type: 'issue',
              title: 'Ship header layout',
              url: 'https://jira.schwarz/browse/WFM-100',
              status: 'Done',
              priority_label: 'Medium',
              role: 'assignee',
              due_date: null,
              updated_at: '2026-12-15T06:00:00.000Z',
              last_actor: null,
              raw_metadata_json: '{}',
              user_state: 'done',
              snoozed_until: null,
            },
          ],
        },
        {
          cluster_key: 'jira:WFM-200',
          user_state: 'in_progress',
          snoozed_until: null,
          events: [],
          items: [
            {
              id: 'jira-200',
              canonical_key: 'jira:WFM-200',
              cluster_key: 'jira:WFM-200',
              source: 'jira',
              type: 'issue',
              title: 'Fix OAuth PKCE refresh',
              url: 'https://jira.schwarz/browse/WFM-200',
              status: 'In Progress',
              priority_label: 'Blocker',
              role: 'assignee',
              due_date: null,
              updated_at: '2026-12-15T07:00:00.000Z',
              last_actor: null,
              raw_metadata_json: '{}',
              user_state: 'in_progress',
              snoozed_until: null,
            },
          ],
        },
      ],
      now,
    );

    const brief: TodayBrief = {
      generated_at: now.toISOString(),
      date: '2026-12-15',
      mode: 'live',
      sprint: 'Sprint 46',
      synthesis_source: 'deterministic',
      execution_sequence: [],
      buckets,
      clusters,
      stats: {
        total_clusters: 2,
        must_act_today: 1,
        prs_and_reviews: 0,
        waiting_blocked: 0,
        fyi_signals: 0,
        done_snoozed: 1,
        last_synced_at: now.toISOString(),
      },
      connectors: [],
    };

    const { markdown, itemCount } = buildStandupMarkdown(
      brief,
      { 'jira:WFM-200': { content: 'Check Safari beforeunload edge case' } },
      now,
    );
    expect(itemCount).toBeGreaterThanOrEqual(2);
    expect(markdown).toContain('**WFM-100** Ship header layout');
    expect(markdown).toContain('**WFM-200** Fix OAuth PKCE refresh');
    expect(markdown).toContain('Note: Check Safari beforeunload edge case');
  });
});
