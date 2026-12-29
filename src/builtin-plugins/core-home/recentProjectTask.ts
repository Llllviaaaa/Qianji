import type { SessionServiceSnapshot } from "@qianji/client";
import { sameLocalPath, sessionTitlePreview } from "@qianji/protocol";

type Session = SessionServiceSnapshot["sessions"][number];

export function taskTimestamp(session: Session): number {
  const updated = session.updatedAt ?? 0;
  if (Number.isFinite(updated) && updated > 0) return updated;
  const created = Date.parse(session.createdAt ?? "");
  return Number.isFinite(created) ? created : 0;
}

/** The catalog already omits archived sessions and subagents. Never fall back
 * to another project when a user has just opened an empty workspace. */
export function recentProjectTask(sessions: readonly Session[], cwd: string, include?: (session: Session) => boolean): Session | undefined {
  if (!cwd.trim()) return;
  let latest: Session | undefined;
  let time = -1;
  for (const session of sessions) {
    if (session.messageCount <= 0 || !session.file.trim() || session.file.startsWith("bot-harness:")
      || !sameLocalPath(session.cwd, cwd) || (include && !include(session))) continue;
    const stamp = taskTimestamp(session);
    if (stamp > time) {
      latest = session;
      time = stamp;
    }
  }
  return latest;
}

export function taskLabel(session: Session): string {
  const title = sessionTitlePreview(session) || "上次对话";
  const subject = session.name?.trim() ? title : title.split(/(?<=[。！？])\s+/, 1)[0] ?? title;
  return subject.length > 96 ? subject.slice(0, 95) + "…" : subject;
}

const stamp = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function taskTime(session: Session): string {
  const time = taskTimestamp(session);
  return time > 0 && Number.isFinite(new Date(time).getTime()) ? stamp.format(time) : "";
}
