import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearBitbucketCommentsCacheForTests,
  fetchBitbucketPrComments,
  syncBitbucket,
} from '../server/connectors/bitbucket.js';
import {
  clearJiraSprintFieldCacheForTests,
  fetchJiraIssueDetail,
  syncJira,
} from '../server/connectors/jira.js';
import {
  parseEwsFindItemIds,
  parseEwsGetItemMessages,
} from '../server/connectors/outlook.js';
import { parseOutlookSignal } from '../server/connectors/outlook-parser.js';
import { getDefaultConnectorConfig } from '../server/db/database.js';
import { buildPrCommentsMarkdown } from '../shared/pr-comments-md.js';

const NOW = new Date('2026-12-07T12:00:00.000Z');

describe('Enterprise Self-Hosted Connectors (jira.schwarz, bitbucket.mgm-tp.com, webmail.mgm-tp.com)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearJiraSprintFieldCacheForTests();
    clearBitbucketCommentsCacheForTests();
    delete process.env.JIRA_API_TOKEN;
    delete process.env.JIRA_SPRINT_FIELD;
    delete process.env.BITBUCKET_TOKEN;
  });

  it('syncs Jira Data Center via /rest/api/2/search with Bearer PAT', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const baseConfig = getDefaultConnectorConfig();
    const config = { ...baseConfig, mode: 'live' as const };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('https://jira.schwarz/rest/api/2/field')) {
        return new Response(
          JSON.stringify([
            {
              id: 'customfield_10004',
              name: 'Sprint',
              schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
            },
          ]),
          { status: 200 },
        );
      }
      expect(url).toContain('https://jira.schwarz/rest/api/2/search');
      if (url.includes('watcher')) {
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          issues: [
            {
              key: 'WFM-401',
              fields: {
                summary: 'Fix OAuth redirect on jira.schwarz integration',
                status: { name: 'In Progress' },
                priority: { name: 'Blocker' },
                issuetype: { name: 'Bug' },
                duedate: '2026-12-07',
                updated: '2026-12-07T11:00:00.000Z',
                labels: ['auth'],
                reporter: { displayName: 'Elena Rostova' },
                assignee: { displayName: 'You' },
                comment: {
                  comments: [
                    {
                      id: '551',
                      body: '@you please verify before 17:00',
                      author: { displayName: 'Elena Rostova' },
                      updated: '2026-12-07T11:15:00.000Z',
                    },
                  ],
                },
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const out = await syncJira({ config, now: NOW, lastCursor: null });
    expect(out.status).toBe('ok');
    expect(out.items).toHaveLength(1);
    expect(out.items[0]?.canonical_key).toBe('jira:WFM-401');
    expect(out.items[0]?.user_state).toBe('in_progress');
    expect(out.items[0]?.url).toBe('https://jira.schwarz/browse/WFM-401');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('parses Jira issue types, subtasks, parent, description (string & ADF), components, and fixVersions', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const baseConfig = getDefaultConnectorConfig();
    const config = { ...baseConfig, mode: 'live' as const };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(
          JSON.stringify([
            {
              id: 'customfield_10004',
              name: 'Sprint',
              schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('watcher')) {
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      expect(url).toContain('description');
      expect(url).toContain('subtasks');
      expect(url).toContain('fixVersions');
      return new Response(
        JSON.stringify({
          issues: [
            {
              key: 'SCOWFM-900',
              fields: {
                summary: 'Implement OAuth PKCE handler',
                description: 'Plain DC description text',
                status: { name: 'In Progress', statusCategory: { name: 'In Progress' } },
                priority: { name: 'High' },
                issuetype: { name: 'Implementation task', subtask: true },
                parent: {
                  key: 'SCOWFM-800',
                  fields: {
                    summary: 'Epic OAuth Migration',
                    status: { name: 'In Progress' },
                    issuetype: { name: 'Story' },
                  },
                },
                subtasks: [
                  {
                    key: 'SCOWFM-901',
                    fields: {
                      summary: 'Add unit tests',
                      status: { name: 'Open' },
                      issuetype: { name: 'Sub-task' },
                    },
                  },
                ],
                components: [{ name: 'Auth' }],
                fixVersions: [{ name: '2026.12' }],
                attachment: [
                  {
                    id: '7347763',
                    filename: 'Mockup.png',
                    mimeType: 'image/png',
                    size: 83245,
                    content: 'https://jira.schwarz/secure/attachment/7347763/Mockup.png',
                    thumbnail: 'https://jira.schwarz/secure/thumbnail/7347763/_thumb_7347763.png',
                  },
                ],
                resolution: { name: 'Unresolved' },
                created: '2026-12-01T09:00:00.000Z',
                updated: '2026-12-07T11:00:00.000Z',
              },
            },
            {
              key: 'SCOWFM-902',
              fields: {
                summary: 'Cloud ADF ticket',
                description: {
                  type: 'doc',
                  content: [
                    { type: 'paragraph', content: [{ type: 'text', text: 'First line' }] },
                    { type: 'paragraph', content: [{ type: 'text', text: 'Second line' }] },
                  ],
                },
                status: { name: 'Open' },
                issuetype: { name: 'Feature', subtask: false },
                updated: '2026-12-07T11:00:00.000Z',
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const out = await syncJira({ config, now: NOW, lastCursor: null });
    expect(out.status).toBe('ok');
    expect(out.items).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalled();

    const meta0 = JSON.parse(out.items[0]!.raw_metadata_json) as Record<string, unknown>;
    expect(meta0.issueType).toBe('Implementation task');
    expect(meta0.isSubtask).toBe(true);
    expect(meta0.description).toBe('Plain DC description text');
    expect(meta0.components).toEqual(['Auth']);
    expect(meta0.fixVersions).toEqual(['2026.12']);
    expect((meta0.attachments as Array<{ id: string; filename: string }>)[0]?.filename).toBe('Mockup.png');
    expect(meta0.resolution).toBe('Unresolved');
    expect(meta0.createdAt).toBe('2026-12-01T09:00:00.000Z');
    expect((meta0.parent as { key: string }).key).toBe('SCOWFM-800');
    expect((meta0.subtasks as Array<{ key: string }>)[0]?.key).toBe('SCOWFM-901');

    const meta1 = JSON.parse(out.items[1]!.raw_metadata_json) as Record<string, unknown>;
    expect(meta1.issueType).toBe('Feature');
    expect(meta1.isSubtask).toBe(false);
    expect(meta1.description).toBe('First line\nSecond line');
  });

  it('discovers Sprint custom field, parses GreenHopper/Cloud sprints, inherits parent sprint, and avoids mock fallback', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const baseConfig = getDefaultConnectorConfig();
    const config = { ...baseConfig, mode: 'live' as const };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(
          JSON.stringify([
            {
              id: 'customfield_10004',
              name: 'Sprint',
              schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('watcher')) {
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      expect(url).toContain('customfield_10004');
      return new Response(
        JSON.stringify({
          issues: [
            {
              key: 'SCOWFM-36377',
              fields: {
                summary: 'Carryover bug now in Sprint 45',
                status: { name: 'In Progress' },
                issuetype: { name: 'Bug', subtask: false },
                updated: '2026-12-09T08:00:00.000Z',
                customfield_10004: [
                  'com.atlassian.greenhopper.service.sprint.Sprint@111[id=88300,name=BSD Stream - Sprint 44,state=CLOSED,endDate=2026-11-11T09:36:00.000+01:00]',
                  'com.atlassian.greenhopper.service.sprint.Sprint@2e0b79ef[id=88325,name=BSD Stream - Sprint 45,state=ACTIVE,endDate=2026-12-09T09:36:00.000+01:00]',
                ],
              },
            },
            {
              key: 'SCOWFM-36378',
              fields: {
                summary: 'Subtask inheriting Sprint 45 from parent',
                status: { name: 'New' },
                issuetype: { name: 'Implementation task', subtask: true },
                parent: { key: 'SCOWFM-36377' },
                updated: '2026-12-09T08:00:00.000Z',
                customfield_10004: null,
              },
            },
            {
              key: 'SCOWFM-36379',
              fields: {
                summary: 'Cloud object sprint format',
                status: { name: 'In Progress' },
                issuetype: { name: 'Story', subtask: false },
                updated: '2026-12-09T08:00:00.000Z',
                customfield_10004: [
                  {
                    id: 900,
                    name: 'BSD Stream - Sprint 45',
                    state: 'active',
                    endDate: '2026-12-09T09:36:00.000+01:00',
                  },
                ],
              },
            },
            {
              key: 'SCOWFM-36380',
              fields: {
                summary: 'Backlog story with no sprint',
                status: { name: 'New' },
                issuetype: { name: 'Story', subtask: false },
                updated: '2026-12-09T08:00:00.000Z',
                customfield_10004: null,
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const out = await syncJira({ config, now: NOW, lastCursor: null });
    expect(out.status).toBe('ok');
    expect(out.items).toHaveLength(4);

    const byKey = new Map(out.items.map((i) => [i.canonical_key, JSON.parse(i.raw_metadata_json) as Record<string, unknown>]));

    const bug = byKey.get('jira:SCOWFM-36377')!;
    expect(bug.sprint).toBe('BSD Stream - Sprint 45');
    expect(bug.sprintState).toBe('ACTIVE');
    expect(bug.sprintActive).toBe(true);
    expect(bug.sprintEndDate).toBe('2026-12-09T09:36:00.000+01:00');

    const subtask = byKey.get('jira:SCOWFM-36378')!;
    expect(subtask.sprint).toBe('BSD Stream - Sprint 45');
    expect(subtask.sprintActive).toBe(true);

    const cloud = byKey.get('jira:SCOWFM-36379')!;
    expect(cloud.sprint).toBe('BSD Stream - Sprint 45');
    expect(cloud.sprintState).toBe('ACTIVE');

    const backlog = byKey.get('jira:SCOWFM-36380')!;
    expect(backlog.sprint).toBeUndefined();
    expect(backlog.sprintActive).toBeUndefined();
  });

  it('treats date-active FUTURE sprints (Sprint 46) as sprintActive and beats expired ACTIVE sprints while keeping dateless backlog inactive', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const baseConfig = getDefaultConnectorConfig();
    const config = { ...baseConfig, mode: 'live' as const };
    const rolloverNow = new Date('2026-12-10T06:49:51.000Z');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(
          JSON.stringify([
            {
              id: 'customfield_10004',
              name: 'Sprint',
              schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('watcher')) {
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          issues: [
            {
              key: 'SCOWFM-36665',
              fields: {
                summary: 'Sprint 46 in-window FUTURE sprint',
                status: { name: 'In Progress' },
                issuetype: { name: 'Story', subtask: false },
                updated: '2026-12-10T06:00:00.000Z',
                customfield_10004: [
                  'com.atlassian.greenhopper.service.sprint.Sprint@1[id=88325,name=BSD Stream - Sprint 45,state=ACTIVE,startDate=2026-11-11T09:36:00.000+01:00,endDate=2026-12-09T09:36:00.000+01:00]',
                  'com.atlassian.greenhopper.service.sprint.Sprint@2[id=89241,name=BSD Stream - Sprint 46,state=FUTURE,startDate=2026-12-09T11:26:00.000+01:00,endDate=2027-01-06T11:26:00.000+01:00]',
                ],
              },
            },
            {
              key: 'SCOWFM-35732',
              fields: {
                summary: 'Dateless ready-to-pick backlog sprint',
                status: { name: 'New' },
                issuetype: { name: 'Story', subtask: false },
                updated: '2026-12-10T06:00:00.000Z',
                customfield_10004: [
                  'com.atlassian.greenhopper.service.sprint.Sprint@3[id=80000,name=BSD Stream - ready to pick,state=FUTURE,startDate=<null>,endDate=<null>]',
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const out = await syncJira({ config, now: rolloverNow, lastCursor: null });
    expect(out.status).toBe('ok');
    const byKey = new Map(
      out.items.map((i) => [
        i.canonical_key,
        JSON.parse(i.raw_metadata_json) as Record<string, unknown>,
      ]),
    );

    const s46 = byKey.get('jira:SCOWFM-36665')!;
    expect(s46.sprint).toBe('BSD Stream - Sprint 46');
    expect(s46.sprintState).toBe('FUTURE');
    expect(s46.sprintActive).toBe(true);
    expect(s46.sprintStartDate).toBe('2026-12-09T11:26:00.000+01:00');

    const backlog = byKey.get('jira:SCOWFM-35732')!;
    expect(backlog.sprint).toBe('BSD Stream - ready to pick');
    expect(backlog.sprintActive).toBe(false);
  });

  it('fetches full read-only Jira issue detail including description, all comments, and issuelinks', async () => {
    process.env.JIRA_API_TOKEN = 'test-jira-pat';
    const baseConfig = getDefaultConnectorConfig();
    const config = { ...baseConfig, mode: 'live' as const };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/api/2/field')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      expect(url).toContain('/rest/api/2/issue/SCOWFM-35891');
      return new Response(
        JSON.stringify({
          key: 'SCOWFM-35891',
          fields: {
            summary: 'Store KPI - Item based Baking Analysis',
            description: 'Full detailed specification paragraph.',
            status: { name: 'In Progress' },
            priority: { name: 'Medium' },
            issuetype: { name: 'Story', subtask: false },
            updated: '2026-12-09T09:00:00.000Z',
            issuelinks: [
              {
                type: { outward: 'blocks' },
                outwardIssue: {
                  key: 'SCOWFM-35900',
                  fields: { summary: 'Downstream chart', status: { name: 'New' } },
                },
              },
            ],
            comment: {
              comments: [
                {
                  id: '1',
                  author: { displayName: 'Alice' },
                  created: '2026-12-07T08:00:00.000Z',
                  updated: '2026-12-07T08:00:00.000Z',
                  body: 'First comment decision.',
                },
                {
                  id: '2',
                  author: { displayName: 'Bob' },
                  created: '2026-12-08T10:00:00.000Z',
                  updated: '2026-12-08T10:00:00.000Z',
                  body: 'Second comment clarification.',
                },
              ],
            },
          },
        }),
        { status: 200 },
      );
    });

    const detail = await fetchJiraIssueDetail('SCOWFM-35891', config);
    expect(detail).not.toBeNull();
    expect(detail?.description).toBe('Full detailed specification paragraph.');
    expect(detail?.comments).toHaveLength(2);
    expect(detail?.comments[0]?.author).toBe('Alice');
    expect(detail?.comments[1]?.body).toBe('Second comment clarification.');
    expect(detail?.issueLinks[0]?.relation).toBe('blocks');
    expect(detail?.issueLinks[0]?.key).toBe('SCOWFM-35900');
  });

  it('syncs Bitbucket Data Center dashboard PRs and commit build statuses', async () => {
    process.env.BITBUCKET_TOKEN = 'test-bb-pat';
    const baseConfig = getDefaultConnectorConfig();
    const config = { ...baseConfig, mode: 'live' as const };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('role=AUTHOR')) {
        return new Response(
          JSON.stringify({
            values: [
              {
                id: 842,
                title: 'WFM-1234: Deduplicate PKCE refresh',
                state: 'OPEN',
                updatedDate: Date.parse('2026-12-07T11:30:00.000Z'),
                author: { user: { displayName: 'You', name: 'you' } },
                reviewers: [{ status: 'NEEDS_WORK', user: { displayName: 'Liam Chen' } }],
                fromRef: {
                  displayId: 'fix/WFM-1234-pkce',
                  latestCommit: 'abc123def',
                  repository: { slug: 'wfm-bsd-client-next', project: { key: 'WFM' } },
                },
                toRef: { displayId: 'main' },
                properties: { openTaskCount: 1, commentCount: 2 },
                links: {
                  self: [
                    {
                      href: 'https://bitbucket.mgm-tp.com/projects/WFM/repos/wfm-bsd-client-next/pull-requests/842',
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('role=REVIEWER')) {
        return new Response(JSON.stringify({ values: [] }), { status: 200 });
      }
      if (url.includes('/rest/build-status/1.0/commits/abc123def')) {
        return new Response(
          JSON.stringify({ values: [{ state: 'FAILED', name: 'unit-tests' }] }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const out = await syncBitbucket({ config, now: NOW, lastCursor: null });
    expect(out.status).toBe('ok');
    expect(out.items).toHaveLength(1);
    expect(out.items[0]?.canonical_key).toBe('bb:wfm-bsd-client-next#842');
    expect(out.items[0]?.cluster_key).toBe('jira:WFM-1234');
    expect(out.items[0]?.type).toBe('ci_failure');
    expect(out.items[0]?.url).toBe(
      'https://bitbucket.mgm-tp.com/projects/WFM/repos/wfm-bsd-client-next/pull-requests/842',
    );
  });

  it('parses Exchange EWS SOAP XML and Bitbucket DC + jira.schwarz links from OWA emails', () => {
    const findXml = `
      <m:FindItemResponse>
        <t:Items>
          <t:Message><t:ItemId Id="AAMk123" ChangeKey="CQAA1" /></t:Message>
        </t:Items>
      </m:FindItemResponse>
    `;
    expect(parseEwsFindItemIds(findXml)).toEqual(['AAMk123']);

    const getXml = `
      <m:GetItemResponse>
        <t:Message>
          <t:ItemId Id="AAMk123" />
          <t:Subject>[Bitbucket] Build failed on PR #842 (WFM-1234)</t:Subject>
          <t:DateTimeReceived>2026-12-07T11:30:00Z</t:DateTimeReceived>
          <t:From><t:Mailbox><t:Name>Bitbucket</t:Name><t:EmailAddress>bitbucket@mgm-tp.com</t:EmailAddress></t:Mailbox></t:From>
          <t:Body>Pipeline failed: https://bitbucket.mgm-tp.com/projects/WFM/repos/wfm-bsd-client-next/pull-requests/842 &amp; https://jira.schwarz/browse/WFM-1234</t:Body>
        </t:Message>
      </m:GetItemResponse>
    `;
    const messages = parseEwsGetItemMessages(getXml, 'https://webmail.mgm-tp.com/owa/#path=/mail');
    expect(messages).toHaveLength(1);
    const signal = parseOutlookSignal(messages[0]!, 'https://webmail.mgm-tp.com/owa/#path=/mail');
    expect(signal.canonicalKey).toBe('bb:wfm-bsd-client-next#842');
    expect(signal.clusterKey).toBe('jira:WFM-1234');
    expect(signal.eventType).toBe('ci_failure');
  });

  it('fetches Bitbucket DC PR comments with diff snippets, nested replies, and builds AI-ready markdown', async () => {
    process.env.BITBUCKET_TOKEN = 'test-bb-pat';
    const baseConfig = getDefaultConnectorConfig();
    const config = { ...baseConfig, mode: 'live' as const };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      expect(url).toContain(
        '/rest/api/1.0/projects/WFM-MODULES/repos/wfm-bsd-client-next/pull-requests/544/activities',
      );
      return new Response(
        JSON.stringify({
          isLastPage: true,
          values: [
            {
              action: 'COMMENTED',
              comment: {
                id: 705944,
                text: 'Rename `createFollowUpItemDeltas` to `createFollowUpItemDeltaPayload`.',
                createdDate: 1796919332193,
                state: 'OPEN',
                severity: 'NORMAL',
                threadResolved: false,
                author: { displayName: 'Ondrej Frinta' },
                comments: [
                  {
                    id: 705999,
                    text: 'Good catch, updating now.',
                    createdDate: 1796919932193,
                    author: { displayName: 'You' },
                  },
                ],
              },
              commentAnchor: {
                path: 'client/src/services/app/sagas/addProcess.saga.ts',
                line: 42,
                lineType: 'ADDED',
                fileType: 'TO',
                orphaned: false,
              },
              diff: {
                hunks: [
                  {
                    segments: [
                      {
                        type: 'CONTEXT',
                        lines: [{ destination: 41, line: 'const delta = () => {' }],
                      },
                      {
                        type: 'ADDED',
                        lines: [{ destination: 42, line: '  return createFollowUpItemDeltas();' }],
                      },
                    ],
                  },
                ],
              },
            },
            {
              action: 'COMMENTED',
              comment: {
                id: 705900,
                text: 'LGTM on the README tweak.',
                createdDate: 1796918000000,
                state: 'RESOLVED',
                severity: 'NORMAL',
                threadResolved: true,
                author: { displayName: 'Alice' },
                comments: [],
              },
              commentAnchor: null,
              diff: null,
            },
          ],
        }),
        { status: 200 },
      );
    });

    const threads = await fetchBitbucketPrComments({
      projectKey: 'WFM-MODULES',
      repoSlug: 'wfm-bsd-client-next',
      prId: 544,
      config,
    });

    expect(threads).toHaveLength(2);
    expect(threads[0]?.file_path).toBe('client/src/services/app/sagas/addProcess.saga.ts');
    expect(threads[0]?.line).toBe(42);
    expect(threads[0]?.code_snippet).toContain('+42   return createFollowUpItemDeltas();');
    expect(threads[0]?.replies).toHaveLength(1);
    expect(threads[0]?.replies[0]?.author).toBe('You');
    expect(threads[1]?.resolved).toBe(true);

    const openMd = buildPrCommentsMarkdown({
      prId: 544,
      repoSlug: 'wfm-bsd-client-next',
      title: 'Refactor addProcess saga',
      url: 'https://bitbucket.mgm-tp.com/projects/WFM-MODULES/repos/wfm-bsd-client-next/pull-requests/544',
      sourceBranch: 'feature/SCOWFM-36668',
      targetBranch: 'development',
      threads,
      openOnly: true,
    });
    expect(openMd).toContain('Open review comments (1)');
    expect(openMd).toContain('client/src/services/app/sagas/addProcess.saga.ts:42');
    expect(openMd).toContain('```diff');
    expect(openMd).toContain('Good catch, updating now.');
    expect(openMd).not.toContain('LGTM on the README tweak.');
  });
});
