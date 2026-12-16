import fs from 'node:fs';
import path from 'node:path';
import type {
  ConnectorConfig,
  ConnectorProbeResult,
  Source,
} from '../../shared/types.js';
import { hasBitbucketCredentials } from './bitbucket.js';
import { hasJiraCredentials } from './jira.js';
import { hasOutlookCredentials } from './outlook.js';
import { readPushedOwaSignals } from './owa-session.js';

function classifyNetworkError(err: unknown): { message: string; hint: string | null } {
  const msg = err instanceof Error ? err.message : String(err);
  const cause =
    err instanceof Error && 'cause' in err && err.cause instanceof Error
      ? err.cause.message
      : '';
  const combined = `${msg} ${cause}`;

  if (
    /SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_HAS_EXPIRED/i.test(
      combined,
    )
  ) {
    return {
      message: `TLS certificate verification failed: ${combined.trim()}`,
      hint: 'Export your corporate root CA as .pem and set NODE_EXTRA_CA_CERTS in .env, then restart the server.',
    };
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(combined)) {
    return {
      message: `DNS lookup failed: ${msg}`,
      hint: 'Verify corporate VPN connection and hostname spelling.',
    };
  }
  if (/ECONNREFUSED|ETIMEDOUT|TimeoutError|aborted/i.test(combined)) {
    return {
      message: `Connection failed/timed out: ${msg}`,
      hint: 'Verify corporate VPN / firewall access to this internal host.',
    };
  }
  return { message: msg, hint: null };
}

async function probeJira(config: ConnectorConfig): Promise<ConnectorProbeResult> {
  const start = Date.now();
  if (!hasJiraCredentials(config.jiraProvider)) {
    return {
      source: 'jira',
      ok: false,
      http_status: null,
      latency_ms: Date.now() - start,
      message: 'Missing JIRA_API_TOKEN (or JIRA_EMAIL / JIRA_USERNAME).',
      hint: 'Generate a Personal Access Token in jira.schwarz -> Profile -> Personal Access Tokens.',
    };
  }

  const token = process.env.JIRA_API_TOKEN ?? '';
  const user = process.env.JIRA_USERNAME || process.env.JIRA_EMAIL || '';
  const authHeader =
    config.jiraProvider === 'cloud' || process.env.JIRA_AUTH_TYPE === 'basic'
      ? `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`
      : `Bearer ${token}`;

  const baseUrl = config.jiraBaseUrl.replace(/\/+$/, '');
  const endpoint =
    config.jiraProvider === 'datacenter'
      ? `${baseUrl}/rest/api/2/myself`
      : `${baseUrl}/rest/api/3/myself`;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: authHeader, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });

    const latency_ms = Date.now() - start;
    if (!res.ok) {
      return {
        source: 'jira',
        ok: false,
        http_status: res.status,
        latency_ms,
        message: `Jira returned HTTP ${res.status} from ${endpoint}`,
        hint:
          res.status === 401 || res.status === 403
            ? 'Verify JIRA_API_TOKEN and JIRA_AUTH_TYPE (bearer vs basic).'
            : null,
      };
    }

    const body = (await res.json()) as { displayName?: string; emailAddress?: string };
    const who = body.displayName || body.emailAddress || 'authenticated user';
    return {
      source: 'jira',
      ok: true,
      http_status: res.status,
      latency_ms,
      message: `Connected to ${baseUrl} as ${who} (read-only).`,
      hint: null,
    };
  } catch (err) {
    const classified = classifyNetworkError(err);
    return {
      source: 'jira',
      ok: false,
      http_status: null,
      latency_ms: Date.now() - start,
      message: classified.message,
      hint: classified.hint,
    };
  }
}

