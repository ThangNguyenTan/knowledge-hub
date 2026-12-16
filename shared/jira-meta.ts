import type { JiraAttachment } from './types.js';

export type JiraIssueCategory =
  | 'bug'
  | 'feature'
  | 'story'
  | 'subtask'
  | 'task'
  | 'epic'
  | 'spike'
  | 'other';

export interface JiraIssueTypeInfo {
  category: JiraIssueCategory;
  rawName: string;
  compactLabel: string;
  detailedLabel: string;
  isSubtask: boolean;
}

/**
 * Classifies a Jira issue type name (e.g., Bug, Feature, Story, Implementation task, Sub-task, Task, Epic)
 * into a normalized category and concise display labels.
 */
export function classifyJiraIssueType(
  issueType?: string | null,
  isSubtaskFlag?: boolean,
): JiraIssueTypeInfo | null {
  const trimmed = issueType?.trim() ?? '';
  if (!trimmed && !isSubtaskFlag) return null;

  const rawName = trimmed || 'Sub-task';
  const isSubtask = Boolean(isSubtaskFlag) || /\bsub[\s-]?task\b/i.test(rawName);

  let category: JiraIssueCategory;
  if (isSubtask) {
    category = 'subtask';
  } else if (/bug|defect|incident|error|problem/i.test(rawName)) {
    category = 'bug';
  } else if (/^epic$/i.test(rawName)) {
    category = 'epic';
  } else if (/feature|improvement|enhancement|initiative/i.test(rawName)) {
    category = 'feature';
  } else if (/story/i.test(rawName)) {
    category = 'story';
  } else if (/spike|research|investigation|rfc/i.test(rawName)) {
    category = 'spike';
  } else if (/task|chore|action/i.test(rawName)) {
    category = 'task';
  } else {
    category = 'other';
  }

  const hasSubWord = /sub/i.test(rawName);
  const compactLabel = isSubtask && !hasSubWord ? 'Sub-task' : rawName;
  const detailedLabel =
    isSubtask && !hasSubWord ? `Sub-task · ${rawName}` : rawName;

  return {
    category,
    rawName,
    compactLabel,
    detailedLabel,
    isSubtask,
  };
}

const BLOCK_NODE_TYPES = new Set([
  'doc',
  'paragraph',
  'heading',
  'listItem',
  'codeBlock',
  'blockquote',
  'bulletList',
  'orderedList',
]);

function collectAdfText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const record = node as {
    type?: unknown;
    text?: unknown;
    content?: unknown;
  };

  if (typeof record.text === 'string') {
    return record.text;
  }

  if (!Array.isArray(record.content)) {
    return '';
  }

  const parts = record.content.map((child) => collectAdfText(child)).filter(Boolean);
  const isBlock = typeof record.type === 'string' && BLOCK_NODE_TYPES.has(record.type);
  return parts.join(isBlock ? '\n' : '');
}

/**
 * Extracts plain text from either a Jira Data Center string or a Jira Cloud ADF document,
 * normalizing newlines and optionally truncating to maxLen.
 */
export function extractPlainJiraText(body: unknown, maxLen?: number): string {
  let raw = '';
  if (typeof body === 'string') {
    raw = body;
  } else if (body && typeof body === 'object') {
    raw = collectAdfText(body);
  }

  if (!raw) return '';
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!normalized) return '';
  if (typeof maxLen === 'number' && maxLen > 0 && normalized.length > maxLen) {
    return `${normalized.slice(0, maxLen - 1).trimEnd()}…`;
  }
  return normalized;
}

export type JiraSprintState = 'ACTIVE' | 'FUTURE' | 'CLOSED' | 'UNKNOWN';

export interface ParsedJiraSprint {
  id?: number;
  name: string;
  state: JiraSprintState;
  startDate?: string;
  endDate?: string;
}

