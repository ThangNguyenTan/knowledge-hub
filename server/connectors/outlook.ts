import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { SourceEvent, WorkItem } from '../../shared/types.js';
import { buildMockOutlookEmails } from './mock-fixtures.js';
import { parseOutlookSignal, type RawOutlookEmail } from './outlook-parser.js';
import {
  hasOwaSessionState,
  readPushedOwaSignals,
  scanOwaSession,
} from './owa-session.js';
import type { ConnectorContext, ConnectorSyncOutput } from './types.js';

const GraphMessagesSchema = z.object({
  value: z.array(
    z.object({
      id: z.string(),
      subject: z.string().nullable().optional(),
      receivedDateTime: z.string(),
      webLink: z.string().optional(),
      bodyPreview: z.string().optional(),
      body: z.object({ content: z.string().optional() }).optional(),
      from: z
        .object({
          emailAddress: z
            .object({
              name: z.string().optional(),
              address: z.string().optional(),
            })
            .optional(),
        })
        .optional(),
    }),
  ),
});

export function hasOutlookCredentials(
  mode: 'owa_session' | 'ews' | 'eml' | 'imap' | 'graph',
  opts: { emlDir?: string; cdpUrl?: string; profileDir?: string } = {},
): boolean {
  if (mode === 'owa_session') {
    return hasOwaSessionState(opts.cdpUrl ?? '', opts.profileDir ?? 'data/owa-profile');
  }
  if (mode === 'ews') {
    return Boolean(
      process.env.OUTLOOK_EWS_TOKEN ||
        (process.env.OUTLOOK_EWS_USERNAME && process.env.OUTLOOK_EWS_PASSWORD),
    );
  }
  if (mode === 'eml') return Boolean(opts.emlDir || process.env.OUTLOOK_EML_DIR);
  if (mode === 'imap') {
    return Boolean(process.env.OUTLOOK_IMAP_USER && process.env.OUTLOOK_IMAP_PASS);
  }
  return Boolean(process.env.OUTLOOK_GRAPH_TOKEN);
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractXmlTag(block: string, localTag: string): string {
  const regex = new RegExp(
    `<(?:[a-z0-9_-]+:)?${localTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${localTag}>`,
    'i',
  );
  const match = block.match(regex);
  return match?.[1] ? decodeXmlEntities(match[1].trim()) : '';
}

export function parseEwsFindItemIds(xml: string): string[] {
  const ids: string[] = [];
  const regex = /<(?:[a-z0-9_-]+:)?ItemId\b[^>]*\bId="([^"]+)"/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    if (match[1]) ids.push(decodeXmlEntities(match[1]));
  }
  return ids;
}

export function parseEwsGetItemMessages(xml: string, webmailUrl: string): RawOutlookEmail[] {
  const messages: RawOutlookEmail[] = [];
  const itemRegex = /<(?:[a-z0-9_-]+:)?Message\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?Message>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const idMatch = block.match(/<(?:[a-z0-9_-]+:)?ItemId\b[^>]*\bId="([^"]+)"/i);
    const id = idMatch?.[1] ? decodeXmlEntities(idMatch[1]) : `ews-${messages.length + 1}`;
    const subject = extractXmlTag(block, 'Subject') || '(No subject)';
    const receivedRaw = extractXmlTag(block, 'DateTimeReceived');
    const receivedDate = receivedRaw ? new Date(receivedRaw) : new Date();
    const receivedAt = Number.isNaN(receivedDate.getTime())
      ? new Date().toISOString()
      : receivedDate.toISOString();

    const fromBlock = extractXmlTag(block, 'From');
    const fromName = extractXmlTag(fromBlock, 'Name');
    const fromEmail = extractXmlTag(fromBlock, 'EmailAddress');
    const from =
      fromName && fromEmail
        ? `${fromName} <${fromEmail}>`
        : fromName || fromEmail || 'Exchange';

    const bodyText = extractXmlTag(block, 'Body');

    messages.push({
      id,
      subject,
      from,
      bodyText,
      receivedAt,
      webLink: webmailUrl,
    });
  }

  return messages;
}

