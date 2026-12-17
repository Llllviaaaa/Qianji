import {
  localPathKey,
  parseSlashCommandText,
  splitAttachedFiles,
  splitMessageHeaders,
} from "@qianji/protocol";
import type {
  SessionServiceSnapshot,
  WorkspaceServiceSnapshot,
} from "@qianji/client";

export type SidebarSessionItem = SessionServiceSnapshot["sessions"][number];
export type SidebarProjectItem = WorkspaceServiceSnapshot["projects"][number];
export type SidebarGroupMode = "project" | "recent";

export const PINNED_SESSIONS_KEY = "qianji:pinned-sessions";
export const COLLAPSED_PROJECTS_KEY = "qianji:collapsed-projects";
export const GROUP_MODE_KEY = "qianji:sidebar-group-mode";
export const SIDEBAR_PROJECT_ORDER_KEY = "qianji:sidebar-project-order";
export const VISIBLE_THREADS_PER_PROJECT = 5;
export const VISIBLE_RECENT_THREADS = 15;

export function compactTimestamp(timestamp: number, now = Date.now()): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "";
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const date = new Date(timestamp);
  const nowDate = new Date(now);
  const pad2 = (value: number) => String(value).padStart(2, "0");
  if (date.getFullYear() === nowDate.getFullYear()) {
    return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
  }
  return `${String(date.getFullYear()).slice(-2)}/${pad2(date.getMonth() + 1)}`;
}

export function visibleProjectSessions(
  sessions: readonly SidebarSessionItem[],
  showAll: boolean,
  isImportant: (session: SidebarSessionItem) => boolean,
  limit = VISIBLE_THREADS_PER_PROJECT,
): { visible: SidebarSessionItem[]; hiddenCount: number } {
  if (showAll || sessions.length <= limit) {
    return { visible: [...sessions], hiddenCount: 0 };
  }
  const head = sessions.slice(0, limit);
  const tail = sessions.slice(limit);
  const promoted = tail.filter(isImportant);
  const visible = promoted.length > 0 ? [...head, ...promoted] : head;
  return { visible, hiddenCount: Math.max(0, sessions.length - visible.length) };
}

export interface TimeBucketGroup {
  readonly id: string;
  readonly label: string;
  readonly sessions: SidebarSessionItem[];
}

export function repoName(path: string): string {
  if (!path) return "未知项目";
  if (path.toLowerCase().endsWith("quick-chat")) return "快速对话";
  if (/^https?:\/\//i.test(path)) {
    try {
      const parsed = new URL(path);
      return parsed.pathname.split("/").filter(Boolean).pop() || parsed.hostname;
    } catch {
      return "远程项目";
    }
  }
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}


function looksLikeBareFilesystemPath(raw: string): boolean {
  if (/\s/.test(raw)) return false;
  if (/^[a-zA-Z]:[\\/]/.test(raw)) return true;
  if (raw.includes("\\")) return true;
  if (raw.startsWith("/") && raw.indexOf("/", 1) > 1) return true;
  return false;
}

export function formatSessionTitle(session: SidebarSessionItem): string {
  const explicit = (session.name ?? "").trim().replace(/\s+/g, " ");
  let raw = explicit;
  if (!raw) {
    let working = (session.firstMessage ?? "").trim();
    if (working) {
      const attachments = splitAttachedFiles(working);
      const fallbackFileName = attachments.files[0]?.fileName ?? "";
      working = splitMessageHeaders(attachments.text.trim()).text.trim();
      const slash = parseSlashCommandText(working);
      if (slash !== null) working = slash.args || slash.skillName || `/${slash.command}`;
      raw = working.replace(/\s+/g, " ").trim() || fallbackFileName;
    }
  }
  if (!raw || /^https?:\/\//i.test(raw) || /^\d{4,}$/.test(raw)) return "新对话";
  if (looksLikeBareFilesystemPath(raw)) {
    const leaf = raw.split(/[\\/]/).filter(Boolean).pop();
    if (leaf !== undefined && leaf.length < 40 && !/^\d+$/.test(leaf)) return leaf;
    return "新对话";
  }
  return raw.length > 120 ? `${raw.slice(0, 120)}…` : raw;
}

export function sessionTimestamp(session: SidebarSessionItem): number {
  return session.updatedAt || (session.createdAt ? Date.parse(session.createdAt) : 0) || 0;
}

export function compactRelativeTime(session: SidebarSessionItem, now = Date.now()): string {
  const timestamp = sessionTimestamp(session);
  if (!timestamp) return "";
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const date = new Date(timestamp);
  const nowDate = new Date(now);
  const pad2 = (value: number) => String(value).padStart(2, "0");
  if (date.getFullYear() === nowDate.getFullYear()) {
    return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
  }
  return `${String(date.getFullYear()).slice(-2)}/${pad2(date.getMonth() + 1)}`;
}

export function readStringList(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function writeStringList(key: string, items: readonly string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage write errors in restricted environments.
  }
}

export function readGroupMode(): SidebarGroupMode {
  if (typeof window === "undefined") return "project";
  try {
    return window.localStorage.getItem(GROUP_MODE_KEY) === "recent" ? "recent" : "project";
  } catch {
    return "project";
  }
}

export function writeGroupMode(mode: SidebarGroupMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GROUP_MODE_KEY, mode);
  } catch {
    // Ignore storage write errors.
  }
}

export function sortSidebarSessions(
  sessions: readonly SidebarSessionItem[],
  pinnedFiles: readonly string[],
): SidebarSessionItem[] {
  return sortPinnedFirst(sessions, new Set(pinnedFiles.map(localPathKey)));
}

