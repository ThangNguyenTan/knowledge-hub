import {
  AlertCircle,
  ArrowUp,
  Check,
  Copy,
  Cpu,
  Maximize2,
  Minimize2,
  RotateCw,
  SquarePen,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AiStatus } from '../../shared/types.js';
import type { AskChatEntry } from '../store/useBriefStore.js';
import { ChatMarkdown } from './ChatMarkdown.js';

interface AskAiDrawerProps {
  isOpen: boolean;
  aiStatus: AiStatus | null;
  isAsking: boolean;
  history: AskChatEntry[];
  knownClusterKeys?: Set<string>;
  onClose: () => void;
  onAsk: (question: string) => Promise<void>;
  onRetry?: (entryId: string) => Promise<void>;
  onClearHistory?: () => void;
  onSelectCluster?: (clusterKey: string) => void;
}

const STARTER_CARDS: Array<{
  title: string;
  subtitle: string;
  prompt: string;
}> = [
  {
    title: 'Morning standup',
    subtitle: 'Draft a crisp status update from today’s top priorities',
    prompt: 'Draft a concise morning standup update from my top priorities',
  },
  {
    title: 'Blockers & reviews',
    subtitle: 'Find what is blocked or waiting on my review first',
    prompt: 'What is blocking release or needs my review first today?',
  },
  {
    title: 'Bugs & sub-tasks',
    subtitle: 'Break down my active bugs and implementation tasks',
    prompt: 'Group my current Jira bugs, stories, and implementation sub-tasks by priority',
  },
  {
    title: 'PR & CI health',
    subtitle: 'Summarize open Bitbucket PRs and failing checks',
    prompt: 'Summarize my open PRs and CI failures',
  },
];