export function isWorkSignalEmail(email: RawOutlookEmail): boolean {
  const combined = `${email.subject}\n${email.from}\n${email.bodyText}`.toLowerCase();
  return (
    combined.includes('jira') ||
    combined.includes('bitbucket') ||
    combined.includes('pull request') ||
    combined.includes('jira.schwarz') ||
    combined.includes('bitbucket.mgm-tp.com') ||
    /[A-Z]{2,10}-\d+/.test(email.subject)
  );
}

function readEmlDirectory(dirPath: string, webmailUrl: string): RawOutlookEmail[] {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  const files = fs
    .readdirSync(dirPath)
    .filter((f) => f.toLowerCase().endsWith('.eml'))
    .slice(0, 50);

  return files.map((filename) => {
    const raw = fs.readFileSync(path.join(dirPath, filename), 'utf8');
    const splitIdx = raw.search(/\r?\n\r?\n/);
    const headerBlock = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
    const bodyText = splitIdx >= 0 ? raw.slice(splitIdx).trim() : '';

    const subjectMatch = headerBlock.match(/^Subject:\s*(.+)$/im);
    const fromMatch = headerBlock.match(/^From:\s*(.+)$/im);
    const dateMatch = headerBlock.match(/^Date:\s*(.+)$/im);
    const parsedDate = dateMatch?.[1] ? new Date(dateMatch[1]) : new Date();

    return {
      id: filename.replace(/\.eml$/i, ''),
      subject: subjectMatch?.[1]?.trim() ?? filename,
      from: fromMatch?.[1]?.trim() ?? 'Outlook',
      bodyText,
      receivedAt: Number.isNaN(parsedDate.getTime())
        ? new Date().toISOString()
        : parsedDate.toISOString(),
      webLink: webmailUrl,
    };
  });
}

function signalsToOutput(
  emails: RawOutlookEmail[],
  detail: string,
  now: Date,
  fallbackBaseUrl: string,
): ConnectorSyncOutput {
  const items: WorkItem[] = [];
  const events: SourceEvent[] = [];

  for (const email of emails) {
    const parsed = parseOutlookSignal(email, fallbackBaseUrl);
    events.push(parsed.event);
    if (parsed.workItem) {
      items.push(parsed.workItem);
    }
  }

  return {
    source: 'outlook',
    status: 'ok',
    detail,
    cursor: now.toISOString(),
    items,
    events,
  };
}

