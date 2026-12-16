/**
 * Channel list model: view state, sectioning, sorting and unread tracking for
 * the Bot sidebar. A channel is a long-lived topic; a session is a one-off chat listed
 * beside the channels while it is active (see `BotSideThreadKind`).
 */
import type { BotSideGroup, BotSideThreadInfo } from "@qianji/protocol";

export type ChannelSort = "recent" | "name";

export interface BotChannelView {
  readonly sort: ChannelSort;
  readonly unreadOnly: boolean;
  readonly showArchived: boolean;
  /** Group keys whose open state differs from the default. */
  readonly toggledGroups: readonly string[];
  /** Latest `updatedAt` the user has seen, per session. */
  readonly seen: Readonly<Record<string, number>>;
  /** Chats older than this count as read when they have no `seen` entry. */
  readonly since: number;
}

export const SCHEDULED_GROUP_KEY = "scheduled";

const SEEN_STORAGE_KEY = "qianji.bot.channelSeen";

function readSeen(): Pick<BotChannelView, "seen" | "since"> {
  try {
    const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
    const parsed = raw === null ? undefined : (JSON.parse(raw) as Partial<BotChannelView>);
    if (parsed && typeof parsed.since === "number") return { since: parsed.since, seen: parsed.seen ?? {} };
    const fresh = { since: Date.now(), seen: {} };
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  } catch {
    // No storage, or damaged content: start reading from now.
    return { since: Date.now(), seen: {} };
  }
}

export function createChannelView(): BotChannelView {
  return { sort: "recent", unreadOnly: false, showArchived: false, toggledGroups: [], ...readSeen() };
}

export function isChannelUnread(thread: BotSideThreadInfo, view: BotChannelView): boolean {
  return thread.updatedAt > (view.seen[thread.sessionId] ?? view.since);
}

export function markChannelSeen(view: BotChannelView, thread: BotSideThreadInfo): BotChannelView {
  const seen = { ...view.seen, [thread.sessionId]: thread.updatedAt };
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify({ since: view.since, seen }));
  } catch {
    // Unread dots then reset on the next launch.
  }
  return { ...view, seen };
}

export function toggleGroup(view: BotChannelView, key: string): BotChannelView {
  const toggledGroups = view.toggledGroups.includes(key)
    ? view.toggledGroups.filter((item) => item !== key)
    : [...view.toggledGroups, key];
  return { ...view, toggledGroups };
}

/** The scheduled-run group starts closed; every other group starts open. */
export function isGroupOpen(view: BotChannelView, key: string): boolean {
  return (key === SCHEDULED_GROUP_KEY) === view.toggledGroups.includes(key);
}

/** A missing `kind` is a channel, so state written before sessions existed keeps working. */
export function isSessionThread(thread: BotSideThreadInfo): boolean {
  return thread.kind === "session";
}

/** A quiet session leaves the sidebar list after this long; "show all" still lists it. */
export const SESSION_ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** The sidebar list stays short: the rest is behind "show all". */
export const SESSION_LIST_LIMIT = 5;

export interface SessionList {
  readonly shown: readonly BotSideThreadInfo[];
  /** Sessions the short list leaves out. */
  readonly hidden: number;
}

/**
 * Active sessions are pinned, running, waiting for approval, unread, or touched within the
 * window. Archived sessions are never listed.
 */
export function buildSessionList(
  threads: readonly BotSideThreadInfo[],
  view: BotChannelView,
  showAll: boolean,
  now: number = Date.now(),
): SessionList {
  const sessions = threads
    .filter((th) => isSessionThread(th) && th.archived !== true)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const active = (th: BotSideThreadInfo) =>
    th.pinned === true ||
    th.status === "running" ||
    th.status === "awaiting-approval" ||
    isChannelUnread(th, view) ||
    now - th.updatedAt <= SESSION_ACTIVE_WINDOW_MS;
  const shown = showAll ? sessions : sessions.filter(active).slice(0, SESSION_LIST_LIMIT);
  return { shown, hidden: sessions.length - shown.length };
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

export interface ChannelSections {
  readonly pinned: readonly BotSideThreadInfo[];
  readonly groups: ReadonlyArray<{ readonly group: BotSideGroup; readonly threads: readonly BotSideThreadInfo[] }>;
  readonly ungrouped: readonly BotSideThreadInfo[];
  /** Chats created by scheduled tasks that the user has not filed anywhere. */
  readonly scheduled: readonly BotSideThreadInfo[];
  readonly archivedCount: number;
  /** True while a search or the unread filter narrows the list. */
  readonly filtering: boolean;
}

export function buildChannelSections(
  threads: readonly BotSideThreadInfo[],
  groups: readonly BotSideGroup[],
  view: BotChannelView,
  query: string,
): ChannelSections {
  // Sessions have their own list.
  threads = threads.filter((th) => !isSessionThread(th));
  const needle = query.trim().toLowerCase();
  const filtering = needle !== "" || view.unreadOnly;
  const visible = threads
    .filter((th) => view.showArchived || th.archived !== true)
    .filter((th) => !view.unreadOnly || isChannelUnread(th, view))
    .filter(
      (th) =>
        needle === "" || [th.title, th.snippet, th.instructions].some((text) => text?.toLowerCase().includes(needle)),
    )
    .sort((a, b) => (view.sort === "name" ? a.title.localeCompare(b.title, "zh-CN") : b.updatedAt - a.updatedAt));

  const known = new Set(groups.map((group) => group.id));
  const rest = visible.filter((th) => th.pinned !== true);
  const filed = (th: BotSideThreadInfo) => th.groupId !== undefined && known.has(th.groupId);
  return {
    pinned: visible.filter((th) => th.pinned === true),
    groups: groups
      .map((group) => ({ group, threads: rest.filter((th) => th.groupId === group.id) }))
      .filter((section) => !filtering || section.threads.length > 0),
    ungrouped: rest.filter((th) => !filed(th) && th.source !== "scheduled"),
    scheduled: rest.filter((th) => !filed(th) && th.source === "scheduled"),
    archivedCount: threads.filter((th) => th.archived === true).length,
    filtering,
  };
}

/** Channel names are written like `#name`: inner whitespace becomes a hyphen. */
export function channelNameFromInput(name: string): string {
  return name.trim().replace(/^#+/, "").trim().replace(/\s+/g, "-");
}