function normalizeSprintState(rawState: unknown): JiraSprintState {
  if (typeof rawState !== 'string') return 'UNKNOWN';
  const upper = rawState.trim().toUpperCase();
  if (upper === 'ACTIVE' || upper === 'FUTURE' || upper === 'CLOSED') {
    return upper;
  }
  return 'UNKNOWN';
}

function cleanSprintValue(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed === '<null>' || trimmed === 'null') return undefined;
  return trimmed;
}

function parseGreenHopperSprintString(entry: string): ParsedJiraSprint | null {
  const openIdx = entry.indexOf('[');
  const closeIdx = entry.lastIndexOf(']');
  const body =
    openIdx >= 0 && closeIdx > openIdx ? entry.slice(openIdx + 1, closeIdx) : entry;

  const kv: Record<string, string> = {};
  for (const part of body.split(/,(?=[a-zA-Z][a-zA-Z0-9_]*=)/)) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1);
    kv[key] = val;
  }

  const name = cleanSprintValue(kv.name);
  if (!name) return null;

  const idRaw = cleanSprintValue(kv.id);
  const idNum = idRaw && /^\d+$/.test(idRaw) ? Number(idRaw) : undefined;

  return {
    id: idNum,
    name,
    state: normalizeSprintState(kv.state),
    startDate: cleanSprintValue(kv.startDate),
    endDate: cleanSprintValue(kv.endDate),
  };
}

function parseSprintObject(entry: Record<string, unknown>): ParsedJiraSprint | null {
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  if (!name) return null;

  const idNum =
    typeof entry.id === 'number' && Number.isFinite(entry.id) ? entry.id : undefined;

  return {
    id: idNum,
    name,
    state: normalizeSprintState(entry.state),
    startDate: typeof entry.startDate === 'string' && entry.startDate.trim() ? entry.startDate.trim() : undefined,
    endDate: typeof entry.endDate === 'string' && entry.endDate.trim() ? entry.endDate.trim() : undefined,
  };
}

/**
 * Parses Jira Data Center GreenHopper sprint strings or Jira Cloud/Agile sprint objects.
 */
export function parseJiraSprintField(raw: unknown): ParsedJiraSprint[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const parsed: ParsedJiraSprint[] = [];

  for (const entry of list) {
    if (typeof entry === 'string') {
      const s = parseGreenHopperSprintString(entry);
      if (s) parsed.push(s);
    } else if (entry && typeof entry === 'object') {
      const s = parseSprintObject(entry as Record<string, unknown>);
      if (s) parsed.push(s);
    }
  }

  return parsed;
}

/**
 * Returns true if a non-closed sprint has valid startDate & endDate enclosing `now`.
 */
export function isJiraSprintInDateWindow(sprint: ParsedJiraSprint, now: Date): boolean {
  if (sprint.state === 'CLOSED') return false;
  if (!sprint.startDate || !sprint.endDate) return false;
  const startMs = Date.parse(sprint.startDate);
  const endMs = Date.parse(sprint.endDate);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  const nowMs = now.getTime();
  return startMs <= nowMs && nowMs <= endMs;
}

/**
 * Determines whether a sprint is currently active, treating FUTURE sprints whose
 * scheduled startDate..endDate window encloses `now` as active (for unstarted boards).
 */
export function isJiraSprintActive(
  sprint: ParsedJiraSprint,
  now: Date = new Date(),
): boolean {
  if (sprint.state === 'CLOSED') return false;
  if (sprint.state === 'ACTIVE') return true;
  if (sprint.state === 'FUTURE') return isJiraSprintInDateWindow(sprint, now);
  return false;
}

/**
 * Picks the primary sprint from a list deterministically (permutation-invariant):
 * when `now` is provided, prefers currently in-window sprints (ACTIVE not expired
 * or FUTURE inside startDate..endDate); otherwise prefers ACTIVE > FUTURE > CLOSED.
 */