async function syncOutlookEws(ctx: ConnectorContext): Promise<ConnectorSyncOutput> {
  const token = process.env.OUTLOOK_EWS_TOKEN;
  const user = process.env.OUTLOOK_EWS_USERNAME;
  const pass = process.env.OUTLOOK_EWS_PASSWORD;
  const authHeader = token
    ? `Bearer ${token}`
    : user && pass
      ? `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`
      : null;

  if (!authHeader) {
    return {
      source: 'outlook',
      status: 'unconfigured',
      detail: 'Set OUTLOOK_EWS_USERNAME + OUTLOOK_EWS_PASSWORD (or OUTLOOK_EWS_TOKEN), or use .eml mode',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }

  try {
    const folderId = ctx.config.outlookFolderId || 'inbox';
    const findSoap = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"
               xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"
               xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">
  <soap:Body>
    <m:FindItem Traversal="Shallow">
      <m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>
      <m:IndexedPageItemView MaxEntriesReturned="40" Offset="0" BasePoint="Beginning" />
      <m:SortOrder>
        <t:FieldOrder Order="Descending">
          <t:FieldURI FieldURI="item:DateTimeReceived" />
        </t:FieldOrder>
      </m:SortOrder>
      <m:ParentFolderIds>
        <t:DistinguishedFolderId Id="${folderId}" />
      </m:ParentFolderIds>
    </m:FindItem>
  </soap:Body>
</soap:Envelope>`;

    const findRes = await fetch(ctx.config.outlookEwsUrl, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'text/xml; charset=utf-8',
      },
      body: findSoap,
      signal: AbortSignal.timeout(15_000),
    });

    if (findRes.status === 401) {
      const wwwAuth = findRes.headers.get('www-authenticate') ?? '';
      return {
        source: 'outlook',
        status: 'degraded',
        detail: wwwAuth.toLowerCase().includes('ntlm')
          ? 'EWS requires NTLM/SSO auth; switch Outlook transport to local .eml folder or configure Basic/OAuth.'
          : 'EWS authentication rejected (HTTP 401)',
        cursor: ctx.lastCursor,
        items: [],
        events: [],
      };
    }

    if (!findRes.ok) {
      return {
        source: 'outlook',
        status: 'degraded',
        detail: `Exchange EWS FindItem returned HTTP ${findRes.status}`,
        cursor: ctx.lastCursor,
        items: [],
        events: [],
      };
    }

    const itemIds = parseEwsFindItemIds(await findRes.text());
    if (itemIds.length === 0) {
      return signalsToOutput([], 'EWS inbox returned 0 items', ctx.now, ctx.config.outlookWebmailUrl);
    }

    const idTags = itemIds
      .slice(0, 40)
      .map((id) => `<t:ItemId Id="${id.replace(/"/g, '&quot;')}" />`)
      .join('');

    const getSoap = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"
               xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"
               xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">
  <soap:Body>
    <m:GetItem>
      <m:ItemShape>
        <t:BaseShape>Default</t:BaseShape>
        <t:BodyType>Text</t:BodyType>
      </m:ItemShape>
      <m:ItemIds>${idTags}</m:ItemIds>
    </m:GetItem>
  </soap:Body>
</soap:Envelope>`;

    const getRes = await fetch(ctx.config.outlookEwsUrl, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'text/xml; charset=utf-8',
      },
      body: getSoap,
      signal: AbortSignal.timeout(15_000),
    });

    if (!getRes.ok) {
      return {
        source: 'outlook',
        status: 'degraded',
        detail: `Exchange EWS GetItem returned HTTP ${getRes.status}`,
        cursor: ctx.lastCursor,
        items: [],
        events: [],
      };
    }

    const allMessages = parseEwsGetItemMessages(await getRes.text(), ctx.config.outlookWebmailUrl);
    const filtered = allMessages.filter(isWorkSignalEmail);
    return signalsToOutput(
      filtered,
      `Synced ${filtered.length} Jira/Bitbucket mail signal(s) via EWS`,
      ctx.now,
      ctx.config.outlookWebmailUrl,
    );
  } catch (err) {
    return {
      source: 'outlook',
      status: 'degraded',
      detail: err instanceof Error ? err.message : 'Exchange EWS sync error',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }
}

/**
 * Strictly Read-Only Outlook Connector (Exchange EWS/OWA, .eml folder, IMAP, or Microsoft Graph).
 */
export async function syncOutlook(ctx: ConnectorContext): Promise<ConnectorSyncOutput> {
  if (ctx.config.mode === 'mock') {
    const emails = buildMockOutlookEmails(ctx.now, {
      jiraBaseUrl: ctx.config.jiraBaseUrl,
      bitbucketBaseUrl: ctx.config.bitbucketBaseUrl,
      bitbucketProvider: ctx.config.bitbucketProvider,
      workspaceOrProject: ctx.config.bitbucketWorkspace || 'WFM',
      outlookWebmailUrl: ctx.config.outlookWebmailUrl,
    });
    return signalsToOutput(
      emails,
      `Mock fixture (${emails.length} OWA emails -> ${ctx.config.outlookWebmailUrl})`,
      ctx.now,
      ctx.config.outlookWebmailUrl,
    );
  }

  if (ctx.config.outlookMode === 'owa_session') {
    const cached = readPushedOwaSignals();
    const scanResult = await scanOwaSession({
      webmailUrl: ctx.config.outlookWebmailUrl,
      cdpUrl: ctx.config.outlookCdpUrl,
      profileDir: ctx.config.outlookProfileDir,
    });

    const combinedMap = new Map<string, RawOutlookEmail>();
    for (const e of cached) combinedMap.set(e.id, e);
    for (const e of scanResult.emails) combinedMap.set(e.id, e);
    const merged = [...combinedMap.values()].filter(isWorkSignalEmail);

    if (!scanResult.authenticated && cached.length === 0) {
      if (scanResult.skippedBrowserLaunch) {
        return signalsToOutput(
          [],
          'Silent mode (no browser popup — use 1-Click Tab Scanner in Setup & Keys when you want Outlook signals)',
          ctx.now,
          ctx.config.outlookWebmailUrl,
        );
      }
      return {
        source: 'outlook',
        status: scanResult.needsSignIn ? 'unconfigured' : 'degraded',
        detail: `${scanResult.detail} Use Open OWA Sign-In Window, OUTLOOK_CDP_URL, or the 1-Click Tab Scanner.`,
        cursor: ctx.lastCursor,
        items: [],
        events: [],
      };
    }

    return signalsToOutput(
      merged,
      `${scanResult.authenticated ? scanResult.detail : 'Using cached OWA tab signals'} (${merged.length} Jira/Bitbucket signal(s))`,
      ctx.now,
      ctx.config.outlookWebmailUrl,
    );
  }

  if (ctx.config.outlookMode === 'ews') {
    return syncOutlookEws(ctx);
  }

  if (ctx.config.outlookMode === 'eml') {
    const dir = ctx.config.outlookEmlDir || process.env.OUTLOOK_EML_DIR || '';
    if (!dir) {
      return {
        source: 'outlook',
        status: 'unconfigured',
        detail: 'Set OUTLOOK_EML_DIR to read local exported .eml notifications',
        cursor: ctx.lastCursor,
        items: [],
        events: [],
      };
    }
    const emails = readEmlDirectory(dir, ctx.config.outlookWebmailUrl).filter(isWorkSignalEmail);
    return signalsToOutput(
      emails,
      `Parsed ${emails.length} local .eml signal(s)`,
      ctx.now,
      ctx.config.outlookWebmailUrl,
    );
  }

  if (ctx.config.outlookMode === 'imap') {
    const hasImap = Boolean(process.env.OUTLOOK_IMAP_USER && process.env.OUTLOOK_IMAP_PASS);
    return {
      source: 'outlook',
      status: hasImap ? 'ok' : 'unconfigured',
      detail: hasImap
        ? 'IMAP read-only mode configured (use EWS or .eml folder for zero-dependency sync)'
        : 'Missing OUTLOOK_IMAP_USER or OUTLOOK_IMAP_PASS',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }

  const token = process.env.OUTLOOK_GRAPH_TOKEN;
  if (!token) {
    return {
      source: 'outlook',
      status: 'unconfigured',
      detail: 'Missing OUTLOOK_GRAPH_TOKEN (read-only Mail.Read scope)',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }

  try {
    const folderId = encodeURIComponent(ctx.config.outlookFolderId || 'inbox');
    const url = `https://graph.microsoft.com/v1.0/me/mailFolders/${folderId}/messages?$top=40&$orderby=receivedDateTime desc&$select=id,subject,from,receivedDateTime,bodyPreview,body,webLink`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      return {
        source: 'outlook',
        status: 'degraded',
        detail: `Microsoft Graph returned HTTP ${response.status}`,
        cursor: ctx.lastCursor,
        items: [],
        events: [],
      };
    }

    const raw: unknown = await response.json();
    const parsed = GraphMessagesSchema.parse(raw);

    const emails: RawOutlookEmail[] = parsed.value
      .map((msg) => ({
        id: msg.id,
        subject: msg.subject ?? '(No subject)',
        from:
          msg.from?.emailAddress?.name ||
          msg.from?.emailAddress?.address ||
          'Outlook',
        bodyText: msg.body?.content ?? msg.bodyPreview ?? '',
        receivedAt: new Date(msg.receivedDateTime).toISOString(),
        webLink: msg.webLink ?? ctx.config.outlookWebmailUrl,
      }))
      .filter(isWorkSignalEmail);

    return signalsToOutput(
      emails,
      `Synced ${emails.length} Jira/Bitbucket mail signal(s) via Graph`,
      ctx.now,
      ctx.config.outlookWebmailUrl,
    );
  } catch (err) {
    return {
      source: 'outlook',
      status: 'degraded',
      detail: err instanceof Error ? err.message : 'Outlook Graph sync error',
      cursor: ctx.lastCursor,
      items: [],
      events: [],
    };
  }
}
