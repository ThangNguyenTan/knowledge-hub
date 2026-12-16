import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import type { RawOutlookEmail } from './outlook-parser.js';

export const DEFAULT_OWA_CACHE_PATH = 'data/owa-session-cache.json';

export function detectLocalBrowserExecutable(): string | null {
  const candidates = [
    process.env.OUTLOOK_BROWSER_PATH,
    `${process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles ?? 'C:\\Program Files'}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles ?? 'C:\\Program Files'}\\Google\\Chrome\\Application\\chrome.exe`,
  ].filter((c): c is string => Boolean(c));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

interface OwaRawMessageNode {
  ItemId?: { Id?: string };
  Subject?: string;
  DateTimeReceived?: string;
  Preview?: string;
  Body?: { Value?: string };
  UniqueBody?: { Value?: string };
  From?: { Mailbox?: { Name?: string; EmailAddress?: string } };
  Sender?: { Mailbox?: { Name?: string; EmailAddress?: string } };
}

function mapOwaNodeToEmail(
  row: OwaRawMessageNode,
  fallbackId: string,
  webmailUrl: string,
): RawOutlookEmail {
  const id = row.ItemId?.Id ?? fallbackId;
  const subject = row.Subject ?? '(No subject)';
  const mailbox = row.From?.Mailbox ?? row.Sender?.Mailbox;
  const from =
    mailbox?.Name && mailbox?.EmailAddress
      ? `${mailbox.Name} <${mailbox.EmailAddress}>`
      : mailbox?.Name || mailbox?.EmailAddress || 'OWA';
  const receivedAt = row.DateTimeReceived
    ? new Date(row.DateTimeReceived).toISOString()
    : new Date().toISOString();
  const bodyText =
    row.Body?.Value || row.UniqueBody?.Value || row.Preview || subject;

  return {
    id,
    subject,
    from,
    bodyText,
    receivedAt,
    webLink: webmailUrl,
  };
}

export function parseOwaFindItemJson(
  payload: unknown,
  webmailUrl: string,
): RawOutlookEmail[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = (payload as { Body?: unknown }).Body;
  if (!body || typeof body !== 'object') return [];
  const respMsgs = (body as { ResponseMessages?: { Items?: unknown[] } }).ResponseMessages;
  const itemsArr = respMsgs?.Items;
  if (!Array.isArray(itemsArr) || itemsArr.length === 0) return [];

  const firstMsg = itemsArr[0] as {
    RootFolder?: { Items?: OwaRawMessageNode[] };
  };
  const rawItems = firstMsg?.RootFolder?.Items;
  if (!Array.isArray(rawItems)) return [];

  return rawItems.map((row, i) =>
    mapOwaNodeToEmail(row, `owa-item-${i + 1}`, webmailUrl),
  );
}

export function parseOwaGetItemJson(
  payload: unknown,
  webmailUrl: string,
): RawOutlookEmail[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = (payload as { Body?: unknown }).Body;
  if (!body || typeof body !== 'object') return [];
  const respMsgs = (body as { ResponseMessages?: { Items?: unknown[] } }).ResponseMessages;
  const responseItems = respMsgs?.Items;
  if (!Array.isArray(responseItems)) return [];

  const results: RawOutlookEmail[] = [];
  for (const resp of responseItems) {
    const items = (resp as { Items?: OwaRawMessageNode[] })?.Items;
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      results.push(
        mapOwaNodeToEmail(item, `owa-getitem-${results.length + 1}`, webmailUrl),
      );
    }
  }
  return results;
}

export interface OwaDomRowInput {
  id?: string;
  ariaLabel?: string;
  innerText?: string;
  subject?: string;
  from?: string;
  preview?: string;
  receivedAt?: string;
}

const DATE_OR_GROUP_LINE_REGEX =
  /^(?:today|yesterday|last week|last month|older|\d{1,2}:\d{2}\s*(?:am|pm)?|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:mon|tue|wed|thu|fri|sat|sun)\b.*)$/i;

