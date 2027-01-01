import {
  localPathKey,
  sessionTitlePreview,
} from "@qianji/protocol";
import type {
  SessionServiceSnapshot,
  WorkspaceServiceSnapshot,
} from "@qianji/client";

export type SidebarSessionItem = SessionServiceSnapshot["sessions"][number];
export type SidebarProjectItem = WorkspaceServiceSnapshot["projects"][number];
/** The current folder can have no catalog entry or sessions until the first message. */
export function withActiveProject(projects: readonly SidebarProjectItem[], cwd: string): readonly SidebarProjectItem[] {
  const key = localPathKey(cwd);
  if (!key || key.endsWith("/qianji/quick-chat") || projects.some(item => localPathKey(item.path) === key)) {
    return projects;
  }
  return [...projects, { path: cwd, name: "", pinned: false, hidden: false }];
}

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
  hasDraft?: (session: SidebarSessionItem) => boolean,
): { visible: SidebarSessionItem[]; hiddenCount: number; expandLabel: string } {
  if (showAll || sessions.length <= limit) {
    return { visible: [...sessions], hiddenCount: 0, expandLabel: "" };
  }
  const visible = sessions.slice(0, limit);
  let drafts = 0;
  for (const item of sessions.slice(limit)) {
    if (isImportant(item)) visible.push(item);
    else if (hasDraft?.(item)) drafts++;
  }
  const hiddenCount = sessions.length - visible.length;
  const expandLabel = hiddenCount ? `展开其余 ${hiddenCount} 个会话${drafts ? ` · ${drafts} 份草稿` : ""}` : "";
  return { visible, hiddenCount, expandLabel };
}

export interface TimeBucketGroup {
  readonly id: string;
  readonly label: string;
  readonly sessions: SidebarSessionItem[];
}

export function repoName(path: string): string {
  if (!path) return "未知项目";
  if (localPathKey(path).endsWith("/qianji/quick-chat")) return "快速对话";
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


export function formatSessionTitle(session: SidebarSessionItem): string {
  const raw = sessionTitlePreview(session) || "新对话";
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

/** A query can span the project, the title and the path, in any order. */
export function sidebarTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
}

function sidebarSearchText(text: string): string {
  return text.toLowerCase().replaceAll("\\", "/");
}

export function sidebarMatches(terms: readonly string[], text: string): boolean {
  const lower = sidebarSearchText(text);
  return terms.every((term) => lower.includes(term.replaceAll("\\", "/")));
}

function projectSegments(path: string): string[] {
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      return [url.host, ...url.pathname.split("/").filter(Boolean)];
    } catch {
      return ["远程项目"];
    }
  }
  return path.split(/[\\/]/).filter(Boolean);
}

/** Only names that collide need a path hint. Keep aliases intact for rename. */
export function sidebarProjectLabels(paths: Iterable<string>, nameOf: (path: string) => string) {
  const byName = new Map<string, string[]>();
  const labels = new Map<string, string>();
  for (const path of paths) {
    const key = localPathKey(path);
    if (!key || labels.has(key)) continue;
    const name = nameOf(path);
    labels.set(key, name);
    const bucket = byName.get(name.toLowerCase());
    if (bucket) bucket.push(path);
    else byName.set(name.toLowerCase(), [path]);
  }
  for (const paths of byName.values()) {
    if (paths.length < 2) continue;
    const parts = paths.map(projectSegments);
    let depth = 1;
    while (parts.some((part) => part.length > depth) &&
        new Set(parts.map((part) => part.slice(-depth).join("/").toLowerCase())).size < paths.length) depth++;
    paths.forEach((path, i) => {
      const name = nameOf(path);
      const suffix = parts[i].slice(-depth).join("/");
      labels.set(localPathKey(path), name === repoName(path) ? suffix : `${suffix} · ${name}`);
    });
  }
  return labels;
}