export function AskAiDrawer({
  isOpen,
  aiStatus,
  isAsking,
  history,
  knownClusterKeys,
  onClose,
  onAsk,
  onRetry,
  onClearHistory,
  onSelectCluster,
}: AskAiDrawerProps) {
  const [question, setQuestion] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => textareaRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [isOpen, history.length, isAsking]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [question]);

  if (!isOpen) return null;

  async function submitQuestion(): Promise<void> {
    const trimmed = question.trim();
    if (trimmed.length < 2 || isAsking) return;
    setQuestion('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    await onAsk(trimmed);
  }

  function handleFormSubmit(e: React.FormEvent): void {
    e.preventDefault();
    void submitQuestion();
  }

  function handleTextareaKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitQuestion();
    }
  }

  async function handleCopy(text: string, id: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard errors
    }
  }

  function jumpToTicketKey(ticketKey: string): void {
    const clusterKey = `jira:${ticketKey}`;
    if (!onSelectCluster || !knownClusterKeys?.has(clusterKey)) return;
    onSelectCluster(clusterKey);
    onClose();
  }

  return (
    <div
      onClick={onClose}
      className="tb-backdrop-in fixed inset-0 z-40 flex justify-end bg-[var(--tb-backdrop)]"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="TodayBrief AI Chat"
        onClick={(e) => e.stopPropagation()}
        className={`tb-sheet-in flex h-full w-full flex-col bg-[var(--tb-canvas)] shadow-[var(--tb-shadow-overlay)] transition-[max-width] duration-200 ${
          isExpanded ? 'max-w-[820px]' : 'max-w-[600px]'
        }`}
      >
        <header className="flex items-center justify-between bg-[var(--tb-canvas)] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-[var(--tb-accent-tint)] text-[var(--tb-accent)]">
              <Cpu className="h-3.5 w-3.5" />
            </span>
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[13.5px] font-semibold text-[var(--tb-ink)] truncate">
                TodayBrief AI
              </h2>
              <span className="hidden sm:inline-flex items-center rounded-[6px] bg-[var(--tb-inset)] px-2 py-0.5 font-mono text-[10px] text-[var(--tb-ink-secondary)]">
                {aiStatus?.provider ?? 'omniroute'} · {aiStatus?.model || 'auto'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {history.length > 0 && onClearHistory && (
              <button
                type="button"
                onClick={onClearHistory}
                disabled={isAsking}
                title="Start a new chat"
                className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-[var(--tb-surface)] px-2.5 text-[11px] font-medium text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)] disabled:opacity-50 transition-colors"
              >
                <SquarePen className="h-3 w-3" />
                <span>New chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsExpanded((v) => !v)}
              aria-label={isExpanded ? 'Collapse chat width' : 'Expand chat width'}
              title={isExpanded ? 'Collapse width' : 'Expand width'}
              className="hidden sm:inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-[var(--tb-surface)] text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)] transition-colors"
            >
              {isExpanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI chat"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-[var(--tb-surface)] text-[var(--tb-ink-secondary)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)] transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Scrollable Editorial Thread */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto w-full max-w-[680px] space-y-6">
            {history.length === 0 ? (
              <div className="flex flex-col items-center justify-center pt-8 pb-4 text-center space-y-6">
                <div className="space-y-2">
                  <div className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-[14px] bg-[var(--tb-surface)] text-[var(--tb-accent)] shadow-[var(--tb-shadow-control)]">
                    <Cpu className="h-5 w-5" />
                  </div>
                  <h3 className="text-lg font-bold tracking-[-0.02em] text-[var(--tb-ink)]">
                    What can I help you triage today?
                  </h3>
                  <p className="mx-auto max-w-md text-xs leading-relaxed text-[var(--tb-ink-secondary)]">
                    Ask follow-up questions about your Jira tickets, Bitbucket PRs, and blockers. Every reply stays grounded in your local work graph.
                  </p>
                </div>

                <div className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2 text-left">
                  {STARTER_CARDS.map((card) => (
                    <button
                      key={card.title}
                      type="button"
                      disabled={isAsking}
                      onClick={() => void onAsk(card.prompt)}
                      className="group rounded-[14px] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-control)] hover:shadow-[var(--tb-shadow-sheet)] disabled:opacity-50 transition-all"
                    >
                      <div className="text-xs font-semibold text-[var(--tb-ink)] group-hover:text-[var(--tb-accent-text)]">
                        {card.title}
                      </div>
                      <div className="mt-1 text-[11.5px] leading-snug text-[var(--tb-ink-secondary)]">
                        {card.subtitle}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              history.map((entry) => (
                <div key={entry.id} className="tb-msg-enter space-y-4">
                  {/* User Message Bubble (Right-Aligned) */}
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-[16px] rounded-br-[4px] bg-[var(--tb-inset)] px-4 py-2.5 text-[13.5px] leading-relaxed text-[var(--tb-ink)] whitespace-pre-wrap">
                      {entry.question}
                    </div>
                  </div>

                  {/* Assistant Turn (Unboxed Editorial Prose) */}
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-[var(--tb-surface)] text-[var(--tb-accent)] shadow-[var(--tb-shadow-control)]">
                      <Cpu className="h-3.5 w-3.5" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-2.5">
                      {entry.status === 'pending' && (
                        <div className="flex items-center gap-2 py-1 text-xs text-[var(--tb-ink-secondary)]">
                          <span className="inline-flex items-center gap-1" aria-hidden="true">
                            <span className="tb-thinking-dot h-1.5 w-1.5 rounded-full bg-[var(--tb-accent)]" />
                            <span
                              className="tb-thinking-dot h-1.5 w-1.5 rounded-full bg-[var(--tb-accent)]"
                              style={{ animationDelay: '180ms' }}
                            />
                            <span
                              className="tb-thinking-dot h-1.5 w-1.5 rounded-full bg-[var(--tb-accent)]"
                              style={{ animationDelay: '360ms' }}
                            />
                          </span>
                          <span className="tb-shimmer-text font-medium">Analyzing work graph…</span>
                        </div>
                      )}

                      {entry.status === 'error' && (
                        <div className="rounded-[12px] bg-[var(--tb-accent-tint)] px-3.5 py-2.5 space-y-2">
                          <div className="flex items-start gap-2 text-xs text-[var(--tb-accent-strong)]">
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{entry.error || 'Could not reach AI gateway.'}</span>
                          </div>
                          {onRetry && (
                            <button
                              type="button"
                              disabled={isAsking}
                              onClick={() => void onRetry(entry.id)}
                              className="inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[var(--tb-surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)] disabled:opacity-50"
                            >
                              <RotateCw className="h-3 w-3" />
                              <span>Retry</span>
                            </button>
                          )}
                        </div>
                      )}

                      {entry.status === 'done' && entry.response && (
                        <>
                          <ChatMarkdown
                            content={entry.response.answer}
                            knownClusterKeys={knownClusterKeys}
                            onSelectTicketKey={jumpToTicketKey}
                          />

                          {entry.response.cited_ids.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]">
                                Cited
                              </span>
                              {entry.response.cited_ids.map((id) => {
                                const canJump =
                                  Boolean(onSelectCluster) &&
                                  Boolean(knownClusterKeys?.has(`jira:${id}`));
                                return canJump ? (
                                  <button
                                    key={id}
                                    type="button"
                                    onClick={() => jumpToTicketKey(id)}
                                    className="rounded-[6px] bg-[var(--tb-surface)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--tb-accent-text)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-accent-tint)] transition-colors"
                                  >
                                    {id}
                                  </button>
                                ) : (
                                  <span
                                    key={id}
                                    className="rounded-[6px] bg-[var(--tb-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--tb-ink-secondary)]"
                                  >
                                    {id}
                                  </span>
                                );
                              })}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[var(--tb-ink-muted)]">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleCopy(entry.response!.answer, entry.id)}
                                className="inline-flex h-6 items-center gap-1 rounded-[5px] px-2 font-mono text-[10.5px] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)] transition-colors"
                              >
                                {copiedId === entry.id ? (
                                  <Check className="h-3 w-3 text-[var(--tb-ok)]" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                <span>{copiedId === entry.id ? 'Copied' : 'Copy'}</span>
                              </button>

                              {onRetry && (
                                <button
                                  type="button"
                                  disabled={isAsking}
                                  onClick={() => void onRetry(entry.id)}
                                  className="inline-flex h-6 items-center gap-1 rounded-[5px] px-2 font-mono text-[10.5px] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)] disabled:opacity-50 transition-colors"
                                >
                                  <RotateCw className="h-3 w-3" />
                                  <span>Retry</span>
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-[var(--tb-ink-muted)]">
                              <span>{entry.response.model}</span>
                              <span>·</span>
                              <span>{entry.response.latency_ms}ms</span>
                              <span>·</span>
                              <span>{entry.response.total_tokens} tok</span>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
            <div ref={scrollEndRef} />
          </div>
        </div>

        {/* Floating Composer */}
        <div className="bg-[var(--tb-canvas)] px-4 pt-2 pb-3 sm:px-6">
          <div className="mx-auto w-full max-w-[680px] space-y-2">
            <form
              onSubmit={handleFormSubmit}
              className="rounded-[14px] bg-[var(--tb-surface)] px-4 pt-3 pb-2.5 shadow-[var(--tb-shadow-sheet)] transition-shadow"
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                placeholder="Ask a follow-up or anything about today’s work…"
                aria-label="Message TodayBrief AI"
                className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[var(--tb-ink)] placeholder:text-[var(--tb-ink-faint)] focus:outline-none max-h-[160px]"
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-[var(--tb-ink-muted)]">
                  Enter to send · Shift+Enter for new line
                </span>
                <button
                  type="submit"
                  disabled={isAsking || question.trim().length < 2}
                  aria-label="Send message"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--tb-accent)] text-[var(--tb-on-primary)] hover:bg-[var(--tb-accent-strong)] disabled:bg-[var(--tb-inset)] disabled:text-[var(--tb-ink-muted)] transition-colors"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              </div>
            </form>
            <p className="text-center font-mono text-[10px] text-[var(--tb-ink-muted)]">
              TodayBrief AI can make mistakes. Verify actions against linked Jira & Bitbucket sources.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