export function parseOwaDomRows(
  rows: OwaDomRowInput[],
  webmailUrl: string,
): RawOutlookEmail[] {
  const results: RawOutlookEmail[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row) continue;

    let subject = (row.subject ?? '').trim();
    let from = (row.from ?? '').trim();
    let bodyText = (row.preview ?? '').trim();
    const rawBlock = (row.innerText ?? row.ariaLabel ?? '').trim();

    if (!subject && rawBlock) {
      const lines = rawBlock
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !DATE_OR_GROUP_LINE_REGEX.test(l));

      if (lines.length >= 2) {
        from = from || lines[0]!;
        subject = lines[1]!;
        bodyText = bodyText || lines.slice(2).join(' ') || subject;
      } else {
        subject = lines[0] ?? rawBlock;
        from = from || 'Outlook Web';
        bodyText = bodyText || rawBlock;
      }
    }

    if (!subject) continue;
    from = from || 'Outlook Web';
    bodyText = bodyText || subject;

    const parsedDate = row.receivedAt ? new Date(row.receivedAt) : new Date();
    const receivedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    const stableId =
      row.id?.trim() ||
      `owa-dom-${Buffer.from(`${subject}|${from}`.slice(0, 80)).toString('base64url')}`;

    results.push({
      id: stableId,
      subject,
      from,
      bodyText,
      receivedAt,
      webLink: webmailUrl,
    });
  }
  return results;
}