export function selectPrimaryJiraSprint(
  sprints: ParsedJiraSprint[],
  now?: Date,
): ParsedJiraSprint | null {
  if (sprints.length === 0) return null;

  const byDesc = (a: ParsedJiraSprint, b: ParsedJiraSprint) =>
    (b.id ?? -1) - (a.id ?? -1) ||
    (b.endDate ?? '').localeCompare(a.endDate ?? '') ||
    a.name.localeCompare(b.name);

  const byAsc = (a: ParsedJiraSprint, b: ParsedJiraSprint) =>
    (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER) ||
    (a.startDate ?? '').localeCompare(b.startDate ?? '') ||
    a.name.localeCompare(b.name);

  if (now) {
    const nowMs = now.getTime();
    const inWindow = sprints.filter((s) => {
      if (s.state === 'ACTIVE') {
        if (!s.endDate) return true;
        const endMs = Date.parse(s.endDate);
        return Number.isNaN(endMs) || endMs >= nowMs;
      }
      if (s.state === 'FUTURE') {
        return isJiraSprintInDateWindow(s, now);
      }
      return false;
    });
    if (inWindow.length > 0) {
      return [...inWindow].sort(byDesc)[0] ?? null;
    }
  }

  const active = sprints.filter((s) => s.state === 'ACTIVE');
  if (active.length > 0) {
    return [...active].sort(byDesc)[0] ?? null;
  }

  const future = sprints.filter((s) => s.state === 'FUTURE');
  if (future.length > 0) {
    return [...future].sort(byAsc)[0] ?? null;
  }

  const closed = sprints.filter((s) => s.state === 'CLOSED');
  if (closed.length > 0) {
    return [...closed].sort(byDesc)[0] ?? null;
  }

  return [...sprints].sort(byDesc)[0] ?? null;
}

const DONE_JIRA_STATUSES = new Set([
  'done',
  'closed',
  'resolved',
  'cancelled',
  'canceled',
  "won't do",
  'rejected',
]);

const IN_PROGRESS_JIRA_STATUSES = new Set([
  'in progress',
  'in development',
  'in dev',
  'doing',
  'working',
  'implementing',
  'active',
]);

/**
 * Maps a Jira issue status (and optional statusCategory) to TodayBrief's workflow state.
 */