function sortPinnedFirst(
  sessions: readonly SidebarSessionItem[],
  pinned: ReadonlySet<string>,
): SidebarSessionItem[] {
  if (sessions.length < 2) return [...sessions];
  if (pinned.size === 0) return [...sessions].sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a));
  return sessions
    .map((session) => ({
      session,
      pinned: Number(pinned.has(localPathKey(session.file))),
      updated: sessionTimestamp(session),
    }))
    .sort((a, b) => b.pinned - a.pinned || b.updated - a.updated)
    .map(({ session }) => session);
}

export function groupSessionsByTimeBucket(
  sessions: readonly SidebarSessionItem[],
  pinnedFiles: readonly string[],
  now = Date.now(),
): TimeBucketGroup[] {
  const pinnedSet = new Set(pinnedFiles.map((file) => localPathKey(file)));
  const nowDate = new Date(now);
  const y = nowDate.getFullYear();
  const m = nowDate.getMonth();
  const d = nowDate.getDate();
  const startOfToday = new Date(y, m, d).getTime();
  const startOfYesterday = new Date(y, m, d - 1).getTime();
  const startOf7Days = new Date(y, m, d - 6).getTime();
  const startOf30Days = new Date(y, m, d - 29).getTime();

  const buckets: TimeBucketGroup[] = [
    { id: "pinned", label: "置顶", sessions: [] },
    { id: "today", label: "今天", sessions: [] },
    { id: "yesterday", label: "昨天", sessions: [] },
    { id: "week", label: "过去 7 天", sessions: [] },
    { id: "month", label: "过去 30 天", sessions: [] },
    { id: "older", label: "更早", sessions: [] },
  ];

  for (const session of sortPinnedFirst(sessions, pinnedSet)) {
    if (pinnedSet.has(localPathKey(session.file))) {
      buckets[0]?.sessions.push(session);
      continue;
    }
    const ts = sessionTimestamp(session);
    if (ts >= startOfToday) buckets[1]?.sessions.push(session);
    else if (ts >= startOfYesterday) buckets[2]?.sessions.push(session);
    else if (ts >= startOf7Days) buckets[3]?.sessions.push(session);
    else if (ts >= startOf30Days) buckets[4]?.sessions.push(session);
    else buckets[5]?.sessions.push(session);
  }
  return buckets.filter((bucket) => bucket.sessions.length > 0);
}

export function indexSidebarProjects(projects: readonly SidebarProjectItem[]) {
  const index = new Map<string, SidebarProjectItem>();
  for (const project of projects) {
    const key = localPathKey(project.path);
    if (!index.has(key)) index.set(key, project);
  }
  return index;
}

export function buildSidebarProjectGroups(options: {
  readonly query: string;
  readonly sessions: readonly SidebarSessionItem[];
  readonly projects: readonly SidebarProjectItem[];
  readonly pinnedFiles: readonly string[];
  readonly workspaceOrder?: readonly string[];
  readonly bodyMatches?: ReadonlyMap<string, string>;
}): Array<[string, SidebarSessionItem[]]> {
  const query = options.query.trim().toLowerCase();
  const projects = indexSidebarProjects(options.projects);
  const buckets = new Map<string, [string, SidebarSessionItem[]]>();
  const pinnedFiles = new Set(options.pinnedFiles.map(localPathKey));
  const orderIndex = new Map<string, number>();
  (options.workspaceOrder ?? []).forEach((ws, idx) => {
    const key = localPathKey(ws);
    if (key !== "" && !orderIndex.has(key)) orderIndex.set(key, idx);
  });

  // Use the live session list for membership. An older body hit must never
  // bring back a conversation that has just been archived or deleted.
  for (const session of options.sessions) {
    const workspace = session.cwd || "未知项目";
    const key = localPathKey(workspace);
    const config = projects.get(key);
    if (config?.hidden) continue;
    if (query !== "" && !options.bodyMatches?.has(localPathKey(session.file))) {
      const project = config?.name.trim() || repoName(workspace);
      if (!`${formatSessionTitle(session)} ${project} ${workspace}`.toLowerCase().includes(query)) continue;
    }
    const group = buckets.get(key);
    if (group) group[1].push(session);
    else buckets.set(key, [config?.path.trim() || workspace, [session]]);
  }

  for (const [key, project] of projects) {
    if (project.hidden || project.path.trim() === "" || buckets.has(key)) continue;
    if (query !== "") {
      const name = project.name.trim() || repoName(project.path);
      if (!`${name} ${project.path}`.toLowerCase().includes(query)) continue;
    }
    buckets.set(key, [project.path, []]);
  }

  return [...buckets].map(([key, [workspace, chats]]) => {
    const sorted = sortPinnedFirst(chats, pinnedFiles);
    return {
      workspace, sorted,
      pinned: Number(projects.get(key)?.pinned === true),
      order: orderIndex.get(key),
      latest: sorted[0] ? sessionTimestamp(sorted[0]) : 0,
    };
  }).sort((left, right) => {
    if (left.pinned !== right.pinned) return right.pinned - left.pinned;
    if (left.order !== undefined && right.order !== undefined) return left.order - right.order;
    return right.latest - left.latest || repoName(left.workspace).localeCompare(repoName(right.workspace));
  }).map(({ workspace, sorted }) => [workspace, sorted]);
}

/** Avoid flooding the Host with one archive + refresh request per historical row at once. */
export async function archiveSidebarGroup(
  chats: readonly SidebarSessionItem[],
  archive: (chat: SidebarSessionItem) => Promise<void>,
) {
  const failures: unknown[] = [];
  const batchSize = 8;
  for (let offset = 0; offset < chats.length; offset += batchSize) {
    const batch = chats.slice(offset, offset + batchSize);
    const results = await Promise.allSettled(batch.map(archive));
    for (const result of results) {
      if (result.status === "rejected") failures.push(result.reason);
    }
  }
  return failures;
}
