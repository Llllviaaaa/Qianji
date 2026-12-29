import type { NavigationSnapshot, SessionServiceSnapshot } from "@qianji/client";
import { localPathKey, sameLocalPath, sessionTitlePreview } from "@qianji/protocol";

export type ProjectTask = SessionServiceSnapshot["sessions"][number];

export function taskTimestamp(session: ProjectTask): number {
  const updated = session.updatedAt ?? 0;
  if (Number.isFinite(updated) && updated > 0) return updated;
  const created = Date.parse(session.createdAt ?? "");
  return Number.isFinite(created) ? created : 0;
}

/** The catalog already omits archived sessions and subagents. Never fall back
 * to another project when a user has just opened an empty workspace. */
export function projectTasks(sessions: readonly ProjectTask[], cwd: string): ProjectTask[] {
  if (!cwd.trim()) return [];
  return sessions.filter(item => item.messageCount > 0 && item.file.trim() && !item.file.startsWith("bot-harness:")
    && sameLocalPath(item.cwd, cwd)).sort((a, b) => taskTimestamp(b) - taskTimestamp(a));
}

export type AttentionStatus = "待确认" | "任务失败" | "未完成" | "待核对";
type Notice = Pick<NavigationSnapshot["notifications"][number], "kind" | "sessionFile" | "read" | "outcome" | "cwd">;

/** Only live requests count as approvals. A newer completion or retry supersedes an old failure. */
export function projectAttention(tasks: readonly ProjectTask[], approvals: readonly string[],
  running: readonly string[], notices: readonly Notice[]) {
  const result = new Map<ProjectTask, AttentionStatus>();
  if (!tasks.length || (!approvals.length && !notices.length)) return result;
  const waiting = new Set(approvals.map(localPathKey));
  const active = new Set(running.map(localPathKey));
  const outcomes = new Map<string, Notice>();
  for (const notice of notices) {
    if (notice.kind !== "completion" || !notice.sessionFile || !sameLocalPath(notice.cwd, tasks[0]?.cwd)) continue;
    const key = localPathKey(notice.sessionFile);
    if (!outcomes.has(key)) outcomes.set(key, notice); // newest first
  }
  if (!waiting.size && !outcomes.size) return result;
  const failures = new Map<ProjectTask, AttentionStatus>();
  const labels = { error: "任务失败", "max-turns": "未完成", unknown: "待核对" } as const;
  // The project catalog is newest first. Show the longest-waiting conversations first.
  for (let i = tasks.length - 1; i >= 0; i--) {
    const task = tasks[i];
    const key = localPathKey(task.file);
    const notice = outcomes.get(key);
    if (waiting.has(key)) result.set(task, "待确认");
    else if (!active.has(key) && notice && !notice.read && notice.outcome &&
        notice.outcome !== "done" && notice.outcome !== "aborted") {
      failures.set(task, labels[notice.outcome]);
    }
  }
  for (const [task, label] of failures) result.set(task, label);
  return result;
}

// React expects the same snapshot while draft membership stays unchanged.
// Keep session metadata only, without reading draft text into the home view.
export function projectDraftSnapshot(tasks: readonly ProjectTask[], hasDraft: (key: string) => boolean) {
  let last: readonly ProjectTask[] = [];
  return () => {
    const drafts = tasks.filter(task => hasDraft(task.sessionId || task.file));
    if (last.length !== drafts.length || drafts.some((item, i) => item !== last[i])) last = drafts;
    return last;
  };
}

export function taskLabel(session: ProjectTask): string {
  const title = sessionTitlePreview(session) || "上次对话";
  const subject = session.name?.trim() ? title : title.split(/(?<=[。！？])\s+/, 1)[0] ?? title;
  return subject.length > 96 ? subject.slice(0, 95) + "…" : subject;
}

const stamp = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function taskTime(session: ProjectTask): string {
  const time = taskTimestamp(session);
  return time > 0 && Number.isFinite(new Date(time).getTime()) ? stamp.format(time) : "";
}
