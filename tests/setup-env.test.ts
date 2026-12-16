import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { TodayBriefDatabase } from '../server/db/database.js';
import { ConnectorProbeResultSchema, EnvSetupStateSchema } from '../shared/types.js';

const TOUCHED_KEYS = [
  'JIRA_API_TOKEN',
  'JIRA_BASE_URL',
  'BITBUCKET_TOKEN',
  'OUTLOOK_EWS_USERNAME',
  'OUTLOOK_EWS_PASSWORD',
  'OUTLOOK_MODE',
];

describe('Setup & Keys API (.env write-only secrets + read-only probes)', () => {
  const tempDirs: string[] = [];
  const envBackup = new Map<string, string | undefined>();

  function makeTempEnvPath(): string {
    for (const k of TOUCHED_KEYS) {
      if (!envBackup.has(k)) {
        envBackup.set(k, process.env[k]);
      }
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todaybrief-env-'));
    tempDirs.push(dir);
    return path.join(dir, '.env');
  }

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [k, v] of envBackup.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    envBackup.clear();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes allowlisted keys to .env without ever returning secret values', async () => {
    const envPath = makeTempEnvPath();
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false, envFilePath: envPath });

      const saveRes = await app.request('/api/setup/env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            JIRA_API_TOKEN: 'super-secret-jira-pat',
            JIRA_BASE_URL: 'https://jira.schwarz',
            BITBUCKET_TOKEN: 'super-secret-bb-pat',
          },
        }),
      });
      expect(saveRes.status).toBe(200);
      const saveBody = (await saveRes.json()) as { setup: unknown };
      const setup = EnvSetupStateSchema.parse(saveBody.setup);

      const jiraTokenItem = setup.keys.find((k) => k.key === 'JIRA_API_TOKEN');
      expect(jiraTokenItem?.is_set).toBe(true);
      expect(jiraTokenItem?.value).toBeNull();

      const rawText = JSON.stringify(setup);
      expect(rawText).not.toContain('super-secret-jira-pat');
      expect(rawText).not.toContain('super-secret-bb-pat');

      // Verify .env file on disk has the values
      const fileContent = fs.readFileSync(envPath, 'utf8');
      expect(fileContent).toContain('JIRA_API_TOKEN=super-secret-jira-pat');
      expect(fileContent).toContain('BITBUCKET_TOKEN=super-secret-bb-pat');

      // Verify GET /api/setup/env also redacts secrets
      const getRes = await app.request('/api/setup/env');
      expect(getRes.status).toBe(200);
      const getText = await getRes.text();
      expect(getText).not.toContain('super-secret-jira-pat');
    } finally {
      db.close();
    }
  });

  it('rejects unknown env keys and newline injection', async () => {
    const envPath = makeTempEnvPath();
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false, envFilePath: envPath });

      const badKeyRes = await app.request('/api/setup/env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: { ARBITRARY_SYSTEM_VAR: '123' } }),
      });
      expect(badKeyRes.status).toBe(400);

      const newlineRes = await app.request('/api/setup/env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: { JIRA_API_TOKEN: 'abc\nINJECTED=1' } }),
      });
      expect(newlineRes.status).toBe(400);
    } finally {
      db.close();
    }
  });

  it('runs read-only connector probes for Jira, Bitbucket, and Outlook EWS NTLM hint', async () => {
    const envPath = makeTempEnvPath();
    const db = new TodayBriefDatabase(':memory:');
    try {
      const app = createApp(db, { writeBriefFiles: false, envFilePath: envPath });

      await app.request('/api/setup/env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            JIRA_API_TOKEN: 'pat-j',
            BITBUCKET_TOKEN: 'pat-b',
            OUTLOOK_MODE: 'ews',
            OUTLOOK_EWS_USERNAME: 'corp\\user',
            OUTLOOK_EWS_PASSWORD: 'pw',
          },
        }),
      });

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('jira.schwarz/rest/api/2/myself')) {
          return new Response(JSON.stringify({ displayName: 'That Nguyen' }), { status: 200 });
        }
        if (url.includes('bitbucket.mgm-tp.com/rest/api/1.0/dashboard/pull-requests')) {
          return new Response(JSON.stringify({ values: [] }), { status: 200 });
        }
        if (url.includes('webmail.mgm-tp.com/EWS/Exchange.asmx')) {
          return new Response('', {
            status: 401,
            headers: { 'WWW-Authenticate': 'NTLM, Negotiate' },
          });
        }
        return new Response('', { status: 404 });
      });

      const jiraProbe = ConnectorProbeResultSchema.parse(
        await (
          await app.request('/api/connectors/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: 'jira' }),
          })
        ).json(),
      );
      expect(jiraProbe.ok).toBe(true);
      expect(jiraProbe.message).toContain('That Nguyen');

      const bbProbe = ConnectorProbeResultSchema.parse(
        await (
          await app.request('/api/connectors/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: 'bitbucket' }),
          })
        ).json(),
      );
      expect(bbProbe.ok).toBe(true);

      const ewsProbe = ConnectorProbeResultSchema.parse(
        await (
          await app.request('/api/connectors/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: 'outlook' }),
          })
        ).json(),
      );
      expect(ewsProbe.ok).toBe(false);
      expect(ewsProbe.http_status).toBe(401);
      expect(ewsProbe.hint).toContain('OUTLOOK_EML_DIR');
    } finally {
      db.close();
    }
  });
});
