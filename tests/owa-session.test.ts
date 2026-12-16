import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import {
  buildOwaScannerSnippet,
  parseOwaDomRows,
  parseOwaFindItemJson,
  parseOwaGetItemJson,
  scanOwaSession,
} from '../server/connectors/owa-session.js';
import { TodayBriefDatabase } from '../server/db/database.js';
import { TodayBriefSchema } from '../shared/types.js';

const WEBMAIL_URL = 'https://webmail.mgm-tp.com/owa/#path=/mail';

describe('Browser OWA Session Scanner', () => {
  const tempDirs: string[] = [];

  function makeTempCachePath(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaybrief-owa-'));
    tempDirs.push(dir);
    return path.join(dir, 'owa-cache.json');
  }

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not launch a browser window during sync when OWA profile exists without CDP', async () => {
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaybrief-owa-profile-'));
    tempDirs.push(profileDir);
    const launchSpy = vi.spyOn(chromium, 'launchPersistentContext');

    const result = await scanOwaSession({
      webmailUrl: WEBMAIL_URL,
      cdpUrl: '',
      profileDir,
    });

    expect(launchSpy).not.toHaveBeenCalled();
    expect(result.authenticated).toBe(false);
    expect(result.skippedBrowserLaunch).toBe(true);
  });

  it('parses Exchange OWA service.svc FindItem JSON payloads', () => {
    const payload = {
      Body: {
        ResponseMessages: {
          Items: [
            {
              RootFolder: {
                Items: [
                  {
                    ItemId: { Id: 'AAMk-1' },
                    Subject: '[Bitbucket] Build failed on PR #842 (WFM-1234)',
                    DateTimeReceived: '2026-12-07T11:30:00Z',
                    Preview: 'Pipeline #4419 failed on https://bitbucket.mgm-tp.com/projects/WFM/repos/wfm-bsd-client-next/pull-requests/842',
                    From: {
                      Mailbox: {
                        Name: 'Bitbucket',
                        EmailAddress: 'bitbucket@mgm-tp.com',
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    };

    const emails = parseOwaFindItemJson(payload, WEBMAIL_URL);
    expect(emails).toHaveLength(1);
    expect(emails[0]?.id).toBe('AAMk-1');
    expect(emails[0]?.from).toBe('Bitbucket <bitbucket@mgm-tp.com>');
    expect(emails[0]?.webLink).toBe(WEBMAIL_URL);
  });

  it('parses Exchange OWA GetItem JSON plain-text bodies', () => {
    const payload = {
      Body: {
        ResponseMessages: {
          Items: [
            {
              Items: [
                {
                  ItemId: { Id: 'AAMk-full-1' },
                  Subject: '[Jira] (WFM-1234) Maya Lin mentioned you',
                  DateTimeReceived: '2026-12-07T11:30:00Z',
                  From: { Mailbox: { Name: 'Maya Lin', EmailAddress: 'jira@jira.schwarz' } },
                  Body: {
                    Value: '@you please check https://jira.schwarz/browse/WFM-1234 before 17:00',
                  },
                },
              ],
            },
          ],
        },
      },
    };

    const emails = parseOwaGetItemJson(payload, WEBMAIL_URL);
    expect(emails).toHaveLength(1);
    expect(emails[0]?.id).toBe('AAMk-full-1');
    expect(emails[0]?.bodyText).toContain('https://jira.schwarz/browse/WFM-1234');
  });

  it('parses rendered Classic Exchange OWA multiline DOM inbox rows read-only', () => {
    const rows = parseOwaDomRows(
      [
        {
          id: 'conv-1',
          ariaLabel:
            'Priya Nair [Jira] (WFM-1271) Priya Nair mentioned you @you Can we lock afterCursor?',
        },
        {
          id: 'conv-classic',
          innerText:
            'Bitbucket Notifications\n[Bitbucket] Build failed on PR #842 (WFM-1234)\n11:43 AM\nPipeline #4419 failed on fix/WFM-1234-pkce',
        },
      ],
      WEBMAIL_URL,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.id).toBe('conv-1');
    expect(rows[0]?.subject).toContain('WFM-1271');

    expect(rows[1]?.from).toBe('Bitbucket Notifications');
    expect(rows[1]?.subject).toBe('[Bitbucket] Build failed on PR #842 (WFM-1234)');
    expect(rows[1]?.bodyText).toBe('Pipeline #4419 failed on fix/WFM-1234-pkce');
  });

  it('supports CORS preflight and ingests OWA tab signals into work clusters with dedup', async () => {
    const cachePath = makeTempCachePath();
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, {
        writeBriefFiles: false,
        owaCachePath: cachePath,
      });

      const preflight = await app.request('/api/outlook/ingest-session', {
        method: 'OPTIONS',
        headers: { Origin: 'https://webmail.mgm-tp.com' },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(
        'https://webmail.mgm-tp.com',
      );

      const payload = {
        emails: [
          {
            id: 'owa-msg-1',
            subject: '[Jira] (WFM-1234) Maya Lin mentioned you',
            from: 'Maya Lin <jira@jira.schwarz>',
            bodyText:
              'Maya Lin mentioned you on WFM-1234: @you check https://jira.schwarz/browse/WFM-1234',
            receivedAt: new Date().toISOString(),
            webLink: WEBMAIL_URL,
          },
          {
            id: 'owa-msg-noise',
            subject: 'Weekly cafeteria menu',
            from: 'Facilities <news@mgm-tp.com>',
            bodyText: 'Lunch specials for this week.',
            receivedAt: new Date().toISOString(),
            webLink: WEBMAIL_URL,
          },
        ],
      };

      const res1 = await app.request('/api/outlook/ingest-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://webmail.mgm-tp.com',
        },
        body: JSON.stringify(payload),
      });
      expect(res1.status).toBe(200);
      const body1 = (await res1.json()) as {
        received: number;
        matched_work_signals: number;
        events_inserted: number;
        events_deduplicated: number;
        brief: unknown;
      };
      expect(body1.received).toBe(2);
      expect(body1.matched_work_signals).toBe(1);
      expect(body1.events_inserted).toBe(1);
      expect(body1.events_deduplicated).toBe(0);

      const parsedBrief = TodayBriefSchema.parse(body1.brief);
      expect(parsedBrief.clusters.some((c) => c.cluster_key === 'jira:WFM-1234')).toBe(
        true,
      );

      // Repeat push within 15-minute window deduplicates cleanly
      const res2 = await app.request('/api/outlook/ingest-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body2 = (await res2.json()) as {
        events_inserted: number;
        events_deduplicated: number;
      };
      expect(body2.events_inserted).toBe(0);
      expect(body2.events_deduplicated).toBe(1);

      const snippetRes = await app.request('/api/outlook/scanner-snippet');
      expect(snippetRes.status).toBe(200);
      const snippet = buildOwaScannerSnippet('http://localhost:4811');
      expect(snippet.console_script).toContain('/api/outlook/ingest-session');
      expect(snippet.console_script).toContain('action=FindItem');
      expect(snippet.console_script).toContain("BaseShape:'Default'");
      expect(snippet.bookmarklet.startsWith('javascript:')).toBe(true);
    } finally {
      db.close();
    }
  });
});