export function mapJiraStatusToUserState(
  status?: string | null,
  statusCategory?: string | null,
): 'active' | 'in_progress' | 'done' {
  const statusLower = (status ?? '').trim().toLowerCase();
  const categoryLower = (statusCategory ?? '').trim().toLowerCase();

  if (categoryLower === 'done' || DONE_JIRA_STATUSES.has(statusLower)) {
    return 'done';
  }
  if (IN_PROGRESS_JIRA_STATUSES.has(statusLower)) {
    return 'in_progress';
  }
  return 'active';
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const VIDEO_EXT_RE = /\.(webm|mp4)$/i;

/**
 * Returns true if the attachment is a safe raster image (excludes SVG).
 */
export function isImageAttachment(att: { filename: string; mimeType?: string }): boolean {
  const mime = att.mimeType?.trim().toLowerCase() ?? '';
  if (mime === 'image/svg+xml') return false;
  if (mime.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(att.filename.trim());
}

/**
 * Returns true if the attachment is an inline-playable video (.webm, .mp4).
 */
export function isVideoAttachment(att: { filename: string; mimeType?: string }): boolean {
  const mime = att.mimeType?.trim().toLowerCase() ?? '';
  if (mime === 'video/webm' || mime === 'video/mp4') return true;
  return VIDEO_EXT_RE.test(att.filename.trim());
}

/**
 * Builds the local TodayBrief authenticated proxy path for a Jira attachment.
 */
export function buildJiraAttachmentProxyPath(id: string, filename: string): string {
  const encoded = encodeURIComponent(filename)
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  return `/api/jira/attachment/${id}/${encoded}`;
}

function buildAttachmentLookup(attachments?: JiraAttachment[]): Map<string, JiraAttachment> {
  const map = new Map<string, JiraAttachment>();
  if (!attachments) return map;
  for (const att of attachments) {
    const key = att.filename.trim().toLowerCase();
    if (key && !map.has(key)) {
      map.set(key, att);
    }
    try {
      const decoded = decodeURIComponent(att.filename).trim().toLowerCase();
      if (decoded && !map.has(decoded)) {
        map.set(decoded, att);
      }
    } catch {
      // Ignore malformed encoding
    }
  }
  return map;
}

function resolveAttachmentUrl(
  att: JiraAttachment,
  imageUrlMode: 'proxy' | 'remote',
): string {
  return imageUrlMode === 'proxy'
    ? buildJiraAttachmentProxyPath(att.id, att.filename)
    : att.url;
}

function convertJiraInlineMarkup(
  line: string,
  attachmentMap?: Map<string, JiraAttachment>,
  imageUrlMode: 'proxy' | 'remote' = 'remote',
): string {
  let out = line
    .replace(/\{\{([^}]+)\}\}/g, '`$1`')
    .replace(/\[~([^\]]+)\]/g, '@$1')
    .replace(/\[([^|\]]+)\|(https?:\/\/[^\]]+)\]/g, '[$1]($2)')
    .replace(/\{(https?:\/\/[^}]+)\}/g, '$1')
    .replace(/\{color(?::[^}]*)?\}/gi, '')
    .replace(/\{quote\}/gi, '');

  out = out.replace(/\[\^([^\]\n]+)\]/g, (full, rawName: string) => {
    const trimmed = rawName.trim();
    const att = attachmentMap?.get(trimmed.toLowerCase());
    if (!att) return full;
    return `[${att.filename}](${resolveAttachmentUrl(att, imageUrlMode)})`;
  });

  out = out.replace(/!([^!\n]+)!/g, (full, inner: string) => {
    const pipeIdx = inner.indexOf('|');
    const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    if (!target) return full;

    if (/^https?:\/\/\S+$/i.test(target)) {
      return `![image](${target})`;
    }

    const att = attachmentMap?.get(target.toLowerCase());
    if (att) {
      const url = resolveAttachmentUrl(att, imageUrlMode);
      return isImageAttachment(att)
        ? `![${att.filename}](${url})`
        : `[${att.filename}](${url})`;
    }

    if (IMAGE_EXT_RE.test(target)) {
      return `[Image: ${target}]`;
    }

    return full;
  });

  return out;
}

/**
 * Rewrites canonical Jira attachment URLs in Markdown image/link targets to TodayBrief's
 * authenticated local proxy path (`/api/jira/attachment/:id/:filename`) for in-browser preview.
 */
