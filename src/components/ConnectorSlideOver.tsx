import { ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ConnectorConfig, ConnectorDiagnostic } from '../../shared/types.js';

interface ConnectorSlideOverProps {
  isOpen: boolean;
  config: ConnectorConfig | null;
  diagnostics: ConnectorDiagnostic[];
  isSyncing: boolean;
  onClose: () => void;
  onSaveAndSync: (config: ConnectorConfig) => Promise<void>;
}

export function ConnectorSlideOver({
  isOpen,
  config,
  diagnostics,
  isSyncing,
  onClose,
  onSaveAndSync,
}: ConnectorSlideOverProps) {
  const [draft, setDraft] = useState<ConnectorConfig | null>(config);
  const [reposInput, setReposInput] = useState('');

  useEffect(() => {
    if (config) {
      setDraft(config);
      setReposInput(config.bitbucketRepos.join(', '));
    }
  }, [config, isOpen]);

  if (!isOpen || !draft) return null;

  function handleSubmit(e: React.FormEvent): void {
    e.preventDefault();
    if (!draft) return;
    const repos = reposInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    void onSaveAndSync({ ...draft, bitbucketRepos: repos });
  }

  return (
    <div
      onClick={onClose}
      className="tb-backdrop-in fixed inset-0 z-40 flex justify-end bg-[var(--tb-backdrop)]"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Connector Configuration"
        onClick={(e) => e.stopPropagation()}
        className="tb-sheet-in flex h-full w-full max-w-lg flex-col bg-[var(--tb-surface)] shadow-[var(--tb-shadow-overlay)]"
      >
        <div className="flex items-center justify-between bg-[var(--tb-canvas)] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--tb-ink)]">
              Connectors & Read-Only Diagnostics
            </h2>
            <p className="text-[11px] text-[var(--tb-ink-secondary)]">
              Secrets stay in local <code className="font-mono">.env</code>. Never stored in SQLite or browser state.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close connector configuration"
            className="rounded-[9px] bg-[var(--tb-surface)] p-1.5 text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          <div className="space-y-2">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Live Status (Strictly Read-Only)
            </h3>
            <div className="rounded-[12px] bg-[var(--tb-canvas)] p-2 space-y-1.5">
              {diagnostics.map((diag) => (
                <div key={diag.source} className="flex items-start justify-between gap-3 rounded-[9px] bg-[var(--tb-surface)] px-3.5 py-2.5">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold uppercase text-[var(--tb-ink)]">
                        {diag.source}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--tb-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tb-ink-secondary)]">
                        <ShieldCheck className="h-3 w-3 text-[var(--tb-ok)]" />
                        READ-ONLY
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--tb-ink-secondary)]">{diag.detail}</p>
                  </div>
                  <div className="text-right font-mono text-[10px] space-y-0.5">
                    <span
                      className={`inline-block rounded-[4px] px-1.5 py-0.5 uppercase ${
                        diag.status === 'ok'
                          ? 'bg-[var(--tb-ok-tint)] text-[var(--tb-ok)]'
                          : diag.status === 'degraded'
                            ? 'bg-[var(--tb-accent-tint)] text-[var(--tb-accent-text)]'
                            : 'bg-[var(--tb-inset)] text-[var(--tb-ink-muted)]'
                      }`}
                    >
                      {diag.status}
                    </span>
                    <div className="text-[var(--tb-ink-muted)]">
                      creds: {diag.has_credentials ? 'env set' : 'none'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Sprint Context
            </h3>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--tb-ink)]">Active Sprint Label</span>
              <input
                type="text"
                value={draft.sprintName}
                onChange={(e) => setDraft({ ...draft, sprintName: e.target.value })}
                className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
              />
            </label>
          </div>

          <div className="space-y-2.5">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Jira Filter (Read-Only)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">Provider</span>
                <select
                  value={draft.jiraProvider}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      jiraProvider: e.target.value as 'datacenter' | 'cloud',
                    })
                  }
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                >
                  <option value="datacenter">Data Center / Server (REST v2)</option>
                  <option value="cloud">Atlassian Cloud (REST v3)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">Base URL</span>
                <input
                  type="url"
                  value={draft.jiraBaseUrl}
                  onChange={(e) => setDraft({ ...draft, jiraBaseUrl: e.target.value })}
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--tb-ink)]">JQL Query</span>
              <textarea
                rows={2}
                value={draft.jiraJql}
                onChange={(e) => setDraft({ ...draft, jiraJql: e.target.value })}
                className="w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 py-2 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
              />
            </label>
          </div>

          <div className="space-y-2.5">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Bitbucket Filter (Read-Only)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">Provider</span>
                <select
                  value={draft.bitbucketProvider}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      bitbucketProvider: e.target.value as 'cloud' | 'datacenter',
                    })
                  }
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                >
                  <option value="datacenter">Bitbucket Data Center (REST v1.0)</option>
                  <option value="cloud">Bitbucket Cloud (REST v2.0)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">Project Key / Workspace</span>
                <input
                  type="text"
                  value={draft.bitbucketWorkspace}
                  onChange={(e) =>
                    setDraft({ ...draft, bitbucketWorkspace: e.target.value })
                  }
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--tb-ink)]">Bitbucket Base URL</span>
              <input
                type="url"
                value={draft.bitbucketBaseUrl}
                onChange={(e) => setDraft({ ...draft, bitbucketBaseUrl: e.target.value })}
                className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--tb-ink)]">
                Repositories (optional filter, leave blank for all Dashboard PRs)
              </span>
              <input
                type="text"
                value={reposInput}
                onChange={(e) => setReposInput(e.target.value)}
                placeholder="e.g. wfm-bsd-client-next, wfm-api-gateway"
                className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
              />
            </label>
          </div>

          <div className="space-y-2.5">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-ink-muted)]">
              Outlook / Exchange OWA (Read-Only)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">Transport</span>
                <select
                  value={draft.outlookMode}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      outlookMode: e.target.value as
                        | 'owa_session'
                        | 'ews'
                        | 'eml'
                        | 'imap'
                        | 'graph',
                    })
                  }
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                >
                  <option value="owa_session">Browser OWA Session (Current Login)</option>
                  <option value="ews">Exchange On-Prem EWS (OWA)</option>
                  <option value="eml">Local .eml Folder</option>
                  <option value="imap">IMAP (Read-Only)</option>
                  <option value="graph">Microsoft Graph (Mail.Read)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">Folder ID</span>
                <input
                  type="text"
                  value={draft.outlookFolderId}
                  onChange={(e) =>
                    setDraft({ ...draft, outlookFolderId: e.target.value })
                  }
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--tb-ink)]">OWA Webmail URL</span>
              <input
                type="url"
                value={draft.outlookWebmailUrl}
                onChange={(e) => setDraft({ ...draft, outlookWebmailUrl: e.target.value })}
                className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
              />
            </label>
            {draft.outlookMode === 'owa_session' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--tb-ink)]">CDP URL (optional)</span>
                  <input
                    type="text"
                    value={draft.outlookCdpUrl}
                    onChange={(e) => setDraft({ ...draft, outlookCdpUrl: e.target.value })}
                    placeholder="http://localhost:9222"
                    className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--tb-ink)]">Profile Directory</span>
                  <input
                    type="text"
                    value={draft.outlookProfileDir}
                    onChange={(e) =>
                      setDraft({ ...draft, outlookProfileDir: e.target.value })
                    }
                    className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                  />
                </label>
              </div>
            )}
            {draft.outlookMode === 'ews' && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">EWS Endpoint URL</span>
                <input
                  type="url"
                  value={draft.outlookEwsUrl}
                  onChange={(e) => setDraft({ ...draft, outlookEwsUrl: e.target.value })}
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                />
              </label>
            )}
            {draft.outlookMode === 'eml' && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--tb-ink)]">Local .eml Directory</span>
                <input
                  type="text"
                  value={draft.outlookEmlDir}
                  onChange={(e) => setDraft({ ...draft, outlookEmlDir: e.target.value })}
                  placeholder="C:\Users\you\MailSignals"
                  className="h-8 w-full rounded-[8px] bg-[var(--tb-canvas)] px-3 font-mono text-xs text-[var(--tb-ink)] focus:bg-[var(--tb-surface)] focus:shadow-[var(--tb-shadow-control)] focus:outline-none"
                />
              </label>
            )}
          </div>

          <div className="flex items-center justify-end pt-2">
            <button
              type="submit"
              disabled={isSyncing}
              className="inline-flex h-9 items-center rounded-full bg-[var(--tb-accent)] px-5 text-xs font-medium text-[var(--tb-on-primary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-accent-strong)] disabled:opacity-50"
            >
              {isSyncing ? 'Syncing...' : 'Save & Sync'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
