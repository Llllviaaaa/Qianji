/**
 * What the sidebar lists under each Bot: its main chat, then its other chats (sessions).
 * Unread tracking, the short list and the time labels live here; the rows are in
 * `BotSessionRows.tsx`.
 */
import type { BotRosterSession, BotSideThreadInfo } from "@qianji/protocol";

/** The part of a chat the sidebar reads. Both the snapshot's threads and the roster's rows have it. */
export type SessionLike = Pick<BotRosterSession, "id" | "sessionId" | "title" | "updatedAt" | "pinned" | "status" | "from"> & {
  readonly archived?: boolean;
  readonly source?: BotSideThreadInfo["source"];
};

export interface BotSessionView {
  /** Latest `updatedAt` the user has seen, per session. */
  readonly seen: Readonly<Record<string, number>>;
  /** Chats older than this count as read when they have no `seen` entry. */
  readonly since: number;
}

/** The key predates sessions; it is kept so unread state survives the upgrade. */
const SEEN_STORAGE_KEY = "qianji.bot.channelSeen";

export function createSessionView(): BotSessionView {
  try {
    const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
    const parsed = raw === null ? undefined : (JSON.parse(raw) as Partial<BotSessionView>);
    if (parsed && typeof parsed.since === "number") return { since: parsed.since, seen: parsed.seen ?? {} };
    const fresh = { since: Date.now(), seen: {} };
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  } catch {
    // No storage, or damaged content: start reading from now.
    return { since: Date.now(), seen: {} };
  }
}

export function isSessionUnread(thread: Pick<SessionLike, "sessionId" | "updatedAt">, view: BotSessionView): boolean {
  return thread.updatedAt > (view.seen[thread.sessionId] ?? view.since);
}

export function markSessionSeen(view: BotSessionView, thread: Pick<SessionLike, "sessionId" | "updatedAt">): BotSessionView {
  const seen = { ...view.seen, [thread.sessionId]: thread.updatedAt };
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify({ since: view.since, seen }));
  } catch {
    // Unread dots then reset on the next launch.
  }
  return { ...view, seen };
}

/** A quiet chat leaves the short list after this long; "show all" still lists it. */
export const SESSION_ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** The short list under the Bot on screen; other Bots show what their roster row carries (3). */
export const SESSION_LIST_LIMIT = 5;

/** Needs a look: pinned, working, or waiting for an answer. */
function needsShowing(th: SessionLike): boolean {
  return th.pinned === true || th.status === "running" || th.status === "awaiting-approval";
}

/**
 * The short list: pinned chats first, then the newest. A chat is listed while it is pinned,
 * running, waiting for approval, unread, or touched within the window. Runs of scheduled
 * tasks come often, so they are listed only when pinned, running or waiting; "show all"
 * lists every chat, archived ones last.
 */
export function buildSessionList<T extends SessionLike>(
  threads: readonly T[],
  view: BotSessionView,
  options: { readonly showAll: boolean; readonly limit?: number; readonly now?: number },
): { readonly shown: readonly T[]; readonly hidden: number } {
  const now = options.now ?? Date.now();
  const open = threads.filter((th) => th.archived !== true);
  const byPinThenRecent = (a: T, b: T) =>
    Number(b.pinned === true) - Number(a.pinned === true) || b.updatedAt - a.updatedAt;
  if (options.showAll) {
    const archived = threads.filter((th) => th.archived === true).sort((a, b) => b.updatedAt - a.updatedAt);
    return { shown: [...open.sort(byPinThenRecent), ...archived], hidden: 0 };
  }
  const active = (th: T) =>
    needsShowing(th) ||
    (th.source !== "scheduled" && (isSessionUnread(th, view) || now - th.updatedAt <= SESSION_ACTIVE_WINDOW_MS));
  const shown = open.filter(active).sort(byPinThenRecent).slice(0, options.limit ?? SESSION_LIST_LIMIT);
  // Archived chats count, so "show all" is there to restore them.
  return { shown, hidden: threads.length - shown.length };
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** The short time a sidebar row ends with: the clock today, then a day name, then the date. */
export function sidebarTimeLabel(timestamp: number, now: number = Date.now()): string {
  const at = new Date(timestamp);
  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(at)) / 86_400_000);
  if (days <= 0) return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  if (days === 1) return "昨天";
  if (days < 7) return WEEKDAYS[at.getDay()] ?? "";
  return `${at.getMonth() + 1}-${at.getDate()}`;
}