/** Preserve full-text phrase search. Add at most one lookup for "project name + body terms". */
export function sidebarProjectScope(query: string, labels: ReadonlyMap<string, string>) {
  const text = query.trim().replace(/\s+/g, " ");
  if (!text.includes(" ")) return undefined;
  const lower = text.toLowerCase().replaceAll("\\", "/");
  let length = 0;
  const keys = new Set<string>();
  for (const [key, label] of labels) {
    const names = [label, repoName(key), key];
    // A disambiguated label shrinks when only one project has archived chats.
    // Keep matching earlier path hints at whole folder boundaries.
    if (lower.includes("/")) {
      const parts = projectSegments(key);
      for (let i = parts.length - 2; i >= 0; i--) {
        const suffix = parts.slice(i).join("/");
        names.push(suffix);
        if (lower.includes(" · ")) names.push(suffix + " · " + label);
      }
    }
    for (const name of names) {
      const prefix = name.trim().toLowerCase().replaceAll("\\", "/").replace(/\s+/g, " ");
      if (!prefix || prefix.length < length || !lower.startsWith(prefix + " ")) continue;
      if (prefix.length > length) keys.clear();
      length = prefix.length;
      keys.add(key);
    }
  }
  return length ? { text: text.slice(length + 1), keys } : undefined;
}

export function buildSidebarProjectGroups(options: {
  readonly query: string;
  readonly sessions: readonly SidebarSessionItem[];
  readonly projects: readonly SidebarProjectItem[];
  readonly pinnedFiles: readonly string[];
  readonly workspaceOrder?: readonly string[];
  readonly projectLabels?: ReadonlyMap<string, string>;
  readonly bodyMatches?: ReadonlyMap<string, string>;
}): Array<[string, SidebarSessionItem[]]> {
  const terms = sidebarTerms(options.query).map((term) => term.replaceAll("\\", "/"));
  const projects = indexSidebarProjects(options.projects);
  const buckets = new Map<string, [string, SidebarSessionItem[]]>();
  const pinnedFiles = new Set(options.pinnedFiles.map(localPathKey));
  const orderIndex = new Map<string, number>();
  (options.workspaceOrder ?? []).forEach((ws, idx) => {
    const key = localPathKey(ws);
    if (key !== "" && !orderIndex.has(key)) orderIndex.set(key, idx);
  });

  // Each term can match either project metadata or the title. Compute the
  // remaining title terms once per raw path, keeping slash variants distinct.
  const workspaces = new Map<string, {
    key: string;
    config: SidebarProjectItem | undefined;
    titleTerms: string[];
  }>();
  // Use the live session list for membership. An older body hit must never
  // bring back a conversation that has just been archived or deleted.
  for (const session of options.sessions) {
    const workspace = session.cwd || "未知项目";
    let entry = workspaces.get(workspace);
    if (!entry) {
      const key = localPathKey(workspace);
      const config = projects.get(key);
      let titleTerms = terms;
      if (terms.length && !config?.hidden) {
        const project = options.projectLabels?.get(key) || config?.name.trim() || repoName(workspace);
        const metadata = sidebarSearchText(`${project} ${workspace}`);
        titleTerms = terms.filter((term) => !metadata.includes(term));
      }
      entry = { key, config, titleTerms };
      workspaces.set(workspace, entry);
    }
    const { key, config, titleTerms } = entry;
    if (config?.hidden) continue;
    if (titleTerms.length && !options.bodyMatches?.has(localPathKey(session.file))) {
      const title = sidebarSearchText(formatSessionTitle(session));
      if (!titleTerms.every((term) => title.includes(term))) continue;
    }
    const group = buckets.get(key);
    if (group) group[1].push(session);
    else buckets.set(key, [config?.path.trim() || workspace, [session]]);
  }

  for (const [key, project] of projects) {
    if (project.hidden || project.path.trim() === "" || buckets.has(key)) continue;
    if (terms.length) {
      const name = options.projectLabels?.get(key) || project.name.trim() || repoName(project.path);
      if (!sidebarMatches(terms, `${name} ${project.path}`)) continue;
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
