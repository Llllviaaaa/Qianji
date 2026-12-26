import { CONTINUATION_NAMESPACE, currentBranch, hasVisibleProse, type Session } from "@qianji/session";
import type { RecoveryItem, StopReason } from "./shared.ts";

export const READ_TOOLS = ["read", "ls", "grep", "find"] as const;
export interface Ticket {
  sessionId: string;
  runId: string;
  startSeq: number;
  started: number;
  folder: string;
  model: string;
  outcome: StopReason;
  allowAuto: boolean;
}

export function describeRun(session: Session, ticket: Ticket, isSafe: (name: string) => boolean): RecoveryItem | null {
  if (session.header.parent || session.header.side || session.id !== ticket.sessionId) return null;
  const branch = currentBranch(session.events);
  const start = branch.findIndex((e) => e.seq === ticket.startSeq && e.type === "user");
  if (start < 0 || session.summary().archived) return null;
  const run = branch.slice(start);
  const last = run.findLast((e) => e.type === "assistant" || e.type === "user" || e.type === "tool-call" || e.type === "tool-result"
    || (e.type === "custom" && e.data.ns === CONTINUATION_NAMESPACE));
  // A crash between final output and cleanup must not restart a finished run.
  if (last?.type === "assistant" && (last.data.stop === "aborted" ||
    ((last.data.stop === "stop" || last.data.stop === "refusal") &&
      last.data.content.some((b) => b.type === "text" && hasVisibleProse(b.text)) &&
      !last.data.content.some((b) => b.type === "tool-call")))) return null;
  const summary = session.summary();
  const prompt = branch.findLast((e) => e.type === "user" &&
    e.data.content.some((b) => b.type === "text" && !b.meta && b.text.trim()));
  const objective = prompt?.type === "user"
    ? prompt.data.content.flatMap((b) => b.type === "text" && !b.meta ? [b.text] : []).join(" ").trim()
    : "";
  const steps: RecoveryItem["steps"] = [];
  const waiting = new Map<string, number>();
  let writesPossible = false;
  for (const event of run) {
    if (event.type === "tool-call") {
      const { name, callId } = event.data;
      if (!isSafe(name)) writesPossible = true;
      waiting.set(callId, steps.length);
      steps.push({ name, status: "unknown", seq: event.seq });
    } else if (event.type === "tool-result") {
      const idx = waiting.get(event.data.callId);
      const step = idx === undefined ? undefined : steps[idx];
      if (step && step.name === event.data.name) {
        step.status = event.data.isError ? "failed" : "ok";
        waiting.delete(event.data.callId);
      }
    }
  }
  return {
    sessionId: session.id, runId: ticket.runId, version: session.lastSeq, started: ticket.started,
    cwd: session.header.cwd, title: (summary.title || summary.firstMessage || "未命名任务").slice(0, 120),
    objective: objective.slice(0, 360), outcome: ticket.outcome, writesPossible,
    completed: steps.filter((item) => item.status === "ok").length,
    failed: steps.filter((item) => item.status === "failed").length,
    unknown: steps.filter((item) => item.status === "unknown").length,
    steps: steps.slice(-20),
  };
}

export function recoveryPrompt(item: RecoveryItem): string {
  return [
    "上次任务中断。请沿用原任务和已保存的结果，只使用本地只读工具核实现状，继续完成可读的部分。",
    `工具记录：${item.completed} 个已返回成功，${item.failed} 个失败，${item.unknown} 个结果未知。`,
    "已完成的操作不要重复。不要重放结果未知的调用，不要执行写入、提交、外发或修改授权。",
    "遇到需要修改的步骤，先列出证据、当前状态和接下来的建议，等待用户决定。",
  ].join("\n");
}
