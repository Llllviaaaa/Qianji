/** Host RPC parameters and results (ADR 0002). The host validates parameters at runtime. */
import type { ScheduleOwner } from "./bot-roster.ts";
import type { TaskPlanStep } from "./task-plan.ts";
export interface HostInfoResult {
  version: string;
  protocolVersion: string;
  startedAt: string;
}

/** A configured model provider, without its secret. */
export interface ProviderSummary {
  id: string;
  name: string;
  /** The adapter's wire protocol: `openai-compat`, `openai-responses`, `anthropic`, or `gemini`. */
  api: string;
  baseUrl: string;
  /**
   * Where the key comes from, for display: "environment variable X", "secret
   * store", ... Not named like a key, so log redaction and secret scanning
   * leave the description alone.
   */
  keySource: string;
}

export interface ProviderListResult {
  providers: ProviderSummary[];
}

export interface ModelListParams {
  provider: string;
}

export interface ModelPricingInfo {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface ModelSummary {
  id: string;
  name?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  reasoning?: boolean;
  thinkingLevel?: string;
  thinkingLevels?: string[];
  input?: Array<"text" | "image">;
  cost?: ModelPricingInfo;
}

export interface ModelListResult {
  models: ModelSummary[];
}

// Sessions (ADR 0004, 0008). Event payloads are typed loosely here: clients
// must ignore event and delta types they do not know (ADR 0002).

/** User message content: plain text, or text and image blocks. */
export type PromptContent =
  | string
  | Array<{ type: "text"; text: string; meta?: boolean } | { type: "image"; mimeType: string; data: string }>;

export interface ModelChoice {
  provider: string;
  model: string;
}

export type EffortLevel = string;

export interface TokenUsage {
  /** Input tokens not served from the provider's cache. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Thinking / reasoning tokens (already included in `outputTokens`), when reported. */
  reasoningTokens?: number;
}

export interface SessionInfo {
  id: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  title?: string;
  /** The first user message's text, clipped; a list's label until there is a title. */
  firstMessage?: string;
  archived: boolean;
  lastSeq: number;
  messageCount: number;
  /** Tokens of every model call in the session, rewound ones included. */
  usage: TokenUsage;
  /** Estimated USD cost of the session based on local pricing, when non-zero. */
  estimatedCostUsd?: number;
  forkedFrom?: { sessionId: string; seq: number };
  parent?: { sessionId: string; callId: string };
  /** A side chat of `forkedFrom.sessionId`; session lists leave it out. */
  side?: true;
}

/** One persisted event, as stored in the session log. */
export interface PersistedEvent {
  seq: number;
  ts: string;
  type: string;
  data: unknown;
}

/** Live, unpersisted progress such as a streamed chunk. */
export interface LiveDelta {
  type: string;
  [key: string]: unknown;
}

export interface AgentStatusInfo {
  running: boolean;
  /** Chunks of the model call in progress, in order. */
  streaming: unknown[];
  runningTools: Array<{ callId: string; name: string }>;
  queue: { steer: number; followUp: number };
}

export interface SessionCreateParams {
  /** Absolute path of an existing directory. */
  cwd: string;
  /** Defaults to the providers file's `defaultModel`. */
  model?: ModelChoice;
  effort?: EffortLevel;
}

export interface SessionResult {
  session: SessionInfo;
}

export interface SessionListResult {
  sessions: SessionInfo[];
}

export interface SessionRef {
  sessionId: string;
}

export interface SessionGetResult {
  session: SessionInfo;
  model?: ModelChoice;
  effort?: EffortLevel;
  status: AgentStatusInfo;
}

export interface SessionSubscribeParams extends SessionRef {
  /** Replay persisted events after this seq (default 0: all of them). */
  afterSeq?: number;
}

/**
 * What a subscriber needs to catch up. Notifications for this session follow;
 * one may arrive before this response, so clients apply events by `seq` and
 * deltas by `liveSeq`, ignoring what they already have.
 */
export interface SessionSubscribeResult {
  events: PersistedEvent[];
  status: AgentStatusInfo;
  /** The latest live seq; deltas with a higher one are new. */
  liveSeq: number;
}

export interface SessionPromptParams extends SessionRef {
  content: PromptContent;
}

export interface SessionPromptResult {
  /** Seq of the appended user event; absent when the message was queued. */
  seq?: number;
}

export interface SessionForkParams extends SessionRef {
  /** Copy the current branch up to this seq (default: all of it). */
  seq?: number;
  side?: boolean; // A side chat: allowed while the source runs.
}

export interface SessionRewindParams extends SessionRef {
  toSeq: number;
  reason?: string;
  /** Optional concise summary of what was tried/learned on the dropped branch (> toSeq). */
  branchSummary?: string;
  /** When true and `branchSummary` is omitted, summarize dropped events via the session's model before rewinding. */
  summarizeDropped?: boolean;
}

export interface SessionRenameParams extends SessionRef {
  title: string;
}

export interface SessionArchiveParams extends SessionRef {
  archived?: boolean;
}

export interface SessionSearchParams {
  query: string;
  cwd?: string;
  includeArchived?: boolean;
  /** Return only archived sessions, before applying the result limit. Overrides includeArchived. */
  archivedOnly?: boolean;
  limit?: number;
}

export interface SessionSearchHit {
  session: SessionInfo;
  snippet: string;
}

export interface SessionSearchResult {
  hits: SessionSearchHit[];
}

export interface ModelSetParams extends SessionRef, ModelChoice {}

export interface ModelSetEffortParams extends SessionRef {
  effort: EffortLevel;
}

/** Result of methods that append one event. */
export interface AppendResult {
  seq: number;
}

/** Notification `session/event`. */
export interface SessionEventNotification {
  sessionId: string;
  seq: number;
  event: PersistedEvent;
}

/** Notification `session/delta`. */
export interface SessionDeltaNotification {
  sessionId: string;
  liveSeq: number;
  delta: LiveDelta;
}

// Host-to-user requests (ADR 0002, 0009).

/** Notification `ui/request`. `notify` needs no answer and has no `requestId`. */
export type UiRequestNotification = { requestId?: string; sessionId?: string } & (
  | { kind: "confirm"; title: string; message: string }
  | { kind: "select"; title: string; options: string[] }
  | { kind: "input"; title: string; placeholder?: string }
  | { kind: "notify"; message: string; level: NotifyLevel }
);

/** Params of `ui.respond`: `true`/`false` for confirm, an option for select, text for input. */
export interface UiRespondParams {
  requestId: string;
  value: unknown;
}

export interface UiPendingResult {
  requests: UiRequestNotification[];
}

export interface UiSandboxUrlParams {
  html: string;
}

export interface UiSandboxUrlResult {
  url: string | null;
}

// Feature plugins (ADR 0009).

export type PermissionModeName = "read-only" | "ask" | "workspace-write" | "full-access";
/** Unattended runs never get full access: nobody is there to watch. */
export type UnattendedPermission = Exclude<PermissionModeName, "full-access">;
export type NotifyLevel = "info" | "warning" | "error";
export type PlanItemStatus = "pending" | "in_progress" | "completed";
export type AgentModeName = "agent" | "plan" | "ask";
export const PERMISSION_MODES: readonly PermissionModeName[] = ["read-only", "ask", "workspace-write", "full-access"];
export const UNATTENDED_PERMISSIONS: readonly UnattendedPermission[] = ["read-only", "ask", "workspace-write"];
export const AGENT_MODES: readonly AgentModeName[] = ["agent", "plan", "ask"];

export interface PermissionGetResult {
  permission: PermissionModeName;
  agentMode: AgentModeName;
  /** What tool calls are judged by: read-only unless the agent mode is `agent`. */
  effective: PermissionModeName;
}

export interface PermissionSetParams extends SessionRef {
  permission?: PermissionModeName;
  agentMode?: AgentModeName;
}

export interface PlanInfo {
  explanation: string;
  items: TaskPlanStep[];
}

export interface PlanGetResult {
  plan: PlanInfo;
}

export interface CheckpointListResult {
  checkpoints: Array<{ userSeq: number; root: string; createdAt: string }>;
}

export interface CheckpointParams extends SessionRef {
  /** The user message whose run the checkpoint precedes. */
  userSeq: number;
}

export interface CheckpointDiffResult {
  changed: boolean;
  files: string[];
  indexChanged: boolean;
  /** Present only for an explicit, path-scoped preview with an unchanged index. */
  preview?: { root: string; diff: string };
}

export interface McpServerStatus {
  id: string;
  name: string;
  transport: "stdio" | "http";
  connected: boolean;
  toolCount: number;
  protocolVersion?: string;
  resources: boolean;
  prompts: boolean;
  error?: string;
}

export interface McpStatusResult {
  servers: McpServerStatus[];
}

export interface McpReconnectParams {
  /** Reconnect one configured server by `id`, or all enabled servers when omitted. */
  serverId?: string;
}

export interface McpResourcesParams {
  serverId?: string;
}

export interface McpResourceInfo {
  serverId: string;
  serverName: string;
  uri: string;
  name?: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourcesResult {
  resources: McpResourceInfo[];
}

export interface McpReadResourceParams {
  serverId: string;
  uri: string;
}

export interface McpReadResourceResult {
  serverId: string;
  uri: string;
  text: string;
}

export interface McpPromptsParams {
  serverId?: string;
}

export interface McpPromptInfo {
  serverId: string;
  serverName: string;
  name: string;
  title?: string;
  description?: string;
  arguments?: Array<{ name: string; description?: string; required?: boolean }>;
}

export interface McpPromptsResult {
  prompts: McpPromptInfo[];
}

export interface McpGetPromptParams {
  serverId: string;
  name: string;
  arguments?: Record<string, string>;
}

export interface McpGetPromptResult {
  serverId: string;
  name: string;
  markdown: string;
}

/** Notification `mcp/changed`. */
export interface McpChangedNotification {
  servers: McpServerStatus[];
}

/** Token totals and local estimated USD cost over every session. */
export interface UsageSummaryResult {
  sessions: number;
  messages: number;
  usage: TokenUsage;
  totalCostUsd?: number;
}

/** `llm.complete`: one model call without tools or a session. Without `provider` and `model` it uses the default model. */
export interface LlmCompleteParams {
  prompt: string;
  system?: string;
  provider?: string;
  model?: string;
}

export interface LlmCompleteResult {
  text: string;
  model: ModelChoice;
}

// Scheduled tasks (ADR 0011).

export type Frequency = "interval" | "hourly" | "daily" | "weekdays" | "weekly" | "once";
export const FREQUENCIES: readonly Frequency[] = ["interval", "hourly", "daily", "weekdays", "weekly", "once"];
export type ScheduledRunStatus = "running" | "success" | "error" | "cancelled" | "timed-out" | "interrupted";

export interface ScheduledTaskInfo extends ScheduleOwner {
  id: string;
  name: string;
  prompt: string;
  cwd: string;
  frequency: Frequency;
  intervalMinutes?: number;
  runAt?: number;
  hour: number;
  minute: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  permissionMode: UnattendedPermission;
  timeoutMinutes?: number;
  model?: ModelChoice;
  enabled: boolean;
  lastRunAt?: number;
  nextRunAt?: number;
  lastStatus: string;
  lastMessage: string;
  running: boolean;
}

export interface ScheduledRunInfo extends ScheduleOwner {
  id: string;
  taskId: string;
  taskName: string;
  cwd?: string;
  trigger: "scheduled" | "manual";
  status: ScheduledRunStatus;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  sessionId?: string;
  output: string;
}

export interface ScheduleListResult {
  tasks: ScheduledTaskInfo[];
}

export interface ScheduleRunsResult {
  runs: ScheduledRunInfo[];
}

/** Notification `schedule/task`; `schedule/run` carries a `ScheduledRunInfo`. */
export type ScheduleTaskNotification = { id: string; task: Omit<ScheduledTaskInfo, "running"> } | { id: string; deleted: true };

export interface SessionExportParams extends SessionRef {
  /** Absolute path of the Markdown file to write. */
  destination: string;
}

export interface SessionExportResult {
  path: string;
}

export * from "./plugin-methods.ts";
export * from "./feature-methods.ts";

/** The HTTP API a model provider speaks. */
export type ProviderWireApi = "openai-compat" | "openai-responses" | "anthropic" | "gemini";
export type ProviderKeySource = "none" | "stored" | "environment";

/** How the user answered a permission request. */
export type PermissionDecisionKind = "allow_once" | "allow_session" | "allow_always" | "deny";
export type PermissionRiskLevel = "low" | "medium" | "high";