async function probeBitbucket(config: ConnectorConfig): Promise<ConnectorProbeResult> {
  const start = Date.now();
  if (!hasBitbucketCredentials(config.bitbucketProvider)) {
    return {
      source: 'bitbucket',
      ok: false,
      http_status: null,
      latency_ms: Date.now() - start,
      message: 'Missing BITBUCKET_TOKEN.',
      hint: 'Generate a read-only HTTP access token in bitbucket.mgm-tp.com -> Manage account -> HTTP access tokens.',
    };
  }

  const token = process.env.BITBUCKET_TOKEN ?? '';
  const username = process.env.BITBUCKET_USERNAME ?? '';
  const authHeader =
    (config.bitbucketProvider === 'cloud' && username) ||
    (config.bitbucketProvider === 'datacenter' &&
      process.env.BITBUCKET_AUTH_TYPE === 'basic' &&
      username)
      ? `Basic ${Buffer.from(`${username}:${token}`).toString('base64')}`
      : `Bearer ${token}`;

  const baseUrl = config.bitbucketBaseUrl.replace(/\/+$/, '');
  const endpoint =
    config.bitbucketProvider === 'datacenter'
      ? `${baseUrl}/rest/api/1.0/dashboard/pull-requests?state=OPEN&limit=1`
      : `${baseUrl}/2.0/user`;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: authHeader, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });

    const latency_ms = Date.now() - start;
    if (!res.ok) {
      return {
        source: 'bitbucket',
        ok: false,
        http_status: res.status,
        latency_ms,
        message: `Bitbucket returned HTTP ${res.status} from ${endpoint}`,
        hint:
          res.status === 401 || res.status === 403
            ? 'Verify BITBUCKET_TOKEN has Project/Repository Read permissions and check BITBUCKET_AUTH_TYPE.'
            : null,
      };
    }

    return {
      source: 'bitbucket',
      ok: true,
      http_status: res.status,
      latency_ms,
      message: `Connected to ${baseUrl} (${config.bitbucketProvider}, read-only).`,
      hint: null,
    };
  } catch (err) {
    const classified = classifyNetworkError(err);
    return {
      source: 'bitbucket',
      ok: false,
      http_status: null,
      latency_ms: Date.now() - start,
      message: classified.message,
      hint: classified.hint,
    };
  }
}

async function probeOutlook(config: ConnectorConfig): Promise<ConnectorProbeResult> {
  const start = Date.now();
  const mode = config.outlookMode;

  if (mode === 'owa_session') {
    const cdpUrl = config.outlookCdpUrl.trim();
    if (cdpUrl) {
      try {
        const res = await fetch(`${cdpUrl.replace(/\/+$/, '')}/json/version`, {
          method: 'GET',
          signal: AbortSignal.timeout(5_000),
        });
        const latency_ms = Date.now() - start;
        if (!res.ok) {
          return {
            source: 'outlook',
            ok: false,
            http_status: res.status,
            latency_ms,
            message: `CDP browser endpoint returned HTTP ${res.status}`,
            hint: 'Start Edge/Chrome with --remote-debugging-port=9222 or clear OUTLOOK_CDP_URL to use the persistent OWA profile.',
          };
        }
        return {
          source: 'outlook',
          ok: true,
          http_status: res.status,
          latency_ms,
          message: `Connected to live browser CDP session at ${cdpUrl}.`,
          hint: null,
        };
      } catch (err) {
        const classified = classifyNetworkError(err);
        return {
          source: 'outlook',
          ok: false,
          http_status: null,
          latency_ms: Date.now() - start,
          message: `CDP connection failed: ${classified.message}`,
          hint: 'Start Edge/Chrome with --remote-debugging-port=9222 or click Open OWA Sign-In Window instead.',
        };
      }
    }

    const profileExists = fs.existsSync(path.resolve(config.outlookProfileDir || 'data/owa-profile'));
    const cached = readPushedOwaSignals();
    if (!profileExists && cached.length === 0) {
      return {
        source: 'outlook',
        ok: false,
        http_status: null,
        latency_ms: Date.now() - start,
        message: 'No saved OWA session profile or pushed tab signals yet.',
        hint: 'Click "Open OWA Sign-In Window" to sign in once, or run the 1-Click Tab Scanner on your open OWA tab.',
      };
    }

    return {
      source: 'outlook',
      ok: true,
      http_status: null,
      latency_ms: Date.now() - start,
      message: `OWA session ready (${profileExists ? 'saved browser profile' : 'no profile'}, ${cached.length} cached tab signal(s)).`,
      hint: null,
    };
  }

  if (
    !hasOutlookCredentials(mode, {
      emlDir: config.outlookEmlDir,
      cdpUrl: config.outlookCdpUrl,
      profileDir: config.outlookProfileDir,
    })
  ) {
    return {
      source: 'outlook',
      ok: false,
      http_status: null,
      latency_ms: Date.now() - start,
      message: `Missing credentials/path for OUTLOOK_MODE=${mode}.`,
      hint:
        mode === 'ews'
          ? 'Set OUTLOOK_EWS_USERNAME + OUTLOOK_EWS_PASSWORD (or OUTLOOK_EWS_TOKEN), or switch to eml.'
          : mode === 'eml'
            ? 'Set OUTLOOK_EML_DIR to a local folder containing exported .eml files.'
            : null,
    };
  }

  if (mode === 'eml') {
    const dir = config.outlookEmlDir || process.env.OUTLOOK_EML_DIR || '';
    if (!dir || !fs.existsSync(dir)) {
      return {
        source: 'outlook',
        ok: false,
        http_status: null,
        latency_ms: Date.now() - start,
        message: `Local .eml directory does not exist: ${dir}`,
        hint: 'Create the folder and configure an Outlook rule or drag-export Jira/Bitbucket emails into it.',
      };
    }
    const emlCount = fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith('.eml')).length;
    return {
      source: 'outlook',
      ok: true,
      http_status: null,
      latency_ms: Date.now() - start,
      message: `Local .eml folder readable (${emlCount} .eml file(s) found).`,
      hint: null,
    };
  }

  if (mode === 'imap') {
    return {
      source: 'outlook',
      ok: true,
      http_status: null,
      latency_ms: Date.now() - start,
      message: 'IMAP credentials detected (use EWS or .eml for zero-dependency sync).',
      hint: null,
    };
  }

  if (mode === 'graph') {
    try {
      const token = process.env.OUTLOOK_GRAPH_TOKEN ?? '';
      const folderId = encodeURIComponent(config.outlookFolderId || 'inbox');
      const res = await fetch(
        `https://graph.microsoft.com/v1.0/me/mailFolders/${folderId}?$select=displayName,totalItemCount`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        },
      );
      const latency_ms = Date.now() - start;
      return {
        source: 'outlook',
        ok: res.ok,
        http_status: res.status,
        latency_ms,
        message: res.ok
          ? 'Microsoft Graph Mail.Read connection succeeded.'
          : `Microsoft Graph returned HTTP ${res.status}.`,
        hint: res.ok ? null : 'Refresh OUTLOOK_GRAPH_TOKEN with Mail.Read scope.',
      };
    } catch (err) {
      const classified = classifyNetworkError(err);
      return {
        source: 'outlook',
        ok: false,
        http_status: null,
        latency_ms: Date.now() - start,
        message: classified.message,
        hint: classified.hint,
      };
    }
  }

  // EWS probe (strictly read-only FindItem MaxEntriesReturned="1")
  const token = process.env.OUTLOOK_EWS_TOKEN;
  const user = process.env.OUTLOOK_EWS_USERNAME;
  const pass = process.env.OUTLOOK_EWS_PASSWORD;
  const authHeader = token
    ? `Bearer ${token}`
    : `Basic ${Buffer.from(`${user ?? ''}:${pass ?? ''}`).toString('base64')}`;

  const soap = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"
               xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"
               xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">
  <soap:Body>
    <m:FindItem Traversal="Shallow">
      <m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>
      <m:IndexedPageItemView MaxEntriesReturned="1" Offset="0" BasePoint="Beginning" />
      <m:ParentFolderIds>
        <t:DistinguishedFolderId Id="${config.outlookFolderId || 'inbox'}" />
      </m:ParentFolderIds>
    </m:FindItem>
  </soap:Body>
