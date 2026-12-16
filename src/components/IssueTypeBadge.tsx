import {
  Bookmark,
  Bug,
  CheckSquare,
  CornerDownRight,
  Flag,
  FlaskConical,
  Layers,
  Tag,
} from 'lucide-react';
import {
  classifyJiraIssueType,
  type JiraIssueCategory,
} from '../../shared/jira-meta.js';

interface IssueTypeBadgeProps {
  issueType?: string | null;
  isSubtask?: boolean;
  verbose?: boolean;
}

function categoryStyle(category: JiraIssueCategory): string {
  switch (category) {
    case 'bug':
      return 'bg-[var(--tb-sticker-orange-tint)] text-[var(--tb-sticker-orange-text)]';
    case 'feature':
      return 'bg-[var(--tb-sticker-purple-tint)] text-[var(--tb-sticker-purple-text)]';
    case 'story':
      return 'bg-[var(--tb-sticker-green-tint)] text-[var(--tb-sticker-green-text)]';
    case 'subtask':
      return 'bg-[var(--tb-sticker-sky-tint)] text-[var(--tb-sticker-sky-text)]';
    case 'epic':
      return 'bg-[var(--tb-sticker-pink-tint)] text-[var(--tb-sticker-pink-text)]';
    case 'spike':
      return 'bg-[var(--tb-sticker-teal-tint)] text-[var(--tb-sticker-teal-text)]';
    case 'task':
    case 'other':
    default:
      return 'bg-[var(--tb-sticker-brown-tint)] text-[var(--tb-sticker-brown-text)]';
  }
}

function CategoryIcon({ category }: { category: JiraIssueCategory }) {
  const cls = 'h-2.5 w-2.5 shrink-0';
  switch (category) {
    case 'bug':
      return <Bug className={cls} />;
    case 'feature':
      return <Layers className={cls} />;
    case 'story':
      return <Bookmark className={cls} />;
    case 'subtask':
      return <CornerDownRight className={cls} />;
    case 'task':
      return <CheckSquare className={cls} />;
    case 'epic':
      return <Flag className={cls} />;
    case 'spike':
      return <FlaskConical className={cls} />;
    case 'other':
    default:
      return <Tag className={cls} />;
  }
}

export function IssueTypeBadge({
  issueType,
  isSubtask,
  verbose = false,
}: IssueTypeBadgeProps) {
  const info = classifyJiraIssueType(issueType, isSubtask);
  if (!info) return null;

  return (
    <span
      title={info.detailedLabel}
      className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 font-mono text-[10.5px] font-medium leading-tight ${categoryStyle(info.category)}`}
    >
      <CategoryIcon category={info.category} />
      <span>{verbose ? info.detailedLabel : info.compactLabel}</span>
    </span>
  );
}
