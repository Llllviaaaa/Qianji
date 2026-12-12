/** Declared shapes of the session, turn and Host methods. */
import type {
  AppendResult,
  CheckpointDiffResult,
  CheckpointListResult,
  CheckpointParams,
  HostInfoResult,
  LlmCompleteParams,
  LlmCompleteResult,
  McpGetPromptParams,
  McpGetPromptResult,
  McpPromptsParams,
  McpPromptsResult,
  McpReadResourceParams,
  McpReadResourceResult,
  McpReconnectParams,
  McpResourcesParams,
  McpResourcesResult,
  McpStatusResult,
  ModelSetEffortParams,
  ModelSetParams,
  PermissionGetResult,
  PermissionSetParams,
  PlanGetResult,
  ScheduledRunInfo,
  ScheduledTaskInfo,
  ScheduleListResult,
  ScheduleRunsResult,
  SessionArchiveParams,
  SessionCreateParams,
  SessionExportParams,
  SessionExportResult,
  SessionForkParams,
  SessionGetResult,
  SessionListResult,
  SessionPromptParams,
  SessionPromptResult,
  SessionRef,
  SessionRenameParams,
  SessionResult,
  SessionRewindParams,
  SessionSearchParams,
  SessionSearchResult,
  SessionSubscribeParams,
  SessionSubscribeResult,
  UiPendingResult,
  UiRespondParams,
  UiSandboxUrlParams,
  UiSandboxUrlResult,
  UsageSummaryResult,
} from "./methods.ts";

/** A call that takes no params, or an answer that carries nothing. */
type Empty = Record<string, never>;

export interface SessionRpcMethodMap {
  "host.ping": { params: Empty; result: { pong: true } };
  "host.info": { params: Empty; result: HostInfoResult };
  "config.reload": { params: Empty; result: { reloaded: string[] } };
  "llm.complete": { params: LlmCompleteParams; result: LlmCompleteResult };
  "usage.summary": { params: Empty; result: UsageSummaryResult };

  "session.create": { params: SessionCreateParams; result: SessionResult };
  "session.list": { params: Empty; result: SessionListResult };
  "session.search": { params: SessionSearchParams; result: SessionSearchResult };
  "session.get": { params: SessionRef; result: SessionGetResult };
  "session.subscribe": { params: SessionSubscribeParams; result: SessionSubscribeResult };
  "session.unsubscribe": { params: SessionRef; result: Empty };
  "session.prompt": { params: SessionPromptParams; result: SessionPromptResult };
  "session.steer": { params: SessionPromptParams; result: SessionPromptResult };
  "session.followUp": { params: SessionPromptParams; result: SessionPromptResult };
  "session.abort": { params: SessionRef; result: Empty };
  "session.fork": { params: SessionForkParams; result: SessionResult };
  "session.rewind": { params: SessionRewindParams; result: AppendResult };
  /** No `seq` when there was nothing to compact. */
  "session.compact": { params: SessionRef; result: Partial<AppendResult> };
  "session.rename": { params: SessionRenameParams; result: AppendResult };
  "session.archive": { params: SessionArchiveParams; result: AppendResult };
  "session.delete": { params: SessionRef; result: Empty };
  "session.export": { params: SessionExportParams; result: SessionExportResult };

  "model.set": { params: ModelSetParams; result: AppendResult };
  "model.setEffort": { params: ModelSetEffortParams; result: AppendResult };
  "permission.get": { params: SessionRef; result: PermissionGetResult };
  "permission.set": { params: PermissionSetParams; result: AppendResult };
  "plan.get": { params: SessionRef; result: PlanGetResult };
  "checkpoint.list": { params: SessionRef; result: CheckpointListResult };
  "checkpoint.diff": { params: CheckpointParams & { previewPaths?: string[] }; result: CheckpointDiffResult };
  "checkpoint.restore": { params: CheckpointParams; result: CheckpointDiffResult };

  "ui.pending": { params: Empty; result: UiPendingResult };
  "ui.respond": { params: UiRespondParams; result: Empty };
  "ui.sandboxUrl": { params: UiSandboxUrlParams; result: UiSandboxUrlResult };

  "mcp.status": { params: Empty; result: McpStatusResult };
  "mcp.reconnect": { params: McpReconnectParams; result: McpStatusResult };
  "mcp.resources": { params: McpResourcesParams; result: McpResourcesResult };
  "mcp.readResource": { params: McpReadResourceParams; result: McpReadResourceResult };
  "mcp.prompts": { params: McpPromptsParams; result: McpPromptsResult };
  "mcp.getPrompt": { params: McpGetPromptParams; result: McpGetPromptResult };

  "schedule.list": { params: Empty; result: ScheduleListResult };
  /** The Host validates the draft; a task with no `id` is created. */
  "schedule.save": { params: { task: object }; result: { task: ScheduledTaskInfo } };
  "schedule.delete": { params: { id: string }; result: Empty };
  "schedule.run": { params: { id: string }; result: { run: ScheduledRunInfo } };
  "schedule.cancel": { params: { id: string }; result: Empty };
  "schedule.runs": { params: { taskId?: string; limit?: number }; result: ScheduleRunsResult };
}