export function rewriteJiraAttachmentUrlsToProxy(
  markdown: string,
  attachments?: JiraAttachment[],
): string {
  const byUrl = new Map<string, JiraAttachment>();
  if (attachments) {
    for (const att of attachments) {
      byUrl.set(att.url, att);
    }
  }

  return markdown.replace(
    /(!?\[[^\]]*\])\((https?:\/\/[^)\s]+)\)/g,
    (full, label: string, url: string) => {
      const att = byUrl.get(url);
      if (att) {
        return `${label}(${buildJiraAttachmentProxyPath(att.id, att.filename)})`;
      }
      const match = url.match(/\/secure\/attachment\/(\d+)\/([^/?#]+)/i);
      if (match) {
        const id = match[1]!;
        let filename = match[2]!;
        try {
          filename = decodeURIComponent(filename);
        } catch {
          // keep raw filename segment if not valid URI component
        }
        return `${label}(${buildJiraAttachmentProxyPath(id, filename)})`;
      }
      return full;
    },
  );
}

/**
 * Converts Jira Data Center wiki markup (headings, code/noformat blocks,
 * tables, lists, inline code, mentions, links, and embedded images) into clean GitHub-Flavored Markdown.
 */
export function convertJiraMarkupToMarkdown(
  raw: string,
  attachments?: JiraAttachment[],
  options: { imageUrlMode?: 'proxy' | 'remote' } = {},
): string {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  const attachmentMap = buildAttachmentLookup(attachments);
  const imageUrlMode = options.imageUrlMode ?? 'remote';

  // Temporarily extract {code...}...{code} and {noformat}...{noformat} blocks
  const codeBlocks: string[] = [];
  const withPlaceholders = normalized.replace(
    /\{(code|noformat)(?::([^}\n]+))?\}\n?([\s\S]*?)\n?\{\1\}/gi,
    (_m, _tag, param: string | undefined, body: string) => {
      const lang =
        param && !param.includes('=')
          ? param.trim()
          : param?.match(/(?:^|\|)([a-zA-Z0-9_+-]+)(?:\||$)/)?.[1] ?? '';
      const idx = codeBlocks.length;
      codeBlocks.push(`\`\`\`${lang}\n${body.trimEnd()}\n\`\`\``);
      return `\n\u0000JIRA_CB_${idx}\u0000\n`;
    },
  );

  const lines = withPlaceholders.split('\n');
  const out: string[] = [];
  let inTable = false;
  let inOrderedList = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (/^\u0000JIRA_CB_\d+\u0000$/.test(trimmed)) {
      inTable = false;
      inOrderedList = false;
      const idx = Number(trimmed.replace(/\D/g, ''));
      out.push(codeBlocks[idx] ?? '');
      continue;
    }

    // Jira table header: ||Col1||Col2||
    if (trimmed.startsWith('||') && trimmed.endsWith('||') && trimmed.length > 4) {
      inOrderedList = false;
      const cells = trimmed
        .slice(2, -2)
        .split('||')
        .map((c) => convertJiraInlineMarkup(c.trim(), attachmentMap, imageUrlMode));
      out.push(`| ${cells.join(' | ')} |`);
      out.push(`| ${cells.map(() => '---').join(' | ')} |`);
      inTable = true;
      continue;
    }

    // Jira table body row: |val1|val2|
    if (inTable && trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => convertJiraInlineMarkup(c.trim(), attachmentMap, imageUrlMode));
      out.push(`| ${cells.join(' | ')} |`);
      continue;
    }
    inTable = false;

    // Jira headings: h1. .. h6. -> ### .. ###### (nested under ## Requirement Description)
    const headingMatch = trimmed.match(/^h([1-6])\.\s+(.+)$/i);
    if (headingMatch) {
      inOrderedList = false;
      const level = Math.min(6, Number(headingMatch[1]) + 2);
      out.push(
        `${'#'.repeat(level)} ${convertJiraInlineMarkup(headingMatch[2]!, attachmentMap, imageUrlMode)}`,
      );
      continue;
    }

    // Jira bullet lists: * item, ** nested, *** deeper (allows leading spaces)
    const bulletMatch = rawLine.match(/^\s*(\*{1,8})\s+(.+)$/);
    if (bulletMatch) {
      inOrderedList = false;
      const indent = '  '.repeat(Math.min(4, bulletMatch[1]!.length - 1));
      out.push(
        `${indent}- ${convertJiraInlineMarkup(bulletMatch[2]!, attachmentMap, imageUrlMode)}`,
      );
      continue;
    }

    // Jira numbered lists: # item (or ## nested only when inside an ordered list; otherwise preserve Markdown ## Heading)
    const numMatch = rawLine.match(/^(#{1,3})\s+(.+)$/);
    if (numMatch && (numMatch[1]!.length === 1 || inOrderedList)) {
      inOrderedList = true;
      const indent = '  '.repeat(numMatch[1]!.length - 1);
      out.push(
        `${indent}1. ${convertJiraInlineMarkup(numMatch[2]!, attachmentMap, imageUrlMode)}`,
      );
      continue;
    }

    inOrderedList = false;

    // Jira blockquote: bq. text
    const bqMatch = trimmed.match(/^bq\.\s+(.+)$/i);
    if (bqMatch) {
      out.push(`> ${convertJiraInlineMarkup(bqMatch[1]!, attachmentMap, imageUrlMode)}`);
      continue;
    }

    out.push(convertJiraInlineMarkup(rawLine, attachmentMap, imageUrlMode));
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
