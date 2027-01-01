/**
 * Pure composer helpers, option tables, enter-key resolution, and slash-command
 * filtering for the built-in `core-composer` plugin (ADR 0023 Wave 2B).
 */
import { localPathKey, type AppSettings } from "@qianji/protocol";

export const PERMISSION_OPTIONS: ReadonlyArray<{
  readonly value: AppSettings["permissionMode"];
  readonly label: string;
  readonly description: string;
}> = [
  { value: "read-only", label: "只读", description: "可检查文件，不能修改或执行交互操作" },
  { value: "ask", label: "修改前询问", description: "写入文件和执行命令前请求确认" },
  { value: "workspace-write", label: "工作区写入", description: "可修改当前工作区，命令仍按规则确认" },
  { value: "full-access", label: "完全访问", description: "允许修改文件并执行命令，不再逐项确认" },
];

export const STREAMING_BEHAVIOR_OPTIONS: ReadonlyArray<{
  readonly value: "steer" | "followUp";
  readonly chip: string;
  readonly label: string;
  readonly description: string;
}> = [
  { value: "steer", chip: "调整", label: "调整当前任务", description: "插进正在进行的任务" },
  { value: "followUp", chip: "排队", label: "排队到下一轮", description: "等这一轮做完再发送" },
];

export const AGENT_MODE_OPTIONS: ReadonlyArray<{
  readonly value: AppSettings["agentMode"];
  readonly label: string;
  readonly description: string;
}> = [
  { value: "agent", label: "执行", description: "可以修改代码、运行命令" },
  { value: "plan", label: "计划", description: "只读梳理方案，不改文件" },
  { value: "ask", label: "问答", description: "只读回答问题，不改文件" },
];

export function buildComposerPlaceholder(options: {
  readonly disabled?: boolean;
  readonly isStreaming: boolean;
  readonly streamingBehavior: "steer" | "followUp";
  readonly variant: "task-start" | "follow-up";
  readonly requireCtrlEnter: boolean;
}): string {
  const { disabled, isStreaming, streamingBehavior, variant, requireCtrlEnter } = options;
  const idleTail = requireCtrlEnter ? "，Ctrl+Enter 发送" : "";
  const streamingTail = requireCtrlEnter ? "（Ctrl+Enter 发送）…" : "…";
  if (disabled === true) return "正在准备…";
  if (isStreaming) {
    return streamingBehavior === "steer"
      ? `补充指示，会插入正在进行的任务${streamingTail}`
      : `写下一条消息，这一轮结束后发送${streamingTail}`;
  }
  return variant === "task-start"
    ? `描述你想完成的事，输入 @ 引用文件，/ 使用指令${idleTail}`
    : `继续对话，输入 @ 引用文件${idleTail}`;
}

/** Keep labels stable when the user filters the picker. Only expand colliding folder names. */
export function workspaceNames(paths: readonly string[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const folders = new Map<string, string[]>();
  for (const path of paths) {
    const key = localPathKey(path);
    if (!key || names.has(key)) continue;
    const parts = path.trim().split(/[\\/]/).filter(Boolean);
    names.set(key, parts.pop() ?? "/");
    folders.set(key, parts);
  }
  let expanded = true;
  while (expanded) {
    const counts = new Map<string, number>();
    for (const name of names.values()) {
      const lower = name.toLowerCase();
      counts.set(lower, (counts.get(lower) ?? 0) + 1);
    }
    expanded = false;
    for (const [key, name] of names) {
      if (counts.get(name.toLowerCase()) === 1) continue;
      const parent = folders.get(key)?.pop();
      if (parent) {
        names.set(key, parent + "/" + name);
        expanded = true;
      }
    }
  }
  return names;
}

export function resolveComposerSessionKey(
  explicitKey: string | undefined,
  scopeSessionId: string | null,
  sessionFile: string | null | undefined,
): string {
  if (explicitKey !== undefined && explicitKey.trim() !== "") return explicitKey.trim();
  if (scopeSessionId !== null && scopeSessionId.trim() !== "") return scopeSessionId.trim();
  if (sessionFile !== undefined && sessionFile !== null && sessionFile.trim() !== "") return sessionFile.trim();
  return "__draft__";
}
