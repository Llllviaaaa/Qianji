import type { SubagentRole, SubagentStatus } from "@qianji/protocol";
import { isRecord } from "@qianji/protocol";
import type { UiMessage, UiToolCall } from "../types";

export {
  currentPlanStepIndex,
  deriveLiveTaskPlan,
  deriveTaskPlan,
  deriveTurnPlans,
  deriveTurnPlanState,
  findLatestTurnPlanMessageId,
  planFromToolCall,
  type TaskPlanStatus,
  type TaskPlanStep,
  type TaskPlanSummary,
  type TurnPlanState,
} from "./taskPlan";

export type { SubagentStatus };

export interface SubagentActivity {
  id: string;
  label: string;
  role: SubagentRole;
  task: string;
  permission: "read-only" | "workspace-write";
  status: SubagentStatus;
  output?: string;
  error?: string;
  durationMs?: number;
}

function subagentRole(value: unknown): SubagentActivity["role"] {
  return value === "planner" || value === "reviewer" || value === "worker" ? value : "explorer";
}

function subagentStatus(value: unknown): SubagentStatus | null {
  return value === "queued" || value === "running" || value === "completed" || value === "failed"
    ? value
    : value === "pending" ? "queued" : null;
}

function delegatedTasks(call: UiToolCall): Array<Omit<SubagentActivity, "id" | "status">> {
  const batchTasks: unknown[] | null = Array.isArray(call.args.tasks) ? call.args.tasks : null;
  const rawTasks: unknown[] = batchTasks
    ? batchTasks
    : typeof call.args.task === "string"
      ? [{ label: call.args.role || "subagent", role: call.args.role || "explorer", task: call.args.task }]
      : [];
  const permission = call.args.permission === "workspace-write" ? "workspace-write" : "read-only";

  return rawTasks.flatMap((value, index) => {
    if (!isRecord(value)) return [];
    const text = typeof value.task === "string" ? value.task.trim() : "";
    if (!text) return [];
    const role = subagentRole(value.role);
    const label = typeof value.label === "string" && value.label.trim()
      ? value.label.trim()
      : `${role}-${index + 1}`;
    return [{ label, role, task: text, permission }];
  });
}

/** Derive actual child-agent tasks from delegate_task calls only. */
export function deriveSubagentActivities(messages: UiMessage[]): SubagentActivity[] {
  const activities: SubagentActivity[] = [];
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) {
      if (call.name.toLowerCase() !== "delegate_task") continue;
      const inputs = delegatedTasks(call);
      const progress = Array.isArray(call.details?.tasks) ? call.details.tasks : [];
      const results = Array.isArray(call.details?.results) ? call.details.results : [];
      const legacyCompleted = typeof call.details?.completed === "number"
        ? Math.max(0, Math.floor(call.details.completed))
        : 0;

      inputs.forEach((input, index) => {
        const progressRaw: unknown = progress[index];
        const resultRaw: unknown = results[index];
        const progressItem = isRecord(progressRaw) ? progressRaw : null;
        const resultItem = isRecord(resultRaw) ? resultRaw : null;
        const detail = progressItem ?? resultItem;
        const role = subagentRole(detail?.role ?? input.role);
        const label = typeof detail?.label === "string" && detail.label.trim() ? detail.label.trim() : input.label;
        const task = typeof detail?.task === "string" && detail.task.trim() ? detail.task.trim() : input.task;
        const explicitStatus = subagentStatus(progressItem?.status);
        const status = explicitStatus
          ?? (resultItem ? (resultItem.ok === true ? "completed" : "failed") : null)
          ?? (call.running ? (index < legacyCompleted ? "completed" : "running") : null)
          ?? (call.finishedAt || call.result !== undefined || call.isError !== undefined
            ? (call.isError ? "failed" : "completed")
            : "queued");
        activities.push({
          id: `${call.id}:${index}`,
          label,
          role,
          task,
          permission: detail?.permission === "workspace-write" ? "workspace-write" : input.permission,
          status,
          output: typeof resultItem?.output === "string" && resultItem.output.trim() ? resultItem.output.trim() : undefined,
          error: typeof resultItem?.error === "string" && resultItem.error.trim() ? resultItem.error.trim() : undefined,
          durationMs: call.startedAt && call.finishedAt ? Math.max(0, call.finishedAt - call.startedAt) : undefined,
        });
      });
    }
  }
  return activities;
}
