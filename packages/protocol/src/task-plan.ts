/**
 * The task plan an agent keeps through `update_plan`, or through the todo tools
 * of other agents. Every view reads plan changes through here.
 */
import type { PlanItemStatus } from "./methods.ts";
import { normalizedToolName, type ReadableMessage, type ReadableToolCall } from "./tool-calls.ts";
import { isRecord } from "./utils.ts";

export interface TaskPlanStep {
  id: string;
  text: string;
  status: PlanItemStatus;
}

export interface TaskPlanSummary {
  explanation: string;
  steps: TaskPlanStep[];
  completed: number;
}

export type TaskPlanChange = { kind: "set"; plan: TaskPlanSummary } | { kind: "clear" };

const PLAN_TOOLS = new Set(["update_plan", "plan_update", "todo_write", "todowrite", "task_plan"]);
const LIST_KEYS = ["items", "plan", "todos", "steps"] as const;
const TEXT_KEYS = ["text", "step", "content", "title"] as const;
const STATUS_SPELLINGS: ReadonlyMap<unknown, PlanItemStatus> = new Map<unknown, PlanItemStatus>([
  ["pending", "pending"],
  ["in_progress", "in_progress"],
  ["in-progress", "in_progress"],
  ["running", "in_progress"],
  ["completed", "completed"],
  ["done", "completed"],
]);

function readStep(value: unknown, index: number): TaskPlanStep[] {
  if (!isRecord(value)) return [];
  const text = TEXT_KEYS.map((key) => value[key]).find((entry) => typeof entry === "string" && entry.trim() !== "");
  if (typeof text !== "string") return [];
  // A step is never hidden for its status: other agents' todo tools omit it or use their own words.
  const status = STATUS_SPELLINGS.get(value.status) ?? "pending";
  const id = typeof value.id === "string" && value.id.trim() ? value.id.trim() : `step-${index + 1}`;
  return [{ id, text: text.trim(), status }];
}

/** What a tool call does to the plan; `null` when it is not a usable plan call. */
export function readPlanChange(call: ReadableToolCall): TaskPlanChange | null {
  if (!PLAN_TOOLS.has(normalizedToolName(call.name)) || call.isError) return null;
  const details = isRecord(call.details) ? call.details : {};
  const confirmed = Array.isArray(details.items) ? details.items : undefined;
  const requested = LIST_KEYS.map((key) => call.args[key]).find((value) => Array.isArray(value));
  const items = confirmed ?? requested;
  if (!Array.isArray(items)) return null;
  if (items.length === 0) {
    // Partial streaming JSON `{"items":[` transiently parses as `[]`; only clear once settled or confirmed by details.
    return !call.running || confirmed ? { kind: "clear" } : null;
  }
  const steps = items.flatMap(readStep);
  if (steps.length === 0) return null;
  const explanation = [details.explanation, call.args.explanation].find((value) => typeof value === "string");
  return {
    kind: "set",
    plan: {
      explanation: typeof explanation === "string" ? explanation.trim() : "",
      steps,
      completed: steps.filter((step) => step.status === "completed").length,
    },
  };
}

/** What a message does to the plan: the user's `/plan clear`, or its last plan call. */
export function planChangeOfMessage(message: ReadableMessage): TaskPlanChange | null {
  if (message.role === "user") return /^\/plan\s+clear$/i.test(message.content.trim()) ? { kind: "clear" } : null;
  const calls = message.toolCalls ?? [];
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index];
    const change = call ? readPlanChange(call) : null;
    if (change) return change;
  }
  return null;
}

/** The plan in force at the end of the conversation. */
export function latestTaskPlan(messages: readonly ReadableMessage[]): TaskPlanSummary | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const change = message ? planChangeOfMessage(message) : null;
    if (change) return change.kind === "set" ? change.plan : null;
  }
  return null;
}

/** The step a plan is on: the first in progress, else the first pending, else the last. */
export function currentPlanStepIndex(plan: Pick<TaskPlanSummary, "steps">): number {
  const active = plan.steps.findIndex((step) => step.status === "in_progress");
  if (active >= 0) return active;
  const pending = plan.steps.findIndex((step) => step.status === "pending");
  return pending >= 0 ? pending : plan.steps.length - 1;
}
