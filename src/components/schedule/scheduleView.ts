import { sameLocalPath } from "@qianji/protocol";
import type { ScheduledPermissionMode, ScheduledRunRecord, ScheduledTask } from "../../types";

export function isDefaultWorkspace(path: string, defaultWorkspace?: string): boolean {
  return Boolean(defaultWorkspace?.trim() && sameLocalPath(path, defaultWorkspace));
}

export function workspaceName(path: string, defaultWorkspace?: string): string {
  if (isDefaultWorkspace(path, defaultWorkspace)) return "默认工作区";
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export function runStatusLabel(status: ScheduledRunRecord["status"] | ScheduledTask["lastStatus"]): string {
  if (status === "running") return "运行中";
  if (status === "success") return "成功";
  if (status === "error") return "失败";
  if (status === "interrupted") return "已中断";
  if (status === "cancelled") return "已取消";
  if (status === "timed-out") return "已超时";
  return "未运行";
}

export function permissionLabel(mode: ScheduledPermissionMode): string {
  if (mode === "read-only") return "只读";
  if (mode === "workspace-write") return "工作区写入";
  return "先询问";
}

const runTime = new Intl.DateTimeFormat([], {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export function formatRunTime(timestamp: number): string {
  return Number.isFinite(timestamp) ? runTime.format(timestamp) : "时间未知";
}

export function formatDuration(duration?: number | null): string {
  if (duration == null) return "进行中";
  if (duration < 1_000) return "不到 1 秒";
  const seconds = Math.round(duration / 1_000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

export function needsAttention(status: ScheduledTask["lastStatus"]): boolean {
  return status === "error" || status === "timed-out" || status === "interrupted";
}

function copyName(name: string, tasks: readonly ScheduledTask[]): string {
  const taken = new Set([name, ...tasks.map(task => task.name)]);
  const stem = name.replace(/（副本(?: \d+)?）$/u, "").trim() || name;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "（副本）" : `（副本 ${n}）`;
    // The Host limits names to 200 UTF-16 code units. Do not cut an emoji in half.
    const next = stem.slice(0, 200 - suffix.length).replace(/[\uD800-\uDBFF]$/u, "") + suffix;
    if (!taken.has(next)) return next;
  }
}

export function duplicateTask(task: ScheduledTask, tasks: readonly ScheduledTask[] = []): ScheduledTask {
  return {
    ...task,
    id: "",
    name: copyName(task.name, tasks),
    enabled: false,
    permissionMode: "read-only",
    lastStatus: "",
    lastMessage: "",
    lastRunAt: null,
    nextRunAt: null,
    runAt: null,
  };
}
