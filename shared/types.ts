import { z } from 'zod';

export const SourceSchema = z.enum(['jira', 'bitbucket', 'outlook']);
export type Source = z.infer<typeof SourceSchema>;

export const WorkItemTypeSchema = z.enum([
  'issue',
  'pr',
  'review_request',
  'mention',
  'ci_failure',
]);
export type WorkItemType = z.infer<typeof WorkItemTypeSchema>;

export const RoleSchema = z.enum([
  'assignee',
  'author',
  'reviewer',
  'mentioned',
  'watcher',
]);
export type Role = z.infer<typeof RoleSchema>;

export const UserStateSchema = z.enum([
  'active',
  'in_progress',
  'snoozed',
  'done',
]);
export type UserState = z.infer<typeof UserStateSchema>;

export const BuildStatusSchema = z.enum([
  'SUCCESSFUL',
  'FAILED',
  'INPROGRESS',
  'UNKNOWN',
]);
export type BuildStatus = z.infer<typeof BuildStatusSchema>;

export const ApprovalStatusSchema = z.enum([
  'APPROVED',
  'NEEDS_WORK',
  'UNAPPROVED',
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const BucketSchema = z.enum([
  'must_act_today',
  'prs_and_reviews',
  'waiting_blocked',
  'fyi_signals',
]);
export type Bucket = z.infer<typeof BucketSchema>;

export const ReviewerSchema = z.object({
  name: z.string(),
  status: ApprovalStatusSchema,
});
export type Reviewer = z.infer<typeof ReviewerSchema>;

export const JiraAttachmentSchema = z.object({
  id: z.string(),
  filename: z.string(),
  mimeType: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
  url: z.string().url(),
  thumbnailUrl: z.string().url().optional(),
});
export type JiraAttachment = z.infer<typeof JiraAttachmentSchema>;

export const JiraLinkedIssueSchema = z.object({
  key: z.string(),
  summary: z.string().optional(),
  status: z.string().optional(),
  issueType: z.string().optional(),
  url: z.string().url().optional(),
});
export type JiraLinkedIssue = z.infer<typeof JiraLinkedIssueSchema>;

export const WorkItemMetadataSchema = z.object({
  issueKey: z.string().optional(),
  sprint: z.string().optional(),
  sprintState: z.enum(['ACTIVE', 'FUTURE', 'CLOSED', 'UNKNOWN']).optional(),
  sprintActive: z.boolean().optional(),
  sprintStartDate: z.string().optional(),
  sprintEndDate: z.string().optional(),
  issueType: z.string().optional(),
  isSubtask: z.boolean().optional(),
  statusCategory: z.string().optional(),
  description: z.string().optional(),
  parent: JiraLinkedIssueSchema.optional(),
  subtasks: z.array(JiraLinkedIssueSchema).optional(),
  components: z.array(z.string()).optional(),
  fixVersions: z.array(z.string()).optional(),
  attachments: z.array(JiraAttachmentSchema).optional(),
  resolution: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  labels: z.array(z.string()).optional(),
  reporter: z.string().optional(),
  assignee: z.string().optional(),
  projectKey: z.string().optional(),
  repoSlug: z.string().optional(),
  prId: z.number().int().positive().optional(),
  sourceBranch: z.string().optional(),
  targetBranch: z.string().optional(),
  buildStatus: BuildStatusSchema.optional(),
  approvalStatus: ApprovalStatusSchema.optional(),
  reviewers: z.array(ReviewerSchema).optional(),
  unresolvedComments: z.number().int().nonnegative().optional(),
  hasUnreadMention: z.boolean().optional(),
  mentionAt: z.string().optional(),
  waitingOn: z.string().optional(),
  excerpt: z.string().optional(),
});
export type WorkItemMetadata = z.infer<typeof WorkItemMetadataSchema>;

export const WorkItemSchema = z.object({
  id: z.string(),
  canonical_key: z.string(),
  cluster_key: z.string(),
  source: SourceSchema,
  type: WorkItemTypeSchema,
  title: z.string(),
  url: z.string().url(),
  status: z.string(),
  priority_label: z.string().nullable(),
  role: RoleSchema,
  due_date: z.string().nullable(),
  updated_at: z.string(),
  last_actor: z.string().nullable(),
  raw_metadata_json: z.string(),
  user_state: UserStateSchema,
  snoozed_until: z.string().nullable(),
});
export type WorkItem = z.infer<typeof WorkItemSchema>;

export const SourceEventSchema = z.object({
  id: z.string(),
  fingerprint: z.string(),
  canonical_key: z.string(),
  cluster_key: z.string(),
  source: SourceSchema,
  event_type: z.string(),
  actor: z.string(),
  summary: z.string(),
  excerpt: z.string(),
  url: z.string().url(),
  occurred_at: z.string(),
  raw_json: z.string(),
});
export type SourceEvent = z.infer<typeof SourceEventSchema>;

export const CitationSchema = z.object({
  id: z.string(),
  url: z.string().url(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const ScoredItemSchema = WorkItemSchema.extend({
  score: z.number(),
  reasons: z.array(z.string()),
  display_id: z.string(),
  citation: CitationSchema,
});
export type ScoredItem = z.infer<typeof ScoredItemSchema>;

export const ClusterCountsSchema = z.object({
  jira: z.number().int().nonnegative(),
  bitbucket: z.number().int().nonnegative(),
  outlook: z.number().int().nonnegative(),
  events: z.number().int().nonnegative(),
});
export type ClusterCounts = z.infer<typeof ClusterCountsSchema>;

export const WorkClusterSchema = z.object({
  cluster_key: z.string(),
  display_id: z.string(),
  title: z.string(),
  primary_url: z.string().url(),
  status: z.string(),
  priority_label: z.string().nullable(),
  issue_type: z.string().nullable().optional(),
  is_subtask: z.boolean().optional(),
  user_state: UserStateSchema,
  snoozed_until: z.string().nullable(),
  score: z.number(),
  reasons: z.array(z.string()),
  bucket: BucketSchema,
  items: z.array(ScoredItemSchema),
  events: z.array(SourceEventSchema),
  counts: ClusterCountsSchema,
  updated_at: z.string(),
});
export type WorkCluster = z.infer<typeof WorkClusterSchema>;

export const SecondaryLinkSchema = z.object({
  label: z.string(),
  url: z.string().url(),
});
export type SecondaryLink = z.infer<typeof SecondaryLinkSchema>;

export const ExecutionStepSchema = z.object({
  rank: z.number().int().positive(),
  cluster_key: z.string(),
  item_id: z.string(),
  canonical_id: z.string(),
  title: z.string(),
  url: z.string().url(),
  score: z.number(),
  reasons: z.array(z.string()),
  rationale: z.string(),
  issue_type: z.string().nullable().optional(),
  is_subtask: z.boolean().optional(),
  user_state: UserStateSchema,
  secondary_links: z.array(SecondaryLinkSchema),
});
export type ExecutionStep = z.infer<typeof ExecutionStepSchema>;

export const BriefBucketsSchema = z.object({
  must_act_today: z.array(WorkClusterSchema),
  prs_and_reviews: z.array(WorkClusterSchema),
  waiting_blocked: z.array(WorkClusterSchema),
  fyi_signals: z.array(WorkClusterSchema),
});
export type BriefBuckets = z.infer<typeof BriefBucketsSchema>;

export const BriefStatsSchema = z.object({
  total_clusters: z.number().int().nonnegative(),
  must_act_today: z.number().int().nonnegative(),
  prs_and_reviews: z.number().int().nonnegative(),
  waiting_blocked: z.number().int().nonnegative(),
  fyi_signals: z.number().int().nonnegative(),
  done_snoozed: z.number().int().nonnegative(),
  last_synced_at: z.string().nullable(),
});
export type BriefStats = z.infer<typeof BriefStatsSchema>;

export const ConnectorDiagnosticSchema = z.object({
  source: SourceSchema,
  mode: z.enum(['mock', 'live']),
  status: z.enum(['ok', 'degraded', 'unconfigured']),
  read_only: z.literal(true),
  has_credentials: z.boolean(),
  last_synced_at: z.string().nullable(),
  items_count: z.number().int().nonnegative(),
  detail: z.string(),
});
export type ConnectorDiagnostic = z.infer<typeof ConnectorDiagnosticSchema>;

export const TodayBriefSchema = z.object({
  generated_at: z.string(),
  date: z.string(),
  mode: z.enum(['mock', 'live']),
  sprint: z.string(),
  synthesis_source: z.enum(['deterministic', 'llm']),
  ai_summary: z.string().nullable().optional(),
  ai_model: z.string().nullable().optional(),
  execution_sequence: z.array(ExecutionStepSchema),
  buckets: BriefBucketsSchema,
  clusters: z.array(WorkClusterSchema),
  stats: BriefStatsSchema,
  connectors: z.array(ConnectorDiagnosticSchema),
});
export type TodayBrief = z.infer<typeof TodayBriefSchema>;

export const ConnectorConfigSchema = z.object({
  mode: z.enum(['mock', 'live']),
  sprintName: z.string().min(1),
  jiraProvider: z.enum(['datacenter', 'cloud']),
  jiraBaseUrl: z.string().url(),
  jiraJql: z.string().min(1),
  bitbucketProvider: z.enum(['cloud', 'datacenter']),
  bitbucketBaseUrl: z.string().url(),
  bitbucketWorkspace: z.string(),
  bitbucketRepos: z.array(z.string()),
  outlookMode: z.enum(['owa_session', 'ews', 'eml', 'imap', 'graph']),
  outlookWebmailUrl: z.string().url(),
  outlookEwsUrl: z.string().url(),
  outlookCdpUrl: z.string(),
  outlookProfileDir: z.string(),
  outlookFolderId: z.string().min(1),
  outlookEmlDir: z.string(),
});
export type ConnectorConfig = z.infer<typeof ConnectorConfigSchema>;

export const UpdateClusterStateSchema = z.object({
  user_state: UserStateSchema,
  snoozed_until: z.string().nullable().optional(),
});
export type UpdateClusterStateInput = z.infer<typeof UpdateClusterStateSchema>;

export const ClusterNoteSchema = z.object({
  cluster_key: z.string(),
  content: z.string(),
  updated_at: z.string(),
});
export type ClusterNote = z.infer<typeof ClusterNoteSchema>;

export const UpdateClusterNoteSchema = z.object({
  content: z.string().max(8000),
});
export type UpdateClusterNoteInput = z.infer<typeof UpdateClusterNoteSchema>;

export const SyncRequestSchema = z.object({
  mode: z.enum(['mock', 'live']).optional(),
  clearBeforeSync: z.boolean().optional(),
});
export type SyncRequestInput = z.infer<typeof SyncRequestSchema>;

export const MAX_SYNC_INTERVAL_MINUTES = 1440;

export const SyncScheduleSchema = z.object({
  interval_minutes: z.number().int().min(0).max(MAX_SYNC_INTERVAL_MINUTES),
  next_sync_at: z.string().nullable(),
});
export type SyncSchedule = z.infer<typeof SyncScheduleSchema>;

export const UpdateSyncScheduleSchema = z.object({
  interval_minutes: z.number().int().min(0).max(MAX_SYNC_INTERVAL_MINUTES),
});
export type UpdateSyncScheduleInput = z.infer<typeof UpdateSyncScheduleSchema>;

export const SyncTicketRequestSchema = z.object({
  ticket_id: z.string().trim().min(3).max(200),
});
export type SyncTicketRequest = z.infer<typeof SyncTicketRequestSchema>;

export const PinnedJiraKeysSchema = z.array(z.string().regex(/^[A-Z]{2,10}-\d+$/)).max(50);

export const EnvKeyGroupSchema = z.enum([
  'jira',
  'bitbucket',
  'outlook',
  'runtime',
  'llm',
]);
export type EnvKeyGroup = z.infer<typeof EnvKeyGroupSchema>;

export const EnvKeyStatusSchema = z.object({
  key: z.string(),
  group: EnvKeyGroupSchema,
  label: z.string(),
  secret: z.boolean(),
  is_set: z.boolean(),
  value: z.string().nullable(),
  default_value: z.string(),
  required_for: z.string(),
  placeholder: z.string(),
  help: z.string(),
  requires_restart: z.boolean(),
  options: z.array(z.string()).optional(),
});
export type EnvKeyStatus = z.infer<typeof EnvKeyStatusSchema>;

export const EnvSetupStateSchema = z.object({
  env_file_exists: z.boolean(),
  env_file_path: z.string(),
  keys: z.array(EnvKeyStatusSchema),
  groups_ready: z.object({
    jira: z.boolean(),
    bitbucket: z.boolean(),
    outlook: z.boolean(),
  }),
});
export type EnvSetupState = z.infer<typeof EnvSetupStateSchema>;

export const EnvUpdateRequestSchema = z.object({
  updates: z.record(z.string(), z.string().nullable()),
});
export type EnvUpdateRequest = z.infer<typeof EnvUpdateRequestSchema>;

export const ConnectorProbeRequestSchema = z.object({
  source: SourceSchema,
});
export type ConnectorProbeRequest = z.infer<typeof ConnectorProbeRequestSchema>;

export const ConnectorProbeResultSchema = z.object({
  source: SourceSchema,
  ok: z.boolean(),
  http_status: z.number().int().nullable(),
  latency_ms: z.number().int().nonnegative(),
  message: z.string(),
  hint: z.string().nullable(),
});
export type ConnectorProbeResult = z.infer<typeof ConnectorProbeResultSchema>;

export const OwaSessionEmailSchema = z.object({
  id: z.string().min(1),
  subject: z.string(),
  from: z.string(),
  bodyText: z.string(),
  receivedAt: z.string(),
  webLink: z.string().optional(),
});

export const OwaSessionIngestRequestSchema = z.object({
  emails: z.array(OwaSessionEmailSchema).max(100),
});
export type OwaSessionIngestRequest = z.infer<typeof OwaSessionIngestRequestSchema>;

export const AiProviderSchema = z.enum(['omniroute', 'openai', 'disabled']);
export type AiProvider = z.infer<typeof AiProviderSchema>;

export const AiUsageSummarySchema = z.object({
  calls_today: z.number().int().nonnegative(),
  total_calls: z.number().int().nonnegative(),
  tokens_today: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});
export type AiUsageSummary = z.infer<typeof AiUsageSummarySchema>;

export const AiStatusSchema = z.object({
  provider: AiProviderSchema,
  base_url: z.string(),
  model: z.string(),
  has_api_key: z.boolean(),
  ready: z.boolean(),
  usage: AiUsageSummarySchema,
});
export type AiStatus = z.infer<typeof AiStatusSchema>;

export const AiProbeResultSchema = z.object({
  ok: z.boolean(),
  provider: AiProviderSchema,
  base_url: z.string(),
  http_status: z.number().int().nullable(),
  latency_ms: z.number().int().nonnegative(),
  models: z.array(z.string()),
  message: z.string(),
  hint: z.string().nullable(),
});
export type AiProbeResult = z.infer<typeof AiProbeResultSchema>;

export const ClusterTriageRequestSchema = z.object({
  cluster_key: z.string().min(1),
});

export const ClusterTriageBriefSchema = z.object({
  cluster_key: z.string(),
  summary: z.string(),
  next_action: z.string(),
  blockers_or_risks: z.array(z.string()),
  suggested_reply: z.string().nullable(),
  model: z.string(),
  latency_ms: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});
export type ClusterTriageBrief = z.infer<typeof ClusterTriageBriefSchema>;

export const AiChatTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(4000),
});
export type AiChatTurn = z.infer<typeof AiChatTurnSchema>;

export const AiAskRequestSchema = z.object({
  question: z.string().min(2).max(600),
  history: z.array(AiChatTurnSchema).max(12).optional(),
});
export type AiAskRequest = z.infer<typeof AiAskRequestSchema>;

export const AiAskResponseSchema = z.object({
  answer: z.string(),
  cited_ids: z.array(z.string()),
  model: z.string(),
  latency_ms: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});
export type AiAskResponse = z.infer<typeof AiAskResponseSchema>;

export const RequirementMdRequestSchema = z.object({
  cluster_key: z.string().min(1),
  use_ai: z.boolean().optional(),
});
export type RequirementMdRequest = z.infer<typeof RequirementMdRequestSchema>;

export const RequirementMdResponseSchema = z.object({
  cluster_key: z.string(),
  canonical_id: z.string(),
  filename: z.string(),
  markdown: z.string().min(1),
  enhanced_by_ai: z.boolean(),
  model: z.string().nullable(),
  comments_count: z.number().int().nonnegative(),
  latency_ms: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
  warning: z.string().nullable(),
});
export type RequirementMdResponse = z.infer<typeof RequirementMdResponseSchema>;

export const PrCommentReplySchema = z.object({
  id: z.string(),
  author: z.string(),
  text: z.string(),
  created_at: z.string(),
});
export type PrCommentReply = z.infer<typeof PrCommentReplySchema>;

export const PrCommentThreadSchema = z.object({
  id: z.string(),
  author: z.string(),
  text: z.string(),
  created_at: z.string(),
  state: z.enum(['OPEN', 'RESOLVED']),
  severity: z.enum(['NORMAL', 'BLOCKER']),
  resolved: z.boolean(),
  file_path: z.string().nullable(),
  line: z.number().int().nullable(),
  line_type: z.string().nullable(),
  orphaned: z.boolean(),
  code_snippet: z.string().nullable(),
  replies: z.array(PrCommentReplySchema),
});
export type PrCommentThread = z.infer<typeof PrCommentThreadSchema>;

export const PrCommentsRequestSchema = z.object({
  cluster_key: z.string().min(1),
  canonical_key: z.string().min(1),
});
export type PrCommentsRequest = z.infer<typeof PrCommentsRequestSchema>;

export const PrCommentsResponseSchema = z.object({
  canonical_key: z.string(),
  pr_id: z.number().int().positive(),
  repo_slug: z.string(),
  project_key: z.string(),
  title: z.string(),
  url: z.string().url(),
  source_branch: z.string().nullable(),
  target_branch: z.string().nullable(),
  filename: z.string(),
  total_count: z.number().int().nonnegative(),
  open_count: z.number().int().nonnegative(),
  threads: z.array(PrCommentThreadSchema),
  markdown: z.string().min(1),
  open_only_markdown: z.string().min(1),
  fetched_at: z.string(),
});
export type PrCommentsResponse = z.infer<typeof PrCommentsResponseSchema>;

