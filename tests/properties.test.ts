import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildEventFingerprint,
  displayIdFromCanonical,
  extractJiraKeys,
  resolveClusterKey,
} from '../shared/canonical.js';
import {
  buildJiraAttachmentProxyPath,
  convertJiraMarkupToMarkdown,
  extractPlainJiraText,
  mapJiraStatusToUserState,
  parseJiraSprintField,
  rewriteJiraAttachmentUrlsToProxy,
  selectPrimaryJiraSprint,
} from '../shared/jira-meta.js';
import {
  isActivelySnoozed,
  scoreAndBucketClusters,
  scoreWorkItem,
  type ClusterInput,
} from '../shared/scoring.js';
import type { SourceEvent, UserState, WorkItem } from '../shared/types.js';
import { runIncrementalSync } from '../server/connectors/sync-service.js';
import { TodayBriefDatabase } from '../server/db/database.js';

/**
 * Deterministic Mulberry32 PRNG for reproducible property-based testing.
 */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: readonly T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

const NOW = new Date('2026-12-09T12:00:00.000Z');

describe('Property-Based Tests for Formal Invariants & Past Bug Regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.JIRA_API_TOKEN;
  });

  it('Property 1: scoreAndBucketClusters obeys bucket partition, top-5 cap, citation soundness, and permutation invariance across 100 random workloads', () => {
    const rng = makeRng(20261209);
    const statuses = [
      'In Progress',
      'Selected for Development',
      'In Review',
      'Blocked',
      'New',
      'Done',
    ];
    const priorities = ['Blocker', 'Highest', 'High', 'Medium', 'Low', null];
    const userStates: UserState[] = ['active', 'in_progress', 'snoozed', 'done'];

    for (let trial = 0; trial < 100; trial += 1) {
      const clusterCount = 1 + Math.floor(rng() * 14);
      const inputs: ClusterInput[] = [];

      for (let c = 0; c < clusterCount; c += 1) {
        const key = `jira:WFM-${1000 + c}`;
        const userState = pick(userStates, rng);
        const snoozedOffset = rng() > 0.5 ? 7_200_000 : -7_200_000; // +2h future or -2h expired
        const snoozedUntil =
          userState === 'snoozed' ? new Date(NOW.getTime() + snoozedOffset).toISOString() : null;

        const itemCount = 1 + Math.floor(rng() * 3);
        const items: WorkItem[] = [];
        for (let i = 0; i < itemCount; i += 1) {
          const isJira = i === 0;
          const status = pick(statuses, rng);
          const hoursAgo = Math.floor(rng() * 48);
          items.push({
            id: `item-${c}-${i}`,
            canonical_key: isJira ? key : `bb:repo-${c}#${100 + i}`,
            cluster_key: key,
            source: isJira ? 'jira' : 'bitbucket',
            type: isJira ? 'issue' : pick(['pr', 'review_request', 'ci_failure'] as const, rng),
            title: `Work item ${c}-${i}`,
            url: `https://jira.schwarz/browse/WFM-${1000 + c}`,
            status,
            priority_label: pick(priorities, rng),
            role: isJira ? pick(['assignee', 'watcher', 'mentioned'] as const, rng) : pick(['author', 'reviewer'] as const, rng),
            due_date: rng() > 0.7 ? '2026-12-09' : null,
            updated_at: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
            last_actor: 'User',
            raw_metadata_json: JSON.stringify({
              sprintActive: rng() > 0.2,
              buildStatus: pick(['FAILED', 'SUCCESSFUL', 'INPROGRESS', 'UNKNOWN'] as const, rng),
              approvalStatus: pick(['APPROVED', 'NEEDS_WORK', 'UNAPPROVED'] as const, rng),
              hasUnreadMention: rng() > 0.7,
            }),
            user_state: userState,
            snoozed_until: snoozedUntil,
          });
        }

        const events: SourceEvent[] = Array.from({ length: Math.floor(rng() * 3) }, (_, e) => ({
          id: `ev-${c}-${e}`,
          fingerprint: `fp-${c}-${e}`,
          canonical_key: key,
          cluster_key: key,
          source: 'jira',
          event_type: 'comment',
          actor: 'Teammate',
          summary: 'Comment',
          excerpt: 'Details',
          url: `https://jira.schwarz/browse/WFM-${1000 + c}`,
          occurred_at: new Date(NOW.getTime() - e * 60_000).toISOString(),
          raw_json: '{}',
        }));

        inputs.push({
          cluster_key: key,
          user_state: userState,
          snoozed_until: snoozedUntil,
          items,
          events,
        });
      }

      const resA = scoreAndBucketClusters(inputs, NOW);

      // 1. Hard cap on must_act_today
      expect(resA.buckets.must_act_today.length).toBeLessThanOrEqual(5);

      // 2. Active clusters appear in exactly one bucket; done & active-snoozed appear in none
      const allBucketKeys = [
        ...resA.buckets.must_act_today,
        ...resA.buckets.prs_and_reviews,
        ...resA.buckets.waiting_blocked,
        ...resA.buckets.fyi_signals,
      ].map((c) => c.cluster_key);

      const expectedActive = inputs
        .filter((i) => i.user_state !== 'done' && !isActivelySnoozed(i.user_state, i.snoozed_until, NOW))
        .map((i) => i.cluster_key);

      expect(new Set(allBucketKeys).size).toBe(allBucketKeys.length);
      expect(new Set(allBucketKeys)).toEqual(new Set(expectedActive));

      // 3. Citation soundness & done monotonicity
      for (const cl of resA.clusters) {
        for (const item of cl.items) {
          expect(item.citation.id.length).toBeGreaterThan(0);
          expect(item.citation.url).toMatch(/^https?:\/\//);
          const doneScore = scoreWorkItem({ ...item, user_state: 'done' }, NOW).score;
          const activeScore = scoreWorkItem({ ...item, user_state: 'active' }, NOW).score;
          expect(doneScore).toBe(activeScore - 1000);
        }
      }

      // 4. Permutation invariance across clusters, items, and events
      const shuffledInputs = shuffle(inputs, rng).map((cl) => ({
        ...cl,
        items: shuffle(cl.items, rng),
        events: shuffle(cl.events, rng),
      }));
      const resB = scoreAndBucketClusters(shuffledInputs, NOW);
      expect(resB.clusters.map((c) => c.cluster_key)).toEqual(
        resA.clusters.map((c) => c.cluster_key),
      );
      expect(resB.buckets.must_act_today.map((c) => c.cluster_key)).toEqual(
        resA.buckets.must_act_today.map((c) => c.cluster_key),
      );
    }
  });

  it('Property 2: Jira ADF extraction preserves paragraph boundaries (no First lineSecond line smash) and respects maxLen', () => {
    const rng = makeRng(4242);
    for (let t = 0; t < 60; t += 1) {
      const count = 2 + Math.floor(rng() * 5);
      const lines = Array.from({ length: count }, (_, i) => `Paragraph_${t}_${i}`);
      const adf = {
        type: 'doc',
        content: lines.map((txt) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: txt }],
        })),
      };
      const extracted = extractPlainJiraText(adf);
      expect(extracted).toBe(lines.join('\n'));

      const maxLen = 10 + Math.floor(rng() * 30);
      const truncated = extractPlainJiraText(adf, maxLen);
      expect(truncated.length).toBeLessThanOrEqual(maxLen);
    }
  });

  it('Property 3: Sprint selector is permutation-invariant and always prefers ACTIVE > FUTURE > CLOSED', () => {
    const rng = makeRng(9988);
    const baseSprints = [
      'com.atlassian.greenhopper.service.sprint.Sprint@1[id=101,name=Sprint 43,state=CLOSED,endDate=2026-10-01T00:00:00Z]',
      'com.atlassian.greenhopper.service.sprint.Sprint@2[id=102,name=Sprint 44,state=CLOSED,endDate=2026-11-01T00:00:00Z]',
      'com.atlassian.greenhopper.service.sprint.Sprint@3[id=103,name=Sprint 45,state=ACTIVE,endDate=2026-12-09T09:36:00Z]',
      'com.atlassian.greenhopper.service.sprint.Sprint@4[id=104,name=Sprint 46,state=FUTURE,startDate=2026-12-10T00:00:00Z]',
    ];

    for (let t = 0; t < 50; t += 1) {
      const permuted = shuffle(baseSprints, rng);
      const parsed = parseJiraSprintField(permuted);
      const chosen = selectPrimaryJiraSprint(parsed);
      expect(chosen?.name).toBe('Sprint 45');
      expect(chosen?.state).toBe('ACTIVE');

      // Without ACTIVE, chooses earliest FUTURE
      const noActive = parseJiraSprintField(
        shuffle(
          baseSprints.filter((s) => !s.includes('ACTIVE')),
          rng,
        ),
      );
      expect(selectPrimaryJiraSprint(noActive)?.name).toBe('Sprint 46');
    }
  });

  it('Property 4: Jira-to-GFM converter preserves code block contents verbatim, handles literal sentinel text, and preserves standalone ## headings', () => {
    const samples = [
      'h1. Overview\n\n## Existing Markdown Subheading\n\nLiteral @@JIRA_CODE_BLOCK_0@@ text.\n\n{code:ts}\nconst x = "h1. not a heading";\nconst y = "{{not inline}}";\n{code}\n\n{color:#FF0000}Alert{color} [~alice] {{inlineCode}}',
      '||Col A||Col B||\n|val 1|val 2|\n\n# Step one\n## Nested step\n\n* Bullet A\n** Nested B',
    ];

    for (const sample of samples) {
      const md = convertJiraMarkupToMarkdown(sample);
      expect(md).not.toContain('{color');
      expect(md).not.toContain('\u0000');
    }

    const md0 = convertJiraMarkupToMarkdown(samples[0]!);
    expect(md0).toContain('### Overview');
    expect(md0).toContain('## Existing Markdown Subheading');
    expect(md0).toContain('Literal @@JIRA_CODE_BLOCK_0@@ text.');
    expect(md0).toContain('const x = "h1. not a heading";');
    expect(md0).toContain('@alice');
    expect(md0).toContain('`inlineCode`');

    const md1 = convertJiraMarkupToMarkdown(samples[1]!);
    expect(md1).toContain('| Col A | Col B |');
    expect(md1).toContain('| --- | --- |');
    expect(md1).toContain('1. Step one\n  1. Nested step');
    expect(md1).toContain('- Bullet A\n  - Nested B');

    const atts = [
      {
        id: '7347763',
        filename: 'Mockup.png',
        mimeType: 'image/png',
        url: 'https://jira.schwarz/secure/attachment/7347763/Mockup.png',
      },
      {
        id: '7125857',
        filename: 'save&close.png',
        mimeType: 'image/png',
        url: 'https://jira.schwarz/secure/attachment/7125857/save%26close.png',
      },
      {
        id: '7279445',
        filename: 'BQ_STOCK_Reset.webm',
        mimeType: 'video/webm',
        url: 'https://jira.schwarz/secure/attachment/7279445/BQ_STOCK_Reset.webm',
      },
      {
        id: '7000001',
        filename: 'spec.pdf',
        mimeType: 'application/pdf',
        url: 'https://jira.schwarz/secure/attachment/7000001/spec.pdf',
      },
    ];
    const wikiWithImgs =
      'Warning! Do not break!\n\n!Mockup.png|thumbnail!\n\n!save&close.png|width=400!\n\n!BQ_STOCK_Reset.webm!\n\nSee [^spec.pdf]';
    const remoteMd = convertJiraMarkupToMarkdown(wikiWithImgs, atts, { imageUrlMode: 'remote' });
    expect(remoteMd).toContain('Warning! Do not break!');
    expect(remoteMd).toContain('![Mockup.png](https://jira.schwarz/secure/attachment/7347763/Mockup.png)');
    expect(remoteMd).toContain('![save&close.png](https://jira.schwarz/secure/attachment/7125857/save%26close.png)');
    expect(remoteMd).toContain('[BQ_STOCK_Reset.webm](https://jira.schwarz/secure/attachment/7279445/BQ_STOCK_Reset.webm)');
    expect(remoteMd).toContain('[spec.pdf](https://jira.schwarz/secure/attachment/7000001/spec.pdf)');

    const proxyPreview = rewriteJiraAttachmentUrlsToProxy(remoteMd, atts);
    expect(proxyPreview).toContain('![Mockup.png](/api/jira/attachment/7347763/Mockup.png)');
    expect(proxyPreview).toContain('![save&close.png](/api/jira/attachment/7125857/save%26close.png)');

    expect(buildJiraAttachmentProxyPath('77', 'screenshot (1).png')).toBe(
      '/api/jira/attachment/77/screenshot%20%281%29.png',
    );
    const deepBullets = convertJiraMarkupToMarkdown('h2. List\n *** Deep A\n ***** Deep B');
    expect(deepBullets).toContain('    - Deep A');
    expect(deepBullets).toContain('        - Deep B');
  });

  it('Property 5: Event dedup, fingerprint safety (window <= 0 / NaN), and Node 24 plain-prototype SQLite rows', () => {
    const rng = makeRng(7711);
    for (let t = 0; t < 40; t += 1) {
      const win = pick([0, -5, Number.NaN, 15, 30], rng);
      const fp = buildEventFingerprint('jira:WFM-1', 'comment', 'invalid-date', win);
      expect(fp).not.toContain('NaN');
      expect(fp).not.toContain('Infinity');

      const keys = extractJiraKeys('PR for WFM-10 and WFM-10 and SCOWFM-20');
      expect(keys).toEqual(['WFM-10', 'SCOWFM-20']);
      expect(resolveClusterKey('bb:repo#1', 'fix/WFM-10-auth')).toBe('jira:WFM-10');
      expect(displayIdFromCanonical('bb:repo#1')).toBe('PR #1');
    }

    const db = new TodayBriefDatabase(':memory:');
    try {
      db.upsertClusterPreservingUserState('jira:WFM-1', NOW.toISOString(), 'active');
      const ev: SourceEvent = {
        id: 'ev-1',
        fingerprint: 'fp-1',
        canonical_key: 'jira:WFM-1',
        cluster_key: 'jira:WFM-1',
        source: 'jira',
        event_type: 'comment',
        actor: 'Alice',
        summary: 'Test',
        excerpt: 'Body',
        url: 'https://jira.schwarz/browse/WFM-1',
        occurred_at: NOW.toISOString(),
        raw_json: '{}',
      };
      expect(db.insertSourceEventDedup(ev)).toBe(true);
      expect(db.insertSourceEventDedup({ ...ev, id: 'ev-2' })).toBe(false);
      expect(db.insertSourceEventDedup({ ...ev, fingerprint: 'fp-2' })).toBe(false);

      const clusters = db.listClusterInputs();
      expect(Object.getPrototypeOf(clusters[0])).toBe(Object.prototype);
      expect(Object.getPrototypeOf(clusters[0]!.events[0])).toBe(Object.prototype);
    } finally {
      db.close();
    }
  });

  it('Property 6: Jira status sync vs manual override state machine across random transition sequences', async () => {
    const rng = makeRng(5533);
    const jiraStatuses = ['In Progress', 'Done', 'New', 'In Review', 'Closed'] as const;
    process.env.JIRA_API_TOKEN = 'test-pat';

    let currentJiraStatus: string = 'New';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('watcher')) {
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          issues: [
            {
              key: 'SCOWFM-999',
              fields: {
                summary: 'State machine property ticket',
                status: { name: currentJiraStatus },
                issuetype: { name: 'Story', subtask: false },
                updated: NOW.toISOString(),
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const db = new TodayBriefDatabase(':memory:');
    try {
      const cfg = db.getConnectorConfig();
      db.saveConnectorConfig({
        ...cfg,
        mode: 'live',
        outlookCdpUrl: '',
        outlookProfileDir: 'nonexistent-owa-profile-dir',
      });

      let manuallyOverridden = false;
      let expectedState: UserState = 'active';

      for (let step = 0; step < 15; step += 1) {
        if (step > 5 && !manuallyOverridden && rng() > 0.6) {
          manuallyOverridden = true;
          expectedState = 'snoozed';
          db.updateClusterUserState('jira:SCOWFM-999', 'snoozed', '2026-12-10T12:00:00.000Z');
        } else {
          currentJiraStatus = pick(jiraStatuses, rng);
          await runIncrementalSync(db, { modeOverride: 'live', now: NOW });
          if (!manuallyOverridden) {
            expectedState = mapJiraStatusToUserState(currentJiraStatus);
          }
        }

        const cl = db.listClusterInputs().find((c) => c.cluster_key === 'jira:SCOWFM-999');
        expect(cl?.user_state).toBe(expectedState);
      }
    } finally {
      db.close();
    }
  });
});
