import fs from 'node:fs';
import path from 'node:path';
import type {
  ConnectorConfig,
  EnvKeyGroup,
  EnvKeyStatus,
  EnvSetupState,
} from '../../shared/types.js';
import { hasBitbucketCredentials } from '../connectors/bitbucket.js';
import { hasJiraCredentials } from '../connectors/jira.js';
import { hasOutlookCredentials } from '../connectors/outlook.js';

export interface EnvKeyDefinition {
  key: string;
  group: EnvKeyGroup;
  label: string;
  secret: boolean;
  default_value: string;
  required_for: string;
  placeholder: string;
  help: string;
  requires_restart: boolean;
  options?: string[];
}

export const ENV_KEY_DEFINITIONS: EnvKeyDefinition[] = [
  // Jira (jira.schwarz)
  {
    key: 'JIRA_PROVIDER',
    group: 'jira',
    label: 'Jira Provider',
    secret: false,
    default_value: 'datacenter',
    required_for: 'All Jira modes',
    placeholder: 'datacenter',
    help: 'Use datacenter for https://jira.schwarz (/rest/api/2).',
    requires_restart: false,
    options: ['datacenter', 'cloud'],
  },
  {
    key: 'JIRA_BASE_URL',
    group: 'jira',
    label: 'Jira Base URL',
    secret: false,
    default_value: 'https://jira.schwarz',
    required_for: 'All Jira modes',
    placeholder: 'https://jira.schwarz',
    help: 'Base URL of your Jira instance without trailing slash.',
    requires_restart: false,
  },
  {
    key: 'JIRA_AUTH_TYPE',
    group: 'jira',
    label: 'Jira Auth Type',
    secret: false,
    default_value: 'bearer',
    required_for: 'Jira Data Center',
    placeholder: 'bearer',
    help: 'bearer for Personal Access Token (PAT); basic if using username + password/token.',
    requires_restart: false,
    options: ['bearer', 'basic'],
  },
  {
    key: 'JIRA_API_TOKEN',
    group: 'jira',
    label: 'Jira Personal Access Token',
    secret: true,
    default_value: '',
    required_for: 'Required (Live Jira)',
    placeholder: 'Paste read-only PAT from jira.schwarz -> Profile -> Personal Access Tokens',
    help: 'Generate in jira.schwarz -> Profile -> Personal Access Tokens.',
    requires_restart: false,
  },
  {
    key: 'JIRA_USERNAME',
    group: 'jira',
    label: 'Jira Username',
    secret: false,
    default_value: '',
    required_for: 'Only if JIRA_AUTH_TYPE=basic',
    placeholder: 'your.username',
    help: 'Only needed when JIRA_AUTH_TYPE=basic.',
    requires_restart: false,
  },
  {
    key: 'JIRA_EMAIL',
    group: 'jira',
    label: 'Jira Email (Cloud only)',
    secret: false,
    default_value: '',
    required_for: 'Only if JIRA_PROVIDER=cloud',
    placeholder: 'you@company.com',
    help: 'Only needed for Atlassian Cloud Basic auth.',
    requires_restart: false,
  },
  {
    key: 'JIRA_JQL',
    group: 'jira',
    label: 'Jira JQL Filter',
    secret: false,
    default_value:
      'assignee = currentUser() AND statusCategory != Done ORDER BY priority DESC, updated DESC',
    required_for: 'Optional',
    placeholder: 'assignee = currentUser() AND statusCategory != Done',
    help: 'Read-only JQL query for assigned/active tickets.',
    requires_restart: false,
  },

  // Bitbucket (bitbucket.mgm-tp.com)
  {
    key: 'BITBUCKET_PROVIDER',
    group: 'bitbucket',
    label: 'Bitbucket Provider',
    secret: false,
    default_value: 'datacenter',
    required_for: 'All Bitbucket modes',
    placeholder: 'datacenter',
    help: 'Use datacenter for https://bitbucket.mgm-tp.com (/rest/api/1.0).',
    requires_restart: false,
    options: ['datacenter', 'cloud'],
  },
  {
    key: 'BITBUCKET_BASE_URL',
    group: 'bitbucket',
    label: 'Bitbucket Base URL',
    secret: false,
    default_value: 'https://bitbucket.mgm-tp.com',
    required_for: 'All Bitbucket modes',
    placeholder: 'https://bitbucket.mgm-tp.com',
    help: 'Base URL of your Bitbucket Data Center server.',
    requires_restart: false,
  },
  {
    key: 'BITBUCKET_AUTH_TYPE',
    group: 'bitbucket',
    label: 'Bitbucket Auth Type',
    secret: false,
    default_value: 'bearer',
    required_for: 'Bitbucket Data Center',
    placeholder: 'bearer',
    help: 'bearer for HTTP Access Token (PAT); basic if using username + password/token.',
    requires_restart: false,
    options: ['bearer', 'basic'],
  },
  {
    key: 'BITBUCKET_TOKEN',
    group: 'bitbucket',
    label: 'Bitbucket HTTP Access Token',
    secret: true,
    default_value: '',
    required_for: 'Required (Live Bitbucket)',
    placeholder: 'Paste read-only HTTP access token',
    help: 'Generate in bitbucket.mgm-tp.com -> Manage account -> HTTP access tokens (Project/Repository Read).',
    requires_restart: false,
  },
  {
    key: 'BITBUCKET_PROJECT',
    group: 'bitbucket',
    label: 'Default Project Key',
    secret: false,
    default_value: 'WFM',
    required_for: 'Mock / fallback links',
    placeholder: 'WFM',
    help: 'Default Bitbucket project key (Data Center dashboard auto-discovers all projects).',
    requires_restart: false,
  },
  {
    key: 'BITBUCKET_REPOS',
    group: 'bitbucket',
    label: 'Repository Filter',
    secret: false,
    default_value: '',
    required_for: 'Optional (blank = all Dashboard PRs)',
    placeholder: 'wfm-bsd-client-next, wfm-api-gateway',
    help: 'Comma-separated repo slugs. Leave blank on Data Center to sync all open Dashboard PRs.',
    requires_restart: false,
  },
  {
    key: 'BITBUCKET_USERNAME',
    group: 'bitbucket',
    label: 'Bitbucket Username',
    secret: false,
    default_value: '',
    required_for: 'Only if basic or Cloud',
    placeholder: 'your.username',
    help: 'Only needed when BITBUCKET_AUTH_TYPE=basic or Bitbucket Cloud.',
    requires_restart: false,
  },

  // Outlook / Exchange OWA (webmail.mgm-tp.com)
  {
    key: 'OUTLOOK_MODE',
    group: 'outlook',
    label: 'Outlook Transport',
    secret: false,
    default_value: 'owa_session',
    required_for: 'All Outlook modes',
    placeholder: 'owa_session',
    help: 'owa_session scans your signed-in OWA browser session (zero password); ews/eml/imap/graph also supported.',
    requires_restart: false,
    options: ['owa_session', 'ews', 'eml', 'imap', 'graph'],
  },
  {
    key: 'OUTLOOK_WEBMAIL_URL',
    group: 'outlook',
    label: 'OWA Webmail URL',
    secret: false,
    default_value: 'https://webmail.mgm-tp.com/owa/#path=/mail',
    required_for: 'Deep links & OWA session',
    placeholder: 'https://webmail.mgm-tp.com/owa/#path=/mail',
    help: 'OWA Inbox URL scanned in owa_session mode and cited on notification signals.',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_CDP_URL',
    group: 'outlook',
    label: 'Browser CDP URL (Optional)',
    secret: false,
    default_value: '',
    required_for: 'Optional (attach to running Edge/Chrome)',
    placeholder: 'http://localhost:9222',
    help: 'If Edge/Chrome runs with --remote-debugging-port=9222, attaches read-only to your active OWA tab.',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_PROFILE_DIR',
    group: 'outlook',
    label: 'Saved OWA Profile Directory',
    secret: false,
    default_value: 'data/owa-profile',
    required_for: 'Used by owa_session persistent login',
    placeholder: 'data/owa-profile',
    help: 'Gitignored Edge/Chrome profile directory created when you click Open OWA Sign-In Window.',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_EWS_URL',
    group: 'outlook',
    label: 'Exchange EWS Endpoint',
    secret: false,
    default_value: 'https://webmail.mgm-tp.com/EWS/Exchange.asmx',
    required_for: 'Required if OUTLOOK_MODE=ews',
    placeholder: 'https://webmail.mgm-tp.com/EWS/Exchange.asmx',
    help: 'Exchange Web Services SOAP endpoint for read-only FindItem/GetItem.',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_EWS_USERNAME',
    group: 'outlook',
    label: 'EWS Username',
    secret: false,
    default_value: '',
    required_for: 'Required if OUTLOOK_MODE=ews (Basic)',
    placeholder: 'domain\\username or user@mgm-tp.com',
    help: 'Exchange username for EWS Basic auth (unless using OUTLOOK_EWS_TOKEN).',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_EWS_PASSWORD',
    group: 'outlook',
    label: 'EWS Password',
    secret: true,
    default_value: '',
    required_for: 'Required if OUTLOOK_MODE=ews (Basic)',
    placeholder: 'Exchange password',
    help: 'Stored only in gitignored .env; never returned to the browser.',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_EWS_TOKEN',
    group: 'outlook',
    label: 'EWS Bearer Token (Optional)',
    secret: true,
    default_value: '',
    required_for: 'Optional (if EWS uses OAuth)',
    placeholder: 'Bearer token (if applicable)',
    help: 'Use instead of username/password if your Exchange server accepts Bearer tokens.',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_EML_DIR',
    group: 'outlook',
    label: 'Local .eml Folder Path',
    secret: false,
    default_value: '',
    required_for: 'Required if OUTLOOK_MODE=eml',
    placeholder: 'C:\\Users\\you\\OutlookSignals',
    help: 'Fallback if EWS enforces NTLM/SSO: drop or rule-export .eml files here.',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_FOLDER_ID',
    group: 'outlook',
    label: 'Mailbox Folder ID',
    secret: false,
    default_value: 'inbox',
    required_for: 'Optional',
    placeholder: 'inbox',
    help: 'Distinguished folder ID (default: inbox).',
    requires_restart: false,
  },
  {
    key: 'OUTLOOK_GRAPH_TOKEN',
    group: 'outlook',
    label: 'Microsoft Graph Token (M365 only)',
    secret: true,
    default_value: '',
    required_for: 'Only if OUTLOOK_MODE=graph',
    placeholder: 'Mail.Read bearer token',
    help: 'Only used for Microsoft 365 cloud Graph API.',
    requires_restart: false,
  },

  // Runtime & Corporate TLS
  {
    key: 'TODAYBRIEF_MODE',
    group: 'runtime',
    label: 'Runtime Mode',
    secret: false,
    default_value: 'mock',
    required_for: 'Runtime',
    placeholder: 'mock',
    help: 'Use mock for pre-seeded fixtures, live for real connectors.',
    requires_restart: false,
    options: ['mock', 'live'],
  },
  {
    key: 'NODE_EXTRA_CA_CERTS',
    group: 'runtime',
    label: 'Corporate CA Bundle (.pem)',
    secret: false,
    default_value: '',
    required_for: 'Optional (internal TLS)',
    placeholder: 'C:\\certs\\corp-root-ca.pem',
    help: 'Path to internal corporate root CA .pem if self-signed TLS fails. Requires server restart.',
    requires_restart: true,
  },
  {
    key: 'WEB_PORT',
    group: 'runtime',
    label: 'Web Dashboard Port',
    secret: false,
    default_value: '4810',
    required_for: 'Runtime',
    placeholder: '4810',
    help: 'Vite dev server port. Requires restart.',
    requires_restart: true,
  },
  {
    key: 'PORT',
    group: 'runtime',
    label: 'API Server Port',
    secret: false,
    default_value: '4811',
    required_for: 'Runtime',
    placeholder: '4811',
    help: 'Hono API server port. Requires restart.',
    requires_restart: true,
  },

  // AI Gateway (OmniRoute / OpenAI)
  {
    key: 'AI_PROVIDER',
    group: 'llm',
    label: 'AI Gateway Provider',
    secret: false,
    default_value: 'omniroute',
    required_for: 'AI polish, triage & Q&A',
    placeholder: 'omniroute',
    help: 'Use omniroute for local OmniRoute gateway (port 20128), openai for direct OpenAI, or disabled.',
    requires_restart: false,
    options: ['omniroute', 'openai', 'disabled'],
  },
  {
    key: 'OMNIROUTE_BASE_URL',
    group: 'llm',
    label: 'OmniRoute Base URL',
    secret: false,
    default_value: 'http://localhost:20128/v1',
    required_for: 'OmniRoute',
    placeholder: 'http://localhost:20128/v1',
    help: 'OpenAI-compatible /v1 endpoint served by OmniRoute.',
    requires_restart: false,
  },
  {
    key: 'OMNIROUTE_MODEL',
    group: 'llm',
    label: 'OmniRoute Model / Combo',
    secret: false,
    default_value: 'auto',
    required_for: 'OmniRoute',
    placeholder: 'auto',
    help: 'Route model ID (e.g. auto, claude-sonnet-4-5, or your OmniRoute combo name).',
    requires_restart: false,
  },
  {
    key: 'OMNIROUTE_API_KEY',
    group: 'llm',
    label: 'OmniRoute API Key (Optional)',
    secret: true,
    default_value: '',
    required_for: 'Optional for local auto route',
    placeholder: 'Paste OmniRoute API key if auth is enabled',
    help: 'Optional when OmniRoute runs locally in keyless auto mode; write-only in gitignored .env.',
    requires_restart: false,
  },
  {
    key: 'OPENAI_API_KEY',
    group: 'llm',
    label: 'OpenAI API Key (Fallback)',
    secret: true,
    default_value: '',
    required_for: 'Only if AI_PROVIDER=openai',
    placeholder: 'sk-...',
    help: 'Used only when AI_PROVIDER=openai.',
    requires_restart: false,
  },
  {
    key: 'OPENAI_MODEL',
    group: 'llm',
    label: 'OpenAI Model',
    secret: false,
    default_value: 'gpt-4o-mini',
    required_for: 'Only if AI_PROVIDER=openai',
    placeholder: 'gpt-4o-mini',
    help: 'Model used when AI_PROVIDER=openai.',
    requires_restart: false,
  },
];

