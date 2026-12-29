import type { SessionServiceSnapshot } from "@qianji/client";
import { sameLocalPath, sessionTitlePreview } from "@qianji/protocol";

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
