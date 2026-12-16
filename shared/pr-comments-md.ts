import type { PrCommentThread } from './types.js';

export function buildPrCommentsFilename(repoSlug: string, prId: number): string {
  const safeRepo = repoSlug.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'repo';
  return `pr-${prId}-${safeRepo}-comments.md`;
}

function appendThreadLines(lines: string[], thread: PrCommentThread, index: number): void {
  const badges: string[] = [];
  if (thread.severity === 'BLOCKER') badges.push('BLOCKER');
  badges.push(thread.resolved ? 'RESOLVED' : 'OPEN');
  if (thread.orphaned) badges.push('OUTDATED');

  const loc = thread.file_path
    ? thread.line
      ? `\`${thread.file_path}:${thread.line}\``
      : `\`${thread.file_path}\``
    : null;

  const headerParts = [
    `#### ${index}. ${thread.author} (${thread.created_at.slice(0, 10)})`,
    `[${badges.join(' · ')}]`,
  ];
  if (loc) headerParts.push(`— ${loc}`);
  lines.push(headerParts.join(' '));

  if (thread.code_snippet) {
    lines.push('', '```diff', thread.code_snippet, '```');
  }

  lines.push('', thread.text.trim() || '_No comment text._');

  if (thread.replies.length > 0) {
    lines.push('');
    for (const reply of thread.replies) {
      lines.push(
        `- **Reply · ${reply.author}** (${reply.created_at.slice(0, 10)}): ${reply.text.trim()}`,
      );
    }
  }
  lines.push('');
}

export function buildPrCommentsMarkdown(opts: {
  prId: number;
  repoSlug: string;
  title: string;
  url: string;
  sourceBranch?: string | null;
  targetBranch?: string | null;
  threads: PrCommentThread[];
  openOnly?: boolean;
}): string {
  const openThreads = opts.threads.filter((t) => !t.resolved);
  const selected = opts.openOnly ? openThreads : opts.threads;

  const branchLabel = opts.sourceBranch
    ? `\`${opts.sourceBranch}\` → \`${opts.targetBranch ?? 'main'}\``
    : 'Unknown';

  const lines: string[] = [
    `# PR #${opts.prId} Review Comments: ${opts.title}`,
    '',
    `- **Pull Request:** [PR #${opts.prId}](${opts.url}) (${opts.repoSlug})`,
    `- **Branch:** ${branchLabel}`,
    `- **Scope:** ${opts.openOnly ? `Open review comments (${selected.length})` : `All review comments (${selected.length} total, ${openThreads.length} open)`}`,
    '',
    '> **Coding Agent Instructions:** Review each comment below with its file path, line number, and diff context. Address every valid open comment cleanly, check if any follow-up refactors or tests are needed, and summarize which comments were resolved vs intentionally skipped.',
  ];

  if (selected.length === 0) {
    lines.push(
      '',
      opts.openOnly
        ? '_No open PR review comments found._'
        : '_No PR review comments found._',
    );
    return lines.join('\n').trim();
  }

  const inlineThreads = selected.filter((t) => Boolean(t.file_path));
  const generalThreads = selected.filter((t) => !t.file_path);

  if (inlineThreads.length > 0) {
    const byFile = new Map<string, PrCommentThread[]>();
    for (const t of inlineThreads) {
      const file = t.file_path!;
      const list = byFile.get(file) ?? [];
      list.push(t);
      byFile.set(file, list);
    }

    const sortedFiles = [...byFile.keys()].sort((a, b) => a.localeCompare(b));
    lines.push('', '## Inline Code Review Comments');

    let counter = 1;
    for (const file of sortedFiles) {
      const fileThreads = [...(byFile.get(file) ?? [])].sort(
        (a, b) => (a.line ?? 0) - (b.line ?? 0) || a.created_at.localeCompare(b.created_at),
      );
      lines.push('', `### \`${file}\``, '');
      for (const thread of fileThreads) {
        appendThreadLines(lines, thread, counter);
        counter += 1;
      }
    }
  }

  if (generalThreads.length > 0) {
    lines.push('', '## General PR Comments', '');
    const sortedGeneral = [...generalThreads].sort((a, b) =>
      a.created_at.localeCompare(b.created_at),
    );
    sortedGeneral.forEach((thread, idx) => {
      appendThreadLines(lines, thread, idx + 1);
    });
  }

  return lines.join('\n').trim();
}
