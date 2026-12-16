import {
  classifyJiraIssueType,
  convertJiraMarkupToMarkdown,
} from './jira-meta.js';
import { parseMetadata } from './scoring.js';
import type {
  JiraAttachment,
  RequirementMdResponse,
  WorkCluster,
} from './types.js';

export interface RequirementIssueDetail {
  key: string;
  url: string;
  summary: string;
  description: string;
  issueType: string | null;
  isSubtask: boolean;
  status: string;
  priority: string | null;
  sprint: string | null;
  reporter: string | null;
  assignee: string | null;
  components: string[];
  fixVersions: string[];
  labels: string[];
  parent?: { key: string; summary?: string; status?: string; url: string };
  subtasks: Array<{
    key: string;
    summary?: string;
    status?: string;
    issueType?: string;
    url: string;
  }>;
  issueLinks: Array<{
    relation: string;
    key: string;
    summary?: string;
    status?: string;
    url: string;
  }>;
  attachments: JiraAttachment[];
  comments: Array<{
    id: string;
    author: string;
    createdAt: string;
    body: string;
  }>;
}

export function buildRequirementFilename(displayId: string): string {
  const safeId = displayId.replace(/[^a-zA-Z0-9_-]+/g, '_');
  return `${safeId}-requirement.md`;
}

export function buildDeterministicRequirementMarkdown(
  cluster: WorkCluster,
  detail: RequirementIssueDetail | null = null,
): string {
  const primaryJira = cluster.items.find((i) => i.source === 'jira');
  const jiraMeta = primaryJira ? parseMetadata(primaryJira.raw_metadata_json) : {};
  const prItems = cluster.items.filter((i) => i.source === 'bitbucket');

  const key = detail?.key ?? cluster.display_id;
  const title = detail?.summary ?? cluster.title;
  const url = detail?.url ?? cluster.primary_url;
  const issueTypeInfo = classifyJiraIssueType(
    detail?.issueType ?? jiraMeta.issueType,
    detail?.isSubtask ?? jiraMeta.isSubtask,
  );
  const status = detail?.status ?? cluster.status;
  const priority = detail?.priority ?? cluster.priority_label ?? 'Unset';
  const sprint = detail?.sprint ?? jiraMeta.sprint ?? 'Unassigned';
  const assignee = detail?.assignee ?? jiraMeta.assignee ?? 'Unassigned';
  const reporter = detail?.reporter ?? jiraMeta.reporter ?? 'Unknown';
  const components = detail?.components ?? jiraMeta.components ?? [];
  const fixVersions = detail?.fixVersions ?? jiraMeta.fixVersions ?? [];
  const labels = detail?.labels ?? jiraMeta.labels ?? [];
  const parent = detail?.parent ?? jiraMeta.parent;
  const subtasks = detail?.subtasks ?? jiraMeta.subtasks ?? [];
  const attachments = detail?.attachments ?? jiraMeta.attachments ?? [];
  const rawDescription =
    detail?.description?.trim() || jiraMeta.description?.trim() || '';
  const description = rawDescription
    ? convertJiraMarkupToMarkdown(rawDescription, attachments, { imageUrlMode: 'remote' })
    : '';

  const lines: string[] = [
    `# ${key}: ${title}`,
    '',
    '## Metadata',
    `- **Ticket:** [${key}](${url})`,
    `- **Type:** ${issueTypeInfo?.detailedLabel ?? 'Work Item'}`,
    `- **Status:** ${status} | **Priority:** ${priority}`,
    `- **Sprint:** ${sprint}`,
    `- **Assignee:** ${assignee} | **Reporter:** ${reporter}`,
  ];

  if (components.length > 0) lines.push(`- **Components:** ${components.join(', ')}`);
  if (fixVersions.length > 0) lines.push(`- **Fix Versions:** ${fixVersions.join(', ')}`);
  if (labels.length > 0) lines.push(`- **Labels:** ${labels.join(', ')}`);
  if (parent) {
    lines.push(
      `- **Parent:** [${parent.key}](${parent.url ?? url})${parent.summary ? ` — ${parent.summary}` : ''}${parent.status ? ` (${parent.status})` : ''}`,
    );
  }

  lines.push('', '## Requirement Description', '');
  lines.push(description || '_No description provided on the ticket._');

  if (subtasks.length > 0) {
    lines.push('', '## Sub-tasks', '');
    for (const st of subtasks) {
      lines.push(
        `- [${st.key}](${st.url ?? url})${st.summary ? ` — ${st.summary}` : ''}${st.status ? ` [${st.status}]` : ''}`,
      );
    }
  }

  if (detail && detail.issueLinks.length > 0) {
    lines.push('', '## Linked Jira Issues', '');
    for (const link of detail.issueLinks) {
      lines.push(
        `- **${link.relation}** [${link.key}](${link.url})${link.summary ? ` — ${link.summary}` : ''}${link.status ? ` [${link.status}]` : ''}`,
      );
    }
  }

  if (prItems.length > 0) {
    lines.push('', '## Linked Pull Requests', '');
    for (const pr of prItems) {
      const m = parseMetadata(pr.raw_metadata_json);
      lines.push(
        `- [${pr.display_id}](${pr.url}) — ${pr.title} (CI: ${m.buildStatus ?? 'UNKNOWN'}, Review: ${m.approvalStatus ?? 'UNAPPROVED'}${m.sourceBranch ? `, Branch: \`${m.sourceBranch}\` → \`${m.targetBranch ?? 'main'}\`` : ''})`,
      );
    }
  }

  lines.push('', '## Discussion & Comments', '');
  if (detail && detail.comments.length > 0) {
    for (const c of detail.comments) {
      lines.push(`### ${c.author} (${c.createdAt.slice(0, 10)})`);
      lines.push(
        convertJiraMarkupToMarkdown(c.body, attachments, { imageUrlMode: 'remote' }),
        '',
      );
    }
  } else if (cluster.events.length > 0) {
    for (const ev of cluster.events) {
      lines.push(
        `- **${ev.actor}** (${ev.occurred_at.slice(0, 10)}, ${ev.source}): ${ev.summary}${ev.excerpt ? ` — ${ev.excerpt}` : ''}`,
      );
    }
  } else {
    lines.push('_No comments or discussion signals recorded._');
  }

  if (attachments.length > 0) {
    lines.push('', '## Attachments', '');
    for (const att of attachments) {
      if (att.mimeType?.startsWith('image/') && att.mimeType !== 'image/svg+xml') {
        lines.push(`- ![${att.filename}](${att.url})`);
      } else {
        lines.push(`- [${att.filename}](${att.url})`);
      }
    }
  }

  return lines.join('\n').trim();
}

/**
 * Builds an immediate 0ms pre-generated RequirementMdResponse directly from
 * synced WorkCluster data so every ticket always has a requirement.md item ready.
 */
export function buildInstantRequirementResponse(cluster: WorkCluster): RequirementMdResponse {
  return {
    cluster_key: cluster.cluster_key,
    canonical_id: cluster.display_id,
    filename: buildRequirementFilename(cluster.display_id),
    markdown: buildDeterministicRequirementMarkdown(cluster, null),
    enhanced_by_ai: false,
    model: null,
    comments_count: cluster.events.filter((ev) => ev.source === 'jira').length,
    latency_ms: 0,
    total_tokens: 0,
    warning: null,
  };
}