export function savePushedOwaSignals(
  emails: RawOutlookEmail[],
  cachePath: string = DEFAULT_OWA_CACHE_PATH,
): void {
  const resolved = path.resolve(cachePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const existing = readPushedOwaSignals(resolved);
  const byId = new Map<string, RawOutlookEmail>();
  for (const e of existing) {
    byId.set(e.id, e);
  }
  for (const e of emails) {
    byId.set(e.id, e);
  }
  const merged = [...byId.values()]
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    .slice(0, 100);
  fs.writeFileSync(resolved, JSON.stringify(merged, null, 2), 'utf8');
}

export function readPushedOwaSignals(
  cachePath: string = DEFAULT_OWA_CACHE_PATH,
): RawOutlookEmail[] {
  const resolved = path.resolve(cachePath);
  if (!fs.existsSync(resolved)) return [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    return Array.isArray(parsed) ? (parsed as RawOutlookEmail[]) : [];
  } catch {
    return [];
  }
}

export function hasOwaSessionState(
  cdpUrl: string,
  profileDir: string,
  cachePath: string = DEFAULT_OWA_CACHE_PATH,
): boolean {
  if (cdpUrl.trim().length > 0) return true;
  if (profileDir && fs.existsSync(path.resolve(profileDir))) return true;
  if (fs.existsSync(path.resolve(cachePath))) return true;
  return false;
}

export async function openOwaSignInWindow(
  webmailUrl: string,
  profileDir: string,
): Promise<{ launched: boolean; browser: string; profile_dir: string; url: string }> {
  const executablePath = detectLocalBrowserExecutable();
  if (!executablePath) {
    throw new Error('Could not find Microsoft Edge or Google Chrome executable on this machine.');
  }

  const resolvedProfile = path.resolve(profileDir || 'data/owa-profile');
  fs.mkdirSync(resolvedProfile, { recursive: true });

  const context = await chromium.launchPersistentContext(resolvedProfile, {
    headless: false,
    executablePath,
    viewport: null,
  });

  const page = context.pages()[0] ?? (await context.newPage());
  void page.goto(webmailUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {
    // User completes SSO/MFA interactively in the visible browser window
  });

  return {
    launched: true,
    browser: path.basename(executablePath),
    profile_dir: resolvedProfile,
    url: webmailUrl,
  };
}

export async function scanOwaSession(opts: {
  webmailUrl: string;
  cdpUrl: string;
  profileDir: string;
  allowBrowserLaunch?: boolean;
}): Promise<{
  authenticated: boolean;
  emails: RawOutlookEmail[];
  detail: string;
  needsSignIn?: boolean;
  skippedBrowserLaunch?: boolean;
}> {
  const hasCdp = opts.cdpUrl.trim().length > 0;
  const resolvedProfile = path.resolve(opts.profileDir || 'data/owa-profile');
  const hasProfile = fs.existsSync(resolvedProfile);
  const allowLaunch =
    opts.allowBrowserLaunch === true || process.env.OUTLOOK_ALLOW_BROWSER_SYNC === 'true';

  if (!hasCdp && !allowLaunch) {
    return {
      authenticated: false,
      skippedBrowserLaunch: true,
      emails: [],
      detail: 'Silent OWA mode (background browser launch disabled to prevent login popups).',
    };
  }

  if (!hasCdp && !hasProfile) {
    return {
      authenticated: false,
      needsSignIn: true,
      emails: [],
      detail: 'No saved OWA browser profile or CDP URL configured yet.',
    };
  }

  const executablePath = detectLocalBrowserExecutable();
  if (!hasCdp && !executablePath) {
    return {
      authenticated: false,
      emails: [],
      detail: 'Edge/Chrome executable not found for headless OWA profile scan.',
    };
  }

  let browserToDisconnect: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;
  let persistentCtx: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | null = null;
  let activePage: import('playwright-core').Page | null = null;

  try {
    const targetOrigin = new URL(opts.webmailUrl).origin;

    if (hasCdp) {
      browserToDisconnect = await chromium.connectOverCDP(opts.cdpUrl.trim(), {
        timeout: 8_000,
      });
      const contexts = browserToDisconnect.contexts();
      const ctx = contexts[0];
      if (!ctx) {
        return {
          authenticated: false,
          emails: [],
          detail: 'Connected to CDP browser, but no browser context was found.',
        };
      }
      const existing = ctx.pages().find((p) => p.url().startsWith(targetOrigin));
      if (!existing) {
        return {
          authenticated: false,
          skippedBrowserLaunch: true,
          emails: [],
          detail: 'No open OWA tab found in CDP browser (skipped opening a new login window).',
        };
      }
      activePage = existing;
    } else {
      persistentCtx = await chromium.launchPersistentContext(resolvedProfile, {
        headless: true,
        executablePath: executablePath!,
      });
      activePage = persistentCtx.pages()[0] ?? (await persistentCtx.newPage());
      await activePage.goto(opts.webmailUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    }

    await activePage.waitForTimeout(1500);
    const currentUrl = activePage.url().toLowerCase();
    const hasPasswordField = await activePage
      .locator('input[type="password"]')
      .first()
      .isVisible()
      .catch(() => false);

    if (
      hasPasswordField ||
      currentUrl.includes('/auth/logon') ||
      currentUrl.includes('login.microsoftonline.com')
    ) {
      return {
        authenticated: false,
        needsSignIn: true,
        emails: [],
        detail: 'OWA session is not signed in or has expired. Click Open OWA Sign-In Window.',
      };
    }

    // 1. Read-only Classic Exchange OWA FindItem + GetItem for work-signal messages
    const owaApiResult = await activePage
      .evaluate(async () => {
        const canaryCookie = document.cookie
          .split(';')
          .map((c) => c.trim())
          .find((c) => c.startsWith('X-OWA-CANARY='));
        const canary = canaryCookie ? decodeURIComponent(canaryCookie.split('=')[1] ?? '') : '';
        if (!canary) return null;

        const headers = {
          'Content-Type': 'application/json; charset=utf-8',
          'X-OWA-CANARY': canary,
        };

        const findPayload = {
          __type: 'FindItemJsonRequest:#Exchange',
          Header: {
            __type: 'JsonRequestHeaders:#Exchange',
            RequestServerVersion: 'Exchange2016',
            TimeZoneContext: {
              __type: 'TimeZoneContext:#Exchange',
              TimeZoneDefinition: { __type: 'TimeZoneDefinitionType:#Exchange', Id: 'UTC' },
            },
          },
          Body: {
            __type: 'FindItemRequest:#Exchange',
            ItemShape: { __type: 'ItemResponseShape:#Exchange', BaseShape: 'Default' },
            ParentFolderIds: [{ __type: 'DistinguishedFolderId:#Exchange', Id: 'inbox' }],
            Traversal: 'Shallow',
            SortOrder: [
              {
                __type: 'SortResults:#Exchange',
                Order: 'Descending',
                Path: { __type: 'PropertyUri:#Exchange', FieldURI: 'DateTimeReceived' },
              },
            ],
            Paging: {
              __type: 'IndexedPageView:#Exchange',
              BasePoint: 'Beginning',
              Offset: 0,
              MaxEntriesReturned: 60,
            },
          },
        };

        const findRes = await fetch('/owa/service.svc?action=FindItem', {
          method: 'POST',
          headers: { ...headers, Action: 'FindItem' },
          body: JSON.stringify(findPayload),
        });
        if (!findRes.ok) return null;
        const findJson = (await findRes.json()) as {
          Body?: {
            ResponseMessages?: {
              Items?: Array<{
                RootFolder?: {
                  Items?: Array<{
                    ItemId?: { Id?: string; ChangeKey?: string };
                    Subject?: string;
                    Preview?: string;
                    From?: { Mailbox?: { Name?: string; EmailAddress?: string } };
                  }>;
                };
              }>;
            };
          };
        };

        const rawItems = findJson.Body?.ResponseMessages?.Items?.[0]?.RootFolder?.Items ?? [];
        const workIds = rawItems
          .filter((item) => {
            const text = `${item.Subject ?? ''}\n${item.Preview ?? ''}\n${item.From?.Mailbox?.EmailAddress ?? ''}`.toLowerCase();
            return (
              text.includes('jira') ||
              text.includes('bitbucket') ||
              text.includes('pull request') ||
              /[A-Z]{2,10}-\d+/.test(item.Subject ?? '')
            );
          })
          .map((item) => item.ItemId)
          .filter((id): id is { Id: string; ChangeKey?: string } => Boolean(id?.Id))
          .slice(0, 25);

        let getJson: unknown = null;
        if (workIds.length > 0) {
          const getPayload = {
            __type: 'GetItemJsonRequest:#Exchange',
            Header: {
              __type: 'JsonRequestHeaders:#Exchange',
              RequestServerVersion: 'Exchange2016',
              TimeZoneContext: {
                __type: 'TimeZoneContext:#Exchange',
                TimeZoneDefinition: { __type: 'TimeZoneDefinitionType:#Exchange', Id: 'UTC' },
              },
            },
            Body: {
              __type: 'GetItemRequest:#Exchange',
              ItemShape: {
                __type: 'ItemResponseShape:#Exchange',
                BaseShape: 'Default',
                BodyType: 'Text',
                BlockExternalImages: true,
              },
              ItemIds: workIds.map((id) => ({
                __type: 'ItemId:#Exchange',
                Id: id.Id,
                ChangeKey: id.ChangeKey,
              })),
            },
          };

          const getRes = await fetch('/owa/service.svc?action=GetItem', {
            method: 'POST',
            headers: { ...headers, Action: 'GetItem' },
            body: JSON.stringify(getPayload),
          });
          if (getRes.ok) {
            getJson = (await getRes.json()) as unknown;
          }
        }

        return { findJson, getJson };
      })
      .catch(() => null);

    if (owaApiResult) {
      const detailedEmails = parseOwaGetItemJson(owaApiResult.getJson, opts.webmailUrl);
      const summaryEmails = parseOwaFindItemJson(owaApiResult.findJson, opts.webmailUrl);
      const byId = new Map<string, RawOutlookEmail>();
      for (const e of summaryEmails) byId.set(e.id, e);
      for (const e of detailedEmails) byId.set(e.id, e);
      const merged = [...byId.values()];
      if (merged.length > 0) {
        return {
          authenticated: true,
          emails: merged,
          detail: `Scanned ${merged.length} inbox message(s) via active OWA session`,
        };
      }
    }

    // 2. Fallback: read-only Classic Exchange OWA DOM scan
    const domRows = await activePage.evaluate(() => {
      const candidates = Array.from(
        document.querySelectorAll('[role="option"], [role="row"], [data-convid]'),
      ).slice(0, 60);

      return candidates.map((el) => ({
        id:
          el.getAttribute('data-convid') ||
          el.getAttribute('data-itemid') ||
          el.id ||
          undefined,
        ariaLabel: el.getAttribute('aria-label') || undefined,
        innerText: (el as HTMLElement).innerText || undefined,
      }));
    });

    const parsedDom = parseOwaDomRows(domRows, opts.webmailUrl);
    return {
      authenticated: true,
      emails: parsedDom,
      detail: `Scanned ${parsedDom.length} inbox row(s) from active OWA DOM`,
    };
  } catch (err) {
    return {
      authenticated: false,
      emails: [],
      detail: err instanceof Error ? err.message : 'OWA browser session scan failed',
    };
  } finally {
    if (browserToDisconnect) {
      await browserToDisconnect.close().catch(() => {});
    }
    if (persistentCtx) {
      await persistentCtx.close().catch(() => {});
    }
  }
}

export function buildOwaScannerSnippet(apiOrigin: string): {
  api_endpoint: string;
  bookmarklet: string;
  console_script: string;
} {
  const endpoint = `${apiOrigin.replace(/\/+$/, '')}/api/outlook/ingest-session`;
  const scriptBody = `(async()=>{const endpoint=${JSON.stringify(endpoint)};const canaryC=document.cookie.split(';').map(c=>c.trim()).find(c=>c.startsWith('X-OWA-CANARY='));const canary=canaryC?decodeURIComponent(canaryC.split('=')[1]||''):'';let emails=[];if(canary){try{const hdr={'Content-Type':'application/json; charset=utf-8','X-OWA-CANARY':canary};const fRes=await fetch('/owa/service.svc?action=FindItem',{method:'POST',headers:{...hdr,Action:'FindItem'},body:JSON.stringify({__type:'FindItemJsonRequest:#Exchange',Header:{__type:'JsonRequestHeaders:#Exchange',RequestServerVersion:'Exchange2016',TimeZoneContext:{__type:'TimeZoneContext:#Exchange',TimeZoneDefinition:{__type:'TimeZoneDefinitionType:#Exchange',Id:'UTC'}}},Body:{__type:'FindItemRequest:#Exchange',ItemShape:{__type:'ItemResponseShape:#Exchange',BaseShape:'Default'},ParentFolderIds:[{__type:'DistinguishedFolderId:#Exchange',Id:'inbox'}],Traversal:'Shallow',SortOrder:[{__type:'SortResults:#Exchange',Order:'Descending',Path:{__type:'PropertyUri:#Exchange',FieldURI:'DateTimeReceived'}}],Paging:{__type:'IndexedPageView:#Exchange',BasePoint:'Beginning',Offset:0,MaxEntriesReturned:60}}})});if(fRes.ok){const fj=await fRes.json();const raw=fj?.Body?.ResponseMessages?.Items?.[0]?.RootFolder?.Items||[];const work=raw.filter(it=>/jira|bitbucket|pull request|[A-Z]{2,10}-\\d+/i.test((it.Subject||'')+' '+(it.Preview||'')+' '+(it.From?.Mailbox?.EmailAddress||'')));let bodyMap=new Map();if(work.length){const gRes=await fetch('/owa/service.svc?action=GetItem',{method:'POST',headers:{...hdr,Action:'GetItem'},body:JSON.stringify({__type:'GetItemJsonRequest:#Exchange',Header:{__type:'JsonRequestHeaders:#Exchange',RequestServerVersion:'Exchange2016',TimeZoneContext:{__type:'TimeZoneContext:#Exchange',TimeZoneDefinition:{__type:'TimeZoneDefinitionType:#Exchange',Id:'UTC'}}},Body:{__type:'GetItemRequest:#Exchange',ItemShape:{__type:'ItemResponseShape:#Exchange',BaseShape:'Default',BodyType:'Text',BlockExternalImages:true},ItemIds:work.slice(0,25).map(w=>({__type:'ItemId:#Exchange',Id:w.ItemId.Id,ChangeKey:w.ItemId.ChangeKey}))}})});if(gRes.ok){const gj=await gRes.json();for(const rm of (gj?.Body?.ResponseMessages?.Items||[])){for(const gi of (rm?.Items||[])){if(gi?.ItemId?.Id)bodyMap.set(gi.ItemId.Id,gi.Body?.Value||gi.UniqueBody?.Value||'');}}}}emails=raw.map((it,i)=>({id:it.ItemId?.Id||('owa-'+i),subject:it.Subject||'(No subject)',from:it.From?.Mailbox?.Name||it.From?.Mailbox?.EmailAddress||'OWA',bodyText:bodyMap.get(it.ItemId?.Id)||it.Preview||it.Subject||'',receivedAt:it.DateTimeReceived||new Date().toISOString(),webLink:location.href}));}}catch(e){console.warn('OWA FindItem fallback to DOM',e);}}if(!emails.length){const re=/^(today|yesterday|last week|\\d{1,2}:\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4})/i;emails=Array.from(document.querySelectorAll('[role="option"],[role="row"],[data-convid]')).slice(0,60).map((el,i)=>{const ls=(el.innerText||el.getAttribute('aria-label')||'').split(/\\r?\\n/).map(s=>s.trim()).filter(s=>s&&!re.test(s));return{id:el.getAttribute('data-convid')||el.getAttribute('data-itemid')||('owa-dom-'+i),from:ls[0]||'OWA',subject:ls[1]||ls[0]||'',bodyText:ls.slice(2).join(' ')||ls[1]||'',receivedAt:new Date().toISOString(),webLink:location.href};}).filter(r=>r.subject.length>0);}const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({emails})});const data=await res.json();alert('TodayBrief synced '+data.matched_work_signals+' work signal(s) from '+data.received+' OWA message(s).');})();`;

  return {
    api_endpoint: endpoint,
    bookmarklet: `javascript:${encodeURIComponent(scriptBody)}`,
    console_script: scriptBody,
  };
}
