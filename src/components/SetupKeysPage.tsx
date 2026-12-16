import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Play,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  AiProbeResult,
  AiStatus,
  ConnectorProbeResult,
  EnvKeyGroup,
  EnvKeyStatus,
  EnvSetupState,
  Source,
} from '../../shared/types.js';
import { fetchOwaScannerSnippet, openOwaSignIn } from '../lib/api.js';

interface SetupKeysPageProps {
  setup: EnvSetupState | null;
  probeResults: Partial<Record<Source, ConnectorProbeResult>>;
  probingSource: Source | null;
  aiStatus: AiStatus | null;
  aiProbe: AiProbeResult | null;
  isProbingAi: boolean;
  isSaving: boolean;
  isSyncing: boolean;
  onSaveKeys: (updates: Record<string, string | null>) => Promise<void>;
  onProbeSource: (source: Source) => Promise<void>;
  onProbeAi: () => Promise<void>;
  onSwitchLiveAndSync: () => Promise<void>;
}

const GROUP_META: Array<{
  id: EnvKeyGroup;
  title: string;
  subtitle: string;
  source?: Source;
  tokenTip?: string;
}> = [
  {
    id: 'jira',
    title: 'Jira Data Center',
    subtitle: 'https://jira.schwarz · Read-only REST API v2 (/rest/api/2/search)',
    source: 'jira',
    tokenTip: 'Generate PAT: jira.schwarz → Profile → Personal Access Tokens.',
  },
  {
    id: 'bitbucket',
    title: 'Bitbucket Data Center',
    subtitle: 'https://bitbucket.mgm-tp.com · Read-only REST API v1.0 (Dashboard PRs + CI)',
    source: 'bitbucket',
    tokenTip:
      'Generate token: bitbucket.mgm-tp.com → Manage account → HTTP access tokens (Project/Repository Read).',
  },
  {
    id: 'outlook',
    title: 'Outlook / Exchange OWA',
    subtitle: 'https://webmail.mgm-tp.com/owa/#path=/mail · Read-only EWS or local .eml folder',
    source: 'outlook',
    tokenTip:
      'If Exchange EWS rejects Basic/Bearer (NTLM/SSO), switch OUTLOOK_MODE to eml and point OUTLOOK_EML_DIR to a local folder.',
  },
  {
    id: 'runtime',
    title: 'Runtime & Corporate TLS',
    subtitle: 'Ports 4810 / 4811 and optional internal corporate CA certificate bundle',
  },
  {
    id: 'llm',
    title: 'AI Gateway · OmniRoute',
    subtitle: 'http://localhost:20128/v1 · Runs ONLY after deterministic priority scoring',
  },
];

