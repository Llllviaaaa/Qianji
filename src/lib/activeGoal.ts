import type { UiMessage, UiToolCall } from "../types";
import { normalizedToolName } from "@qianji/protocol";
import { firstStringArg } from "./toolArgs";

export type GoalToolKind = "create" | "get" | "update";

export interface ActiveGoal {
  id: string;
  objective: string;
  status: "creating" | "active" | "blocked";
  startedAt: number;
  tokenBudget?: number;
}

export function goalToolKind(name: string): GoalToolKind | null {
  switch (normalizedToolName(name)) {
    case "create_goal": return "create";
    case "get_goal": return "get";
    case "update_goal": return "update";
    default: return null;
  }
}

export function isGoalToolCall(call: Pick<UiToolCall, "name">): boolean {
  return goalToolKind(call.name) !== null;
}

function numberArg(call: UiToolCall, key: string): number | undefined {
  const value = call.args[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function goalMilestoneCopy(
  normalized: string,
  args: Record<string, unknown>,
): { title: string; detail?: string } | null {
  if (normalized === "create_goal") {
    return { title: "设定长程目标", detail: firstStringArg(args, ["objective", "goal"]) };
  }
  if (normalized !== "update_goal") return null;
  const action = firstStringArg(args, ["action"])?.toLowerCase();
  const status = firstStringArg(args, ["status"])?.toLowerCase();
  const effective = action ?? status;
  const notes = firstStringArg(args, ["notes"]);
  const blockedReason = firstStringArg(args, ["blocked_reason", "blockedReason"]);
  const objective = firstStringArg(args, ["objective"]);
  if (effective === "complete") return { title: "目标已达成", detail: notes };
  if (effective === "blocked") return { title: "目标受阻", detail: blockedReason ?? notes };
  if (effective === "pause") return { title: "暂停目标", detail: notes };
  if (effective === "resume") return { title: "恢复目标", detail: notes };
  if (effective === "edit") return { title: "修订目标", detail: objective ?? notes };
  return { title: "更新目标进展", detail: notes ?? effective };
}

export function deriveActiveGoal(messages: UiMessage[]): ActiveGoal | null {
  let terminalStatus: ActiveGoal["status"] | null = null;

  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex];
    const toolCalls = message.toolCalls ?? [];
    for (let callIndex = toolCalls.length - 1; callIndex >= 0; callIndex -= 1) {
      const call = toolCalls[callIndex];
      const kind = goalToolKind(call.name);
      if (!kind || call.isError) continue;

      if (kind === "create") {
        return {
          id: call.id,
          objective: firstStringArg(call.args, ["objective", "goal"]) ?? "正在创建目标",
          status: terminalStatus ?? (call.running ? "creating" : "active"),
          startedAt: call.startedAt ?? message.timestamp ?? call.finishedAt ?? 0,
          tokenBudget: numberArg(call, "token_budget") ?? numberArg(call, "tokenBudget"),
        };
      }

      if (kind !== "update") continue;
      const action = firstStringArg(call.args, ["action"])?.toLowerCase();
      const status = action ?? firstStringArg(call.args, ["status"])?.toLowerCase();
      if (status === "complete" && !call.running) {
        return null;
      } else if (status === "blocked" && !call.running) {
        terminalStatus = "blocked";
      }
    }
  }

  return null;
}
