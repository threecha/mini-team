export type IssueStatus = "open" | "in-progress" | "blocked" | "review" | "closed";

export type IssueType = "feature" | "bug" | "refactor" | "task" | "epic";

export type AgentRunStatus =
  | "created"
  | "context_preparing"
  | "lease_acquired"
  | "running"
  | "waiting_user"
  | "waiting_tool"
  | "waiting_dependency"
  | "checkpointing"
  | "completed"
  | "blocked"
  | "failed"
  | "cancelled"
  | "expired";

export interface IssueFrontmatter {
  id: string;
  title: string;
  status: IssueStatus | "epic";
  type: IssueType;
  project?: string;
  repo?: string;
  branch?: string;
  priority?: string;
  created_at: string;
  updated_at: string;
  parent?: string;
  children?: string[];
  lease_holder?: string;
  lease_run_id?: string;
  lease_expires_at?: string;
}

export interface ParsedMarkdown<T extends Record<string, unknown> = Record<string, unknown>> {
  frontmatter: T;
  body: string;
}

export interface IssueRecord {
  path: string;
  frontmatter: IssueFrontmatter;
  body: string;
}

export interface ProjectConfig {
  key: string;
  name?: string;
  repo?: string;
  remote?: string;
  branch_prefix?: string;
  default_base_branch?: string;
  read_first?: string[];
  verify?: Record<string, string>;
  commit_style?: "conventional" | "freeform";
  forbidden_commit_terms?: string[];
  required_acceptance_roles?: string[];
  required_delivery_review_roles?: string[];
  acceptance_pass_phrase?: string;
  require_acceptance_before_checkpoint?: boolean;
  require_verification_before_commit?: boolean;
}

export interface AgentRun {
  run_id: string;
  issue_id: string;
  role: string;
  status: AgentRunStatus;
  machine: string;
  project?: string;
  parent_run?: string;
  context_pack?: string;
  input_refs: string[];
  output_refs: string[];
  started_at: string;
  ended_at?: string;
  summary?: string;
}
