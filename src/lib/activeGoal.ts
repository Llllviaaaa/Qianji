import { normalizedToolName } from "@qianji/protocol";
import { firstStringArg } from "./toolArgs";

export type GoalToolKind = "create" | "get" | "update";

export function goalToolKind(name: string): GoalToolKind | null {
  switch (normalizedToolName(name)) {
    case "create_goal": return "create";
    case "get_goal": return "get";
    case "update_goal": return "update";
    default: return null;
  }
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