const ALLOWED_KEY_MAP = new Map<string, EnvKeyDefinition>(
  ENV_KEY_DEFINITIONS.map((d) => [d.key, d]),
);

function parseEnvFileMap(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    map.set(k, v);
  }
  return map;
}

function formatEnvValue(val: string): string {
  if (/[\s#"']/.test(val)) {
    const escaped = val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return val;
}

export function getEnvSetupState(
  envFilePath: string = path.resolve('.env'),
  dbConfig?: ConnectorConfig,
): EnvSetupState {
  const resolved = path.resolve(envFilePath);
  const envFileExists = fs.existsSync(resolved);
  const fileValues = envFileExists
    ? parseEnvFileMap(fs.readFileSync(resolved, 'utf8'))
    : new Map<string, string>();

  const keys: EnvKeyStatus[] = ENV_KEY_DEFINITIONS.map((def) => {
    const rawVal = process.env[def.key] ?? fileValues.get(def.key) ?? '';
    const isSet = rawVal.trim().length > 0;
    const value = def.secret ? null : isSet ? rawVal : null;

    return {
      key: def.key,
      group: def.group,
      label: def.label,
      secret: def.secret,
      is_set: isSet,
      value,
      default_value: def.default_value,
      required_for: def.required_for,
      placeholder: def.placeholder,
      help: def.help,
      requires_restart: def.requires_restart,
      options: def.options,
    };
  });

  const jiraProvider =
    dbConfig?.jiraProvider ??
    (process.env.JIRA_PROVIDER === 'cloud' ? 'cloud' : 'datacenter');
  const bbProvider =
    dbConfig?.bitbucketProvider ??
    (process.env.BITBUCKET_PROVIDER === 'cloud' ? 'cloud' : 'datacenter');
  const outlookMode =
    dbConfig?.outlookMode ??
    (process.env.OUTLOOK_MODE === 'ews' ||
    process.env.OUTLOOK_MODE === 'eml' ||
    process.env.OUTLOOK_MODE === 'imap' ||
    process.env.OUTLOOK_MODE === 'graph'
      ? process.env.OUTLOOK_MODE
      : 'owa_session');

  return {
    env_file_exists: envFileExists,
    env_file_path: resolved,
    keys,
    groups_ready: {
      jira: hasJiraCredentials(jiraProvider),
      bitbucket: hasBitbucketCredentials(bbProvider),
      outlook: hasOutlookCredentials(outlookMode, {
        emlDir: dbConfig?.outlookEmlDir ?? '',
        cdpUrl: dbConfig?.outlookCdpUrl ?? '',
        profileDir: dbConfig?.outlookProfileDir ?? 'data/owa-profile',
      }),
    },
  };
}

export function applyEnvUpdates(
  updates: Record<string, string | null>,
  envFilePath: string = path.resolve('.env'),
): { appliedKeys: string[] } {
  const entries = Object.entries(updates);
  for (const [key, val] of entries) {
    if (!ALLOWED_KEY_MAP.has(key)) {
      throw new Error(`Disallowed environment key: ${key}`);
    }
    if (val !== null && (/[\r\n\0]/.test(val))) {
      throw new Error(`Invalid characters in value for ${key}`);
    }
  }

  const resolved = path.resolve(envFilePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });

  const existingLines = fs.existsSync(resolved)
    ? fs.readFileSync(resolved, 'utf8').split(/\r?\n/)
    : ['# TodayBrief local environment (gitignored)'];

  const pending = new Map<string, string | null>();
  for (const [key, val] of entries) {
    const normalized = val === null || val.trim() === '' ? null : val.trim();
    pending.set(key, normalized);
  }

  const nextLines: string[] = [];
  for (const line of existingLines) {
    const trimmed = line.trim();
    const eq = trimmed.indexOf('=');
    if (trimmed && !trimmed.startsWith('#') && eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      if (pending.has(k)) {
        const nextVal = pending.get(k) ?? null;
        pending.delete(k);
        if (nextVal !== null) {
          nextLines.push(`${k}=${formatEnvValue(nextVal)}`);
        }
        continue;
      }
    }
    nextLines.push(line);
  }

  for (const [k, v] of pending.entries()) {
    if (v !== null) {
      nextLines.push(`${k}=${formatEnvValue(v)}`);
    }
  }

  const finalContent = `${nextLines.join('\n').replace(/\n+$/, '')}\n`;
  fs.writeFileSync(resolved, finalContent, 'utf8');

  const appliedKeys: string[] = [];
  for (const [k, raw] of entries) {
    const normalized = raw === null || raw.trim() === '' ? null : raw.trim();
    if (normalized === null) {
      delete process.env[k];
    } else {
      process.env[k] = normalized;
    }
    appliedKeys.push(k);
  }

  return { appliedKeys };
}

export function syncEnvIntoConnectorConfig(
  current: ConnectorConfig,
  updates: Record<string, string | null>,
): ConnectorConfig {
  const next: ConnectorConfig = { ...current };
  const valOf = (k: string): string | undefined => {
    const v = updates[k];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  };

  if (updates.TODAYBRIEF_MODE === 'mock' || updates.TODAYBRIEF_MODE === 'live') {
    next.mode = updates.TODAYBRIEF_MODE;
  }
  if (updates.JIRA_PROVIDER === 'datacenter' || updates.JIRA_PROVIDER === 'cloud') {
    next.jiraProvider = updates.JIRA_PROVIDER;
  }
  const jiraUrl = valOf('JIRA_BASE_URL');
  if (jiraUrl) next.jiraBaseUrl = jiraUrl;
  const jiraJql = valOf('JIRA_JQL');
  if (jiraJql) next.jiraJql = jiraJql;

  if (updates.BITBUCKET_PROVIDER === 'datacenter' || updates.BITBUCKET_PROVIDER === 'cloud') {
    next.bitbucketProvider = updates.BITBUCKET_PROVIDER;
  }
  const bbUrl = valOf('BITBUCKET_BASE_URL');
  if (bbUrl) next.bitbucketBaseUrl = bbUrl;
  const bbProj = valOf('BITBUCKET_PROJECT');
  if (bbProj) next.bitbucketWorkspace = bbProj;
  if (Object.hasOwn(updates, 'BITBUCKET_REPOS')) {
    const raw = updates.BITBUCKET_REPOS ?? '';
    next.bitbucketRepos = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  if (
    updates.OUTLOOK_MODE === 'owa_session' ||
    updates.OUTLOOK_MODE === 'ews' ||
    updates.OUTLOOK_MODE === 'eml' ||
    updates.OUTLOOK_MODE === 'imap' ||
    updates.OUTLOOK_MODE === 'graph'
  ) {
    next.outlookMode = updates.OUTLOOK_MODE;
  }
  const webmailUrl = valOf('OUTLOOK_WEBMAIL_URL');
  if (webmailUrl) next.outlookWebmailUrl = webmailUrl;
  const ewsUrl = valOf('OUTLOOK_EWS_URL');
  if (ewsUrl) next.outlookEwsUrl = ewsUrl;
  if (Object.hasOwn(updates, 'OUTLOOK_CDP_URL')) {
    next.outlookCdpUrl = (updates.OUTLOOK_CDP_URL ?? '').trim();
  }
  const profileDir = valOf('OUTLOOK_PROFILE_DIR');
  if (profileDir) next.outlookProfileDir = profileDir;
  const folderId = valOf('OUTLOOK_FOLDER_ID');
  if (folderId) next.outlookFolderId = folderId;
  if (Object.hasOwn(updates, 'OUTLOOK_EML_DIR')) {
    next.outlookEmlDir = (updates.OUTLOOK_EML_DIR ?? '').trim();
  }

  return next;
}