</soap:Envelope>`;

  try {
    const res = await fetch(config.outlookEwsUrl, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'text/xml; charset=utf-8',
      },
      body: soap,
      signal: AbortSignal.timeout(10_000),
    });

    const latency_ms = Date.now() - start;
    if (res.status === 401) {
      const wwwAuth = res.headers.get('www-authenticate') ?? '';
      const isNtlm = /ntlm|negotiate/i.test(wwwAuth);
      return {
        source: 'outlook',
        ok: false,
        http_status: 401,
        latency_ms,
        message: isNtlm
          ? 'Exchange EWS requires NTLM/SSO authentication (HTTP 401).'
          : 'Exchange EWS rejected credentials (HTTP 401).',
        hint: isNtlm
          ? 'Switch OUTLOOK_MODE to eml and set OUTLOOK_EML_DIR to a local folder of exported Jira/Bitbucket .eml notifications.'
          : 'Verify OUTLOOK_EWS_USERNAME (domain\\user or email) and OUTLOOK_EWS_PASSWORD.',
      };
    }

    if (!res.ok) {
      return {
        source: 'outlook',
        ok: false,
        http_status: res.status,
        latency_ms,
        message: `Exchange EWS returned HTTP ${res.status}`,
        hint: null,
      };
    }

    return {
      source: 'outlook',
      ok: true,
      http_status: res.status,
      latency_ms,
      message: `Connected to Exchange EWS (${config.outlookEwsUrl}, read-only).`,
      hint: null,
    };
  } catch (err) {
    const classified = classifyNetworkError(err);
    return {
      source: 'outlook',
      ok: false,
      http_status: null,
      latency_ms: Date.now() - start,
      message: classified.message,
      hint: classified.hint,
    };
  }
}

export function probeConnector(
  source: Source,
  config: ConnectorConfig,
): Promise<ConnectorProbeResult> {
  if (source === 'jira') return probeJira(config);
  if (source === 'bitbucket') return probeBitbucket(config);
  return probeOutlook(config);
}