export function SetupKeysPage({
  setup,
  probeResults,
  probingSource,
  aiStatus,
  aiProbe,
  isProbingAi,
  isSaving,
  isSyncing,
  onSaveKeys,
  onProbeSource,
  onProbeAi,
  onSwitchLiveAndSync,
}: SetupKeysPageProps) {
  const [drafts, setDrafts] = useState<Record<string, string | null>>({});
  const [showTemplate, setShowTemplate] = useState(false);
  const [copied, setCopied] = useState(false);
  const [owaStatusMsg, setOwaStatusMsg] = useState<string | null>(null);
  const [scannerScript, setScannerScript] = useState<string | null>(null);
  const [copiedScanner, setCopiedScanner] = useState(false);

  const dirtyCount = Object.keys(drafts).length;

  const groupedKeys = useMemo(() => {
    const map = new Map<EnvKeyGroup, EnvKeyStatus[]>();
    for (const k of setup?.keys ?? []) {
      if (k.key === 'TODAYBRIEF_MODE') continue;
      const list = map.get(k.group) ?? [];
      list.push(k);
      map.set(k.group, list);
    }
    return map;
  }, [setup]);

  const safeTemplateText = useMemo(() => {
    if (!setup) return '';
    return setup.keys
      .filter((k) => k.key !== 'TODAYBRIEF_MODE')
      .map((k) => {
        if (k.secret) {
          return `${k.key}=${k.is_set ? '<ALREADY_SET_IN_LOCAL_ENV>' : '<PASTE_SECRET_HERE>'}`;
        }
        const val = drafts[k.key] ?? k.value ?? k.default_value;
        return `${k.key}=${val}`;
      })
      .join('\n');
  }, [setup, drafts]);

  if (!setup) {
    return (
      <div className="rounded-[16px] bg-[var(--tb-surface)] p-6 text-xs text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-sheet)]">
        Loading environment key configuration...
      </div>
    );
  }

  function handleChange(key: string, val: string): void {
    setDrafts((prev) => ({ ...prev, [key]: val }));
  }

  function handleClearSecret(key: string): void {
    setDrafts((prev) => ({ ...prev, [key]: null }));
  }

  async function handleSave(): Promise<void> {
    if (dirtyCount === 0) return;
    const payload: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(drafts)) {
      const def = setup?.keys.find((item) => item.key === k);
      if (def?.secret && v === '') {
        continue;
      }
      payload[k] = v;
    }
    if (Object.keys(payload).length === 0) return;
    await onSaveKeys(payload);
    setDrafts({});
  }

  async function handleCopyTemplate(): Promise<void> {
    try {
      await navigator.clipboard.writeText(safeTemplateText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-[16px] bg-[var(--tb-surface)] px-6 py-5 shadow-[var(--tb-shadow-sheet)]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound className="h-4 w-4 text-[var(--tb-accent)]" />
              <h1 className="text-[15px] font-bold tracking-[-0.015em] text-[var(--tb-ink)]">
                Environment Keys & Live Connector Setup
              </h1>
              <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--tb-ok-tint)] px-2 py-0.5 font-mono text-[10px] text-[var(--tb-ok)]">
                <ShieldCheck className="h-3 w-3" />
                WRITE-ONLY SECRETS · GITIGNORED .ENV
              </span>
            </div>
            <p className="font-mono text-[11px] text-[var(--tb-ink-secondary)]">
              Target: {setup.env_file_path} ({setup.env_file_exists ? 'exists' : 'created on first save'}) · Secret values are never returned to the browser.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { label: 'Jira', ready: setup.groups_ready.jira },
                { label: 'Bitbucket', ready: setup.groups_ready.bitbucket },
                { label: 'Outlook', ready: setup.groups_ready.outlook },
              ] as const
            ).map((g) => (
              <span
                key={g.label}
                className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 font-mono text-[11px] ${
                  g.ready
                    ? 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]'
                    : 'bg-[var(--tb-canvas)] text-[var(--tb-ink-muted)]'
                }`}
              >
                {g.ready ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <XCircle className="h-3 w-3" />
                )}
                <span>{g.label}</span>
              </span>
            ))}

            <button
              type="button"
              onClick={() => setShowTemplate((v) => !v)}
              className="h-8 rounded-[9px] bg-[var(--tb-canvas)] px-3 text-xs font-medium text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]"
            >
              {showTemplate ? 'Hide .env Template' : 'View .env Template'}
            </button>

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={dirtyCount === 0 || isSaving}
              className="h-8 rounded-full bg-[var(--tb-accent)] px-4 text-xs font-medium text-[var(--tb-on-primary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-accent-strong)] disabled:opacity-40"
            >
              {isSaving
                ? 'Saving...'
                : dirtyCount > 0
                  ? `Save ${dirtyCount} Change(s) to .env`
                  : 'Saved'}
            </button>

            <button
              type="button"
              onClick={() => void onSwitchLiveAndSync()}
              disabled={isSyncing}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--tb-accent)] px-3.5 text-xs font-medium text-[var(--tb-on-primary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-accent-strong)] disabled:opacity-50"
            >
              <Play className="h-3 w-3" />
              <span>Sync Now</span>
            </button>
          </div>
        </div>

        {showTemplate && (
          <div className="mt-4 rounded-[12px] bg-[var(--tb-canvas)] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[11px] font-medium text-[var(--tb-ink-secondary)]">
                Safe .env template (secrets redacted)
              </span>
              <button
                type="button"
                onClick={() => void handleCopyTemplate()}
                className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--tb-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
              >
                {copied ? <Check className="h-3 w-3 text-[var(--tb-ok)]" /> : <Copy className="h-3 w-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-[var(--tb-ink)]">
              {safeTemplateText}
            </pre>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4">
        {GROUP_META.map((group) => {
          const keys = groupedKeys.get(group.id) ?? [];
          if (keys.length === 0) return null;
          const probe = group.source ? probeResults[group.source] : undefined;
          const isProbing = group.source !== undefined && probingSource === group.source;

          return (
            <section
              key={group.id}
              className="rounded-[16px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sheet)] overflow-hidden"
            >
              <div className="flex flex-col gap-2 bg-[var(--tb-canvas)]/70 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--tb-ink)]">
                    {group.title}
                  </h2>
                  <p className="font-mono text-[11px] text-[var(--tb-ink-secondary)]">{group.subtitle}</p>
                </div>

                {group.source && (
                  <button
                    type="button"
                    onClick={() => void onProbeSource(group.source!)}
                    disabled={isProbing}
                    className="inline-flex h-7 items-center gap-1.5 self-start rounded-[8px] bg-[var(--tb-surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60 disabled:opacity-50"
                  >
                    <Activity className={`h-3 w-3 ${isProbing ? 'animate-pulse text-[var(--tb-accent)]' : ''}`} />
                    <span>{isProbing ? 'Testing...' : 'Test Connection'}</span>
                  </button>
                )}

                {group.id === 'llm' && (
                  <div className="flex flex-wrap items-center gap-2">
                    {aiStatus && (
                      <span className="font-mono text-[11px] tabular-nums text-[var(--tb-ink-secondary)]">
                        Today: {aiStatus.usage.calls_today} call(s) · {aiStatus.usage.tokens_today} tok
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void onProbeAi()}
                      disabled={isProbingAi}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-[var(--tb-surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60 disabled:opacity-50"
                    >
                      <Activity className={`h-3 w-3 ${isProbingAi ? 'animate-pulse text-[var(--tb-accent)]' : ''}`} />
                      <span>{isProbingAi ? 'Probing...' : 'Test OmniRoute'}</span>
                    </button>
                  </div>
                )}
              </div>

              {group.id === 'llm' && aiProbe && (
                <div
                  className={`px-5 py-3 text-xs ${
                    aiProbe.ok ? 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]' : 'bg-[var(--tb-accent-tint)] text-[var(--tb-accent-strong)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="font-semibold">
                      {aiProbe.ok ? 'OMNIROUTE OK' : 'OMNIROUTE UNREACHABLE'}
                      {aiProbe.http_status !== null ? ` (HTTP ${aiProbe.http_status})` : ''}
                    </span>
                    <span className="tabular-nums">{aiProbe.latency_ms}ms</span>
                  </div>
                  <p className="mt-0.5 text-[11px]">{aiProbe.message}</p>
                  {aiProbe.hint && (
                    <p className="mt-1 font-mono text-[11px] text-[var(--tb-ink)]">
                      Hint: {aiProbe.hint}
                    </p>
                  )}
                  {aiProbe.models.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[var(--tb-ink-secondary)]">
                        Click to select model:
                      </span>
                      {aiProbe.models.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => handleChange('OMNIROUTE_MODEL', m)}
                          className="rounded-[5px] bg-[var(--tb-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]"
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {group.tokenTip && (
                <div className="px-5 py-2.5 text-[11px] text-[var(--tb-ink-secondary)]">
                  {group.tokenTip}
                </div>
              )}

              {group.id === 'outlook' && (
                <div className="mx-5 my-2 rounded-[12px] bg-[var(--tb-canvas)]/70 px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="font-mono text-[11px] font-semibold text-[var(--tb-ink)]">
                        Active OWA Browser Session (No Password Needed)
                      </span>
                      <p className="text-[11px] text-[var(--tb-ink-secondary)]">
                        Sign in once in a persistent Edge/Chrome profile, or run the 1-Click Tab Scanner in your open OWA tab.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setOwaStatusMsg('Opening OWA sign-in window...');
                          try {
                            const res = await openOwaSignIn();
                            setOwaStatusMsg(
                              `Opened ${res.browser} (${res.url}). Sign in once, then click Test Connection or Sync.`,
                            );
                          } catch (err) {
                            setOwaStatusMsg(
                              err instanceof Error ? err.message : 'Failed to launch browser',
                            );
                          }
                        }}
                        className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-[var(--tb-invert-bg)] px-2.5 text-[11px] font-medium text-[var(--tb-invert-ink)] hover:bg-[var(--tb-invert-hover)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Open OWA Sign-In Window</span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await fetchOwaScannerSnippet();
                            setScannerScript(res.console_script);
                            await navigator.clipboard.writeText(res.console_script);
                            setCopiedScanner(true);
                            setOwaStatusMsg(
                              'Copied read-only OWA tab scanner to clipboard. Paste in DevTools Console on your open webmail.mgm-tp.com tab.',
                            );
                            setTimeout(() => setCopiedScanner(false), 2500);
                          } catch (err) {
                            setOwaStatusMsg(
                              err instanceof Error ? err.message : 'Failed to load snippet',
                            );
                          }
                        }}
                        className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-[var(--tb-surface)] px-2.5 font-mono text-[11px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]/60"
                      >
                        <Terminal className="h-3 w-3" />
                        <span>{copiedScanner ? 'Copied Tab Scanner' : 'Copy 1-Click Tab Scanner'}</span>
                      </button>
                    </div>
                  </div>
                  {owaStatusMsg && (
                    <p className="font-mono text-[11px] text-[var(--tb-ink)]">{owaStatusMsg}</p>
                  )}
                  {scannerScript && (
                    <pre className="overflow-x-auto rounded-[8px] bg-[var(--tb-surface)] p-2.5 font-mono text-[10px] text-[var(--tb-ink-secondary)]">
                      {scannerScript}
                    </pre>
                  )}
                </div>
              )}

              {probe && (
                <div
                  className={`px-5 py-3 text-xs ${
                    probe.ok ? 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]' : 'bg-[var(--tb-accent-tint)] text-[var(--tb-accent-strong)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="font-semibold">
                      {probe.ok ? 'CONNECTION OK' : 'CONNECTION FAILED'}
                      {probe.http_status !== null ? ` (HTTP ${probe.http_status})` : ''}
                    </span>
                    <span className="tabular-nums">{probe.latency_ms}ms</span>
                  </div>
                  <p className="mt-0.5 text-[11px]">{probe.message}</p>
                  {probe.hint && (
                    <p className="mt-1 font-mono text-[11px] text-[var(--tb-ink)]">
                      Hint: {probe.hint}
                    </p>
                  )}
                </div>
              )}

              <div className="py-1">
                {keys.map((item) => {
                  const hasDraft = Object.hasOwn(drafts, item.key);
                  const draftVal = drafts[item.key];
                  const isCleared = hasDraft && draftVal === null;
                  const displayVal = item.secret
                    ? typeof draftVal === 'string'
                      ? draftVal
                      : ''
                    : typeof draftVal === 'string'
                      ? draftVal
                      : (item.value ?? item.default_value);

                  return (
                    <div
                      key={item.key}
                      className="grid grid-cols-1 gap-2 px-5 py-3 hover:bg-[var(--tb-canvas)]/45 transition-colors lg:grid-cols-12 lg:items-center lg:gap-4"
                    >
                      <div className="lg:col-span-5 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="font-mono text-xs font-semibold text-[var(--tb-ink)]">
                            {item.key}
                          </code>
                          <span
                            className={`rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                              isCleared
                                ? 'bg-[var(--tb-accent-tint)] text-[var(--tb-accent-strong)]'
                                : item.is_set || (typeof draftVal === 'string' && draftVal.length > 0)
                                  ? 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]'
                                  : 'bg-[var(--tb-inset)] text-[var(--tb-ink-muted)]'
                            }`}
                          >
                            {isCleared
                              ? 'WILL CLEAR'
                              : item.is_set
                                ? 'SET'
                                : 'UNSET'}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--tb-ink-muted)]">
                            {item.required_for}
                          </span>
                          {item.requires_restart && (
                            <span className="rounded-[4px] bg-[var(--tb-warn-tint)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--tb-warn)]">
                              RESTART
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--tb-ink-secondary)]">{item.help}</p>
                      </div>

                      <div className="lg:col-span-7 flex items-center gap-2">
                        {item.options && item.options.length > 0 ? (
                          <select
                            aria-label={item.key}
                            value={displayVal}
                            onChange={(e) => handleChange(item.key, e.target.value)}
                            className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                          >
                            {item.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            aria-label={item.key}
                            type={item.secret ? 'password' : 'text'}
                            value={displayVal}
                            onChange={(e) => handleChange(item.key, e.target.value)}
                            placeholder={
                              item.secret && item.is_set && !isCleared
                                ? '•••••••• (stored in .env, enter new value to rotate)'
                                : item.placeholder
                            }
                            autoComplete="off"
                            className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] placeholder:text-[var(--tb-ink-muted)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                          />
                        )}

                        {item.secret && item.is_set && !isCleared && (
                          <button
                            type="button"
                            onClick={() => handleClearSecret(item.key)}
                            title={`Clear ${item.key} from .env`}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] bg-[var(--tb-canvas)] px-2.5 font-mono text-[10px] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-accent-tint)] hover:text-[var(--tb-accent-text)]"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Clear</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
