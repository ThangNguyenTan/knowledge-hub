import { ArrowUpRight, Check, Copy, ImageOff, RefreshCw, X } from 'lucide-react';
import { Fragment, useEffect, useState, type ReactNode } from 'react';

interface ChatMarkdownProps {
  content: string;
  knownClusterKeys?: Set<string>;
  onSelectTicketKey?: (key: string) => void;
}

const IMAGE_LINE_RE = /^!\[([^\]]*)\]\(((?:https?:\/\/|\/api\/jira\/attachment\/)[^)\s]+)\)$/;

const INLINE_TOKEN_RE =
  /(!\[[^\]]*\]\((?:https?:\/\/|\/api\/jira\/attachment\/)[^)\s]+\)|\[[^\]]+\]\((?:https?:\/\/|\/api\/jira\/attachment\/)[^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\b[A-Z]{2,10}-\d+\b)/g;

function MarkdownImage({ alt, src }: { alt: string; src: string }) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [retryKey, setRetryKey] = useState(0);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setStatus('loading');
  }, [src, retryKey]);

  useEffect(() => {
    if (!zoomed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomed]);

  if (status === 'error') {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 rounded-[7px] bg-[var(--tb-canvas)] px-2.5 py-1 font-mono text-[11px] text-[var(--tb-ink-secondary)]">
        <ImageOff className="h-3.5 w-3.5 text-[var(--tb-ink-muted)]" />
        <span className="max-w-[220px] truncate">{alt || 'Image attachment'}</span>
        <button
          type="button"
          onClick={() => setRetryKey((k) => k + 1)}
          className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--tb-surface)] px-1.5 py-0.5 text-[10px] text-[var(--tb-ink)] shadow-[var(--tb-shadow-control)] hover:bg-[var(--tb-inset)]"
        >
          <RefreshCw className="h-2.5 w-2.5" />
          <span>Retry</span>
        </button>
        <a
          href={src}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-[10px] text-[var(--tb-accent-text)] hover:underline"
        >
          <span>Open</span>
          <ArrowUpRight className="h-2.5 w-2.5" />
        </a>
      </span>
    );
  }

  return (
    <>
      <span className="inline-block max-w-full overflow-hidden rounded-[10px] bg-[var(--tb-canvas)] p-1.5">
        <button
          type="button"
          onClick={() => setZoomed(true)}
          title={alt ? `Zoom: ${alt}` : 'Click to zoom image'}
          className="group relative block max-w-full cursor-zoom-in focus:outline-none"
        >
          {status === 'loading' && (
            <span className="flex h-32 w-52 items-center justify-center rounded-[4px] bg-[var(--tb-inset)]/70 font-mono text-[10px] text-[var(--tb-ink-muted)] animate-pulse">
              Loading image…
            </span>
          )}
          <img
            key={retryKey}
            src={src}
            alt={alt || 'Jira attachment'}
            decoding="async"
            onLoad={() => setStatus('loaded')}
            onError={() => setStatus('error')}
            className={
              status === 'loading'
                ? 'sr-only'
                : 'max-h-[340px] max-w-full rounded-[4px] object-contain'
            }
          />
        </button>
        {alt && (
          <span className="mt-1 flex items-center justify-between gap-2 px-1 font-mono text-[10px] text-[var(--tb-ink-muted)]">
            <span className="truncate">{alt}</span>
            <a
              href={src}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 inline-flex items-center gap-0.5 hover:text-[var(--tb-ink)]"
            >
              <span>Open</span>
              <ArrowUpRight className="h-2.5 w-2.5" />
            </a>
          </span>
        )}
      </span>

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt || 'Image preview'}
          onClick={() => setZoomed(false)}
          className="tb-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] max-w-[90vw] flex-col overflow-hidden rounded-[16px] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-overlay)]"
          >
            <div className="flex items-center justify-between gap-4 px-4 py-2.5">
              <span className="truncate font-mono text-xs font-medium text-[var(--tb-ink)]">
                {alt || 'Image attachment'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={src}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--tb-canvas)] px-2.5 py-1 font-mono text-[10px] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]"
                >
                  <span>Open raw</span>
                  <ArrowUpRight className="h-3 w-3" />
                </a>
                <button
                  type="button"
                  onClick={() => setZoomed(false)}
                  aria-label="Close image preview"
                  className="rounded-[6px] bg-[var(--tb-canvas)] p-1.5 text-[var(--tb-ink-muted)] hover:bg-[var(--tb-inset)] hover:text-[var(--tb-ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="overflow-auto bg-[var(--tb-canvas)] p-3 flex items-center justify-center">
              <img
                src={src}
                alt={alt || 'Jira attachment'}
                className="max-h-[78vh] max-w-[85vw] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function renderInlineTokens(
  text: string,
  knownClusterKeys?: Set<string>,
  onSelectTicketKey?: (key: string) => void,
): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (!part) return null;

    if (part.startsWith('![') && part.includes('](') && part.endsWith(')')) {
      const imgMatch = part.match(IMAGE_LINE_RE);
      if (imgMatch) {
        return <MarkdownImage key={idx} alt={imgMatch[1]!} src={imgMatch[2]!} />;
      }
    }

    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const linkMatch = part.match(/^\[([^\]]+)\]\(((?:https?:\/\/|\/api\/jira\/attachment\/)[^)\s]+)\)$/);
      if (linkMatch) {
        const label = linkMatch[1]!;
        const href = linkMatch[2]!;
        return (
          <a
            key={idx}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-[var(--tb-accent-strong)] underline decoration-[var(--tb-accent)]/40 underline-offset-2 hover:decoration-[var(--tb-accent)]"
          >
            {label}
          </a>
        );
      }
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded-[5px] bg-[var(--tb-inset)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--tb-ink)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--tb-ink)]">
          {renderInlineTokens(part.slice(2, -2), knownClusterKeys, onSelectTicketKey)}
        </strong>
      );
    }

    if (part.startsWith('*') && part.endsWith('*') && part.length >= 3) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }

    if (/^[A-Z]{2,10}-\d+$/.test(part)) {
      const canJump =
        Boolean(onSelectTicketKey) && Boolean(knownClusterKeys?.has(`jira:${part}`));
      if (canJump) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectTicketKey?.(part)}
            className="mx-0.5 inline-flex items-center rounded-[5px] bg-[var(--tb-accent-tint)] px-1.5 py-0.5 font-mono text-[12px] font-medium text-[var(--tb-accent-text)] hover:bg-[var(--tb-accent)]/20 transition-colors"
          >
            {part}
          </button>
        );
      }
      return (
        <span
          key={idx}
          className="font-mono text-[12.5px] font-medium text-[var(--tb-ink)]"
        >
          {part}
        </span>
      );
    }

    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-[10px] bg-[var(--tb-canvas)]">
      <div className="flex items-center justify-between bg-[var(--tb-inset)]/70 px-3 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--tb-ink-muted)]">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tb-ink-secondary)] hover:bg-[var(--tb-surface)] hover:text-[var(--tb-ink)]"
        >
          {copied ? <Check className="h-3 w-3 text-[var(--tb-ok)]" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-[var(--tb-ink)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function splitTableRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(row: string): boolean {
  const cells = splitTableRow(row);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderTextBlocks(
  segment: string,
  knownClusterKeys?: Set<string>,
  onSelectTicketKey?: (key: string) => void,
): ReactNode[] {
  const lines = segment.replace(/\r\n/g, '\n').split('\n');
  const nodes: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      nodes.push(<hr key={`hr-${i}`} className="my-4 h-px bg-[var(--tb-inset)]" />);
      i += 1;
      continue;
    }

    // Standalone image line
    const imgLineMatch = trimmed.match(IMAGE_LINE_RE);
    if (imgLineMatch) {
      nodes.push(
        <div key={`img-${i}`} className="my-2">
          <MarkdownImage alt={imgLineMatch[1]!} src={imgLineMatch[2]!} />
        </div>,
      );
      i += 1;
      continue;
    }

    // Headings (#..######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!;
      const cls =
        level === 1
          ? 'mt-3 mb-1.5 text-[15px] font-semibold text-[var(--tb-ink)]'
          : level === 2
            ? 'mt-3 mb-1.5 pb-0.5 text-[14px] font-semibold text-[var(--tb-ink)]'
            : level === 3
              ? 'mt-2.5 mb-1 text-[13.5px] font-semibold text-[var(--tb-ink)]'
              : 'mt-2 mb-0.5 text-[12.5px] font-semibold uppercase tracking-wide text-[var(--tb-ink-secondary)]';
      nodes.push(
        <div key={`h-${i}`} className={cls}>
          {renderInlineTokens(text, knownClusterKeys, onSelectTicketKey)}
        </div>,
      );
      i += 1;
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      lines[i + 1]!.trim().includes('|') &&
      isTableSeparator(lines[i + 1]!)
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().includes('|') && lines[i]!.trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]!));
        i += 1;
      }
      nodes.push(
        <div
          key={`tbl-${i}`}
          className="my-2 overflow-x-auto rounded-[10px] bg-[var(--tb-canvas)]"
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-[var(--tb-inset)]/70">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[var(--tb-ink)]"
                  >
                    {renderInlineTokens(h, knownClusterKeys, onSelectTicketKey)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="odd:bg-[var(--tb-surface)]/70 even:bg-transparent">
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-2.5 py-1.5 text-[12px] text-[var(--tb-ink)] align-top"
                    >
                      {renderInlineTokens(row[cIdx] ?? '', knownClusterKeys, onSelectTicketKey)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('> ')) {
        quoteLines.push(lines[i]!.trim().slice(2));
        i += 1;
      }
      nodes.push(
        <blockquote
          key={`q-${i}`}
          className="my-2 rounded-[8px] bg-[var(--tb-canvas)] px-3.5 py-2 text-[13px] leading-relaxed text-[var(--tb-ink-secondary)]"
        >
          {renderInlineTokens(quoteLines.join(' '), knownClusterKeys, onSelectTicketKey)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list (including checklists `- [ ]` / `- [x]` and indented items)
    if (/^\s*[-*]\s+/.test(line)) {
      const items: Array<{ indent: number; checked?: boolean; text: string }> = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        const raw = lines[i]!;
        const leadingSpaces = raw.match(/^(\s*)/)?.[1]?.length ?? 0;
        const body = raw.trim().replace(/^[-*]\s+/, '');
        const checkMatch = body.match(/^\[( |x|X)\]\s+(.*)$/);
        if (checkMatch) {
          items.push({
            indent: Math.min(2, Math.floor(leadingSpaces / 2)),
            checked: checkMatch[1]!.toLowerCase() === 'x',
            text: checkMatch[2]!,
          });
        } else {
          items.push({
            indent: Math.min(2, Math.floor(leadingSpaces / 2)),
            text: body,
          });
        }
        i += 1;
      }
      nodes.push(
        <ul
          key={`ul-${i}`}
          className="my-1.5 space-y-1 text-[13px] leading-[1.6] text-[var(--tb-ink)]"
        >
          {items.map((item, idx) => (
            <li
              key={idx}
              style={{ marginLeft: `${item.indent * 16}px` }}
              className="flex items-start gap-2"
            >
              {typeof item.checked === 'boolean' ? (
                <span
                  aria-label={item.checked ? 'Checked' : 'Unchecked'}
                  className={`mt-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] text-[9px] ${
                    item.checked
                      ? 'bg-[var(--tb-ok)] text-[var(--tb-on-primary)]'
                      : 'bg-[var(--tb-inset)]'
                  }`}
                >
                  {item.checked ? '✓' : ''}
                </span>
              ) : (
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--tb-ink-muted)]" />
              )}
              <span className="min-w-0 flex-1">
                {renderInlineTokens(item.text, knownClusterKeys, onSelectTicketKey)}
              </span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: Array<{ indent: number; text: string }> = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        const raw = lines[i]!;
        const leadingSpaces = raw.match(/^(\s*)/)?.[1]?.length ?? 0;
        items.push({
          indent: Math.min(2, Math.floor(leadingSpaces / 2)),
          text: raw.trim().replace(/^\d+\.\s+/, ''),
        });
        i += 1;
      }
      nodes.push(
        <ol
          key={`ol-${i}`}
          className="my-1.5 list-decimal space-y-1 pl-5 text-[13px] leading-[1.6] text-[var(--tb-ink)]"
        >
          {items.map((item, idx) => (
            <li key={idx} style={{ marginLeft: `${item.indent * 14}px` }}>
              {renderInlineTokens(item.text, knownClusterKeys, onSelectTicketKey)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect consecutive plain lines; stop before GFM table starts)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const curTrimmed = lines[i]!.trim();
      if (curTrimmed === '') break;
      const startsTable =
        curTrimmed.includes('|') &&
        i + 1 < lines.length &&
        lines[i + 1]!.trim().includes('|') &&
        isTableSeparator(lines[i + 1]!);
      if (
        startsTable ||
        /^(-{3,}|\*{3,})$/.test(curTrimmed) ||
        IMAGE_LINE_RE.test(curTrimmed) ||
        /^(#{1,6}\s+|>\s+)/.test(curTrimmed) ||
        /^\s*([-*]|\d+\.)\s+/.test(lines[i]!)
      ) {
        if (paraLines.length === 0) {
          paraLines.push(curTrimmed);
          i += 1;
        }
        break;
      }
      paraLines.push(curTrimmed);
      i += 1;
    }
    nodes.push(
      <p key={`p-${i}`} className="my-1.5 text-[13px] leading-[1.65] text-[var(--tb-ink)]">
        {renderInlineTokens(paraLines.join(' '), knownClusterKeys, onSelectTicketKey)}
      </p>,
    );
  }

  return nodes;
}

export function ChatMarkdown({
  content,
  knownClusterKeys,
  onSelectTicketKey,
}: ChatMarkdownProps) {
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-1 break-words">
      {segments.map((seg, idx) => {
        if (!seg) return null;
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1).replace(/\n$/, '') : inner;
          return <CodeBlock key={`code-${idx}`} language={lang} code={code} />;
        }
        return (
          <Fragment key={`txt-${idx}`}>
            {renderTextBlocks(seg, knownClusterKeys, onSelectTicketKey)}
          </Fragment>
        );
      })}
    </div>
  );
}
