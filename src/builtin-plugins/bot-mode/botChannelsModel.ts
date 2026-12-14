/**
 * Channel list model: view state, sectioning, sorting and unread tracking for
 * the Bot sidebar. A channel is a Bot side chat shown in the sidebar.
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
