import { sameLocalPath, localPathKey, errorMessage } from "@qianji/protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFrontendService } from "@qianji/client";
import type { SidebarThreadsSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { useBotStageOpen } from "./CoreSidebarNav";
import {
  archiveSidebarGroup,
  buildSidebarProjectGroups,
  COLLAPSED_PROJECTS_KEY,
  formatSessionTitle,
  indexSidebarProjects,
  PINNED_SESSIONS_KEY,
  readGroupMode,
  readStringList,
  repoName,
  sessionTimestamp,
  sidebarMatches,
  sidebarProjectLabels,
  sidebarProjectScope,
  sidebarTerms,
  SIDEBAR_PROJECT_ORDER_KEY,
  sortSidebarSessions,
  withActiveProject,
  writeGroupMode,
  writeStringList,
  type SidebarGroupMode,
  type SidebarProjectItem,
  type SidebarSessionItem,
} from "./sidebarHelpers";
import { confirmSidebarDelete } from "./sidebarSearch";
import type { SidebarMenuPlacement } from "./sidebarPopover";

export type SidebarThreadData = Pick<SlotComponentProps<SidebarThreadsSlotProps, "root">, "ctx" | "searchQuery"> & {
  readonly activeCwd: string;
  readonly activeSessionFile: string | null;
  readonly newTaskActive: boolean;
  readonly sessions: readonly SidebarSessionItem[];
  readonly runningSessionFiles: readonly string[];
  readonly approvalSessionFiles: readonly string[];
  readonly projects: readonly SidebarProjectItem[];
};

export function useCoreSidebarThreads(props: SidebarThreadData) {
  const {
    ctx, activeCwd, activeSessionFile, newTaskActive, sessions, runningSessionFiles, approvalSessionFiles,
  } = props;
  const projects = useMemo(() => withActiveProject(props.projects, activeCwd), [props.projects, activeCwd]);
  const navigationService = useFrontendService("navigationService", ctx);
  const sessionService = useFrontendService("sessionService", ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);

  const [query, setQuery] = useState(props.searchQuery ?? "");
  const [workspaceView, setWorkspaceView] = useState<"active" | "archived">("active");
  const [groupMode, setGroupMode] = useState<SidebarGroupMode>(() => readGroupMode());
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [pinnedFiles, setPinnedFiles] = useState<string[]>(() => readStringList(PINNED_SESSIONS_KEY));
  const [collapsedProjects, setCollapsedProjects] = useState<string[]>(() => readStringList(COLLAPSED_PROJECTS_KEY));
  const [workspaceOrder, setWorkspaceOrder] = useState<string[]>(() => readStringList(SIDEBAR_PROJECT_ORDER_KEY));
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [recentExpanded, setRecentExpanded] = useState(false);
  const [archivedSessions, setArchivedSessions] = useState<SidebarSessionItem[]>([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [projectMenu, setProjectMenu] = useState<({ workspace: string } & SidebarMenuPlacement) | null>(null);
  const [threadMenu, setThreadMenu] = useState<({ session: SidebarSessionItem } & SidebarMenuPlacement) | null>(null);
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState("");
  const [editingSessionFile, setEditingSessionFile] = useState<string | null>(null);
  const [sessionTitleDraft, setSessionTitleDraft] = useState("");

  useEffect(() => {
    if (navigationService === undefined) return undefined;
    return navigationService.onSidebarCommand((command) => {
      switch (command.type) {
        case "set-search-query":
          setQuery(command.query);
          return true;
        case "close-popovers":
          setFilterMenuOpen(false);
          setProjectMenu(null);
          setThreadMenu(null);
          return true;
        default:
          return false;
      }
    });
  }, [navigationService]);

  useEffect(() => {
    if (workspaceView !== "archived" || sessionService === undefined) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const list = await sessionService.listArchivedSessions();
        if (!cancelled) {
          setArchivedSessions(list);
          setArchivedLoading(false);
        }
      } catch {
        if (!cancelled) setArchivedLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionService, workspaceView]);

  const effectiveQuery = props.searchQuery !== undefined && props.searchQuery !== "" ? props.searchQuery : query;
  const trimmedQuery = effectiveQuery.trim();
  const includeArchivedSearch = workspaceView === "archived";

  // Full-text hits include titles. When a rename or rewind replaces the catalog,
  // discard old excerpts immediately, without subscribing to streamed text.
  const catalog = includeArchivedSearch ? archivedSessions : sessions;
  const projectIndex = useMemo(() => indexSidebarProjects(projects), [projects]);
  const projectConfigFor = useCallback(
    (workspace: string): SidebarProjectItem =>
      projectIndex.get(localPathKey(workspace)) ?? {
        path: workspace,
        name: "",
        pinned: false,
        hidden: false,
      },
    [projectIndex],
  );
  const projectName = useCallback(
    (workspace: string) => projectConfigFor(workspace).name.trim() || repoName(workspace),
    [projectConfigFor],
  );
  const labels = useMemo(() => {
    const paths = new Set(catalog.map((item) => item.cwd));
    if (!includeArchivedSearch) {
      for (const project of projects) paths.add(project.path);
      for (const path of paths) if (projectConfigFor(path).hidden) paths.delete(path);
    }
    return sidebarProjectLabels(paths, projectName);
  }, [catalog, includeArchivedSearch, projects, projectConfigFor, projectName]);
  const displayProjectName = useCallback(
    (workspace: string) => labels.get(localPathKey(workspace)) ?? projectName(workspace),
    [labels, projectName],
  );
  const search = useMemo(
    () => ({ trimmedQuery, includeArchivedSearch, catalog, labels }),
    [trimmedQuery, includeArchivedSearch, catalog, labels],
  );
  const [result, setResult] = useState<{
    readonly search: typeof search;
    readonly snippets: ReadonlyMap<string, string>;
  } | null>(null);

  useEffect(() => {
    if (!search.trimmedQuery || !search.catalog.length || !sessionService) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const scope = sidebarProjectScope(search.trimmedQuery, search.labels);
      const scopedPaths = scope && new Set(search.catalog.map((s) => s.cwd).filter((cwd) => scope.keys.has(localPathKey(cwd))));
      const lookup = (text: string, cwd?: string) => sessionService.searchSessions(text, {
        archivedOnly: search.includeArchivedSearch,
        limit: search.includeArchivedSearch ? 100 : 50,
        ...(cwd ? { cwd } : {}),
      }).catch(() => []);
      void Promise.all([
        lookup(search.trimmedQuery),
        scope && scopedPaths?.size ? lookup(scope.text, scopedPaths.size === 1 ? [...scopedPaths][0] : undefined) : [],
      ]).then(([matches, scoped]) => {
        if (cancelled) return;
        const snippets = new Map(matches.map((item) => [localPathKey(item.session.file), item.snippet]));
        for (const item of scoped) {
          if (scope?.keys.has(localPathKey(item.session.cwd))) snippets.set(localPathKey(item.session.file), item.snippet);
        }
        setResult({ search, snippets });
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, sessionService]);

  // Identity distinguishes a new search from reopening an old query after
  // deleting, archiving or restoring a result.
  const snippetByFile = result?.search === search ? result.snippets : undefined;
  const searchPending = trimmedQuery !== "" && catalog.length > 0 && sessionService !== undefined && !snippetByFile;

  const groups = useMemo(() => includeArchivedSearch ? [] : buildSidebarProjectGroups({
    query: trimmedQuery,
    projectLabels: labels,
    sessions,
    projects,
    pinnedFiles,
    workspaceOrder,
    ...(snippetByFile ? { bodyMatches: snippetByFile } : {}),
  }), [trimmedQuery, includeArchivedSearch, labels, pinnedFiles, projects, sessions, workspaceOrder, snippetByFile]);

  const recentSessions = useMemo(
    () => groupMode === "recent" ? sortSidebarSessions(groups.flatMap(([, chats]) => chats), pinnedFiles) : [],
    [groups, pinnedFiles, groupMode],
  );

  const filteredArchivedSessions = useMemo(() => {
    if (!includeArchivedSearch) return [];
    const sorted = [...archivedSessions].sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a));
    if (trimmedQuery === "") return sorted;
    const terms = sidebarTerms(trimmedQuery);
    return sorted.filter((session) => {
      if (snippetByFile?.has(localPathKey(session.file))) return true;
      return sidebarMatches(terms, `${formatSessionTitle(session)} ${displayProjectName(session.cwd)} ${session.cwd}`);
    });
  }, [archivedSessions, displayProjectName, snippetByFile, trimmedQuery, includeArchivedSearch]);

  const pinnedKeys = useMemo(() => new Set(pinnedFiles.map(localPathKey)), [pinnedFiles]);
  // Pinned chats from every project, listed above the projects. Not derived from
  // recentSessions, which stays empty outside the "recent" grouping.
  const pinnedSessions = useMemo(
    () => groupMode === "recent" || pinnedKeys.size === 0
      ? []
      : sortSidebarSessions(
        groups.flatMap(([, chats]) => chats).filter((session) => pinnedKeys.has(localPathKey(session.file))),
        pinnedFiles,
      ),
    [groupMode, groups, pinnedFiles, pinnedKeys],
  );
  const collapsedKeys = useMemo(() => new Set(collapsedProjects.map(localPathKey)), [collapsedProjects]);
  const runningKeys = useMemo(() => new Set(runningSessionFiles.map(localPathKey)), [runningSessionFiles]);
  const approvalKeys = useMemo(() => new Set(approvalSessionFiles.map(localPathKey)), [approvalSessionFiles]);
  // While the Bot has the stage no session row is the current one.
  const botStage = useBotStageOpen(ctx);
  const activeKey = newTaskActive || botStage || !activeSessionFile ? null : localPathKey(activeSessionFile);
  const isImportantSession = useCallback((session: SidebarSessionItem) => {
    if (activeKey === null && runningKeys.size === 0 && approvalKeys.size === 0) return false;
    const key = localPathKey(session.file);
    return key === activeKey || runningKeys.has(key) || approvalKeys.has(key);
  }, [activeKey, approvalKeys, runningKeys]);

  const unpinSession = useCallback((file: string) => {
    setPinnedFiles((prev) => {
      const next = prev.filter((item) => !sameLocalPath(item, file));
      if (next.length !== prev.length) writeStringList(PINNED_SESSIONS_KEY, next);
      return next;
    });
  }, []);

  const togglePinned = useCallback((file: string) => {
    setPinnedFiles((prev) => {
      const exists = prev.some((item) => sameLocalPath(item, file));
      const next = exists ? prev.filter((item) => !sameLocalPath(item, file)) : [file, ...prev];
      writeStringList(PINNED_SESSIONS_KEY, next);
      return next;
    });
  }, []);

  const toggleCollapsedProject = useCallback((workspace: string) => {
    setCollapsedProjects((prev) => {
      const exists = prev.some((item) => sameLocalPath(item, workspace));
      const next = exists ? prev.filter((item) => !sameLocalPath(item, workspace)) : [...prev, workspace];
      writeStringList(COLLAPSED_PROJECTS_KEY, next);
      return next;
    });
  }, []);

  const selectGroupMode = useCallback((mode: SidebarGroupMode) => {
    setGroupMode(mode);
    writeGroupMode(mode);
    setWorkspaceView("active");
    setFilterMenuOpen(false);
  }, []);

  const handleOpenSession = useCallback(
    (session: SidebarSessionItem) => {
      setProjectMenu(null);
      setThreadMenu(null);
      setQuery("");
      navigationService?.emitSidebarCommand({ type: "clear-search" });
      navigationService?.emitSidebarCommand({ type: "close-popovers" });
      navigationService?.emitSidebarCommand({ type: "close-preview" });
      setCollapsedProjects((prev) => {
        if (!prev.some((p) => sameLocalPath(p, session.cwd))) return prev;
        const next = prev.filter((p) => !sameLocalPath(p, session.cwd));
        writeStringList(COLLAPSED_PROJECTS_KEY, next);
        return next;
      });
      navigationService?.navigate({ kind: "session", cwd: session.cwd, file: session.file });
    },
    [navigationService],
  );

  const cleanupAfterRemovedActive = useCallback(
    (session: SidebarSessionItem) => {
      unpinSession(session.file);
      navigationService?.forgetSessions([session.file]);
    },
    [navigationService, unpinSession],
  );

  const handleArchiveSession = useCallback(
    (session: SidebarSessionItem) => {
      if (sessionService === undefined) return;
      void sessionService
        .archiveSession(session.file)
        .then(() => {
          cleanupAfterRemovedActive(session);
          navigationService?.showToast("已归档对话", "info");
        })
        .catch((error) => {
          const msg = errorMessage(error);
          navigationService?.showToast(`归档失败：${msg}`, "error");
        });
    },
    [cleanupAfterRemovedActive, navigationService, sessionService],
  );

  const handleDeleteSession = useCallback(
    (session: SidebarSessionItem) => {
      if (sessionService === undefined || !confirmSidebarDelete(session)) return;
      void sessionService
        .deleteSession(session.file, session.cwd)
        .then(() => {
          cleanupAfterRemovedActive(session);
          setArchivedSessions((prev) => prev.filter((item) => item.file !== session.file));
          navigationService?.showToast("已删除对话", "info");
        })
        .catch((error) => {
          const msg = errorMessage(error);
          navigationService?.showToast(`删除失败：${msg}`, "error");
        });
    },
    [cleanupAfterRemovedActive, navigationService, sessionService],
  );

  const handleTogglePinProject = useCallback(
    (workspace: string) => {
      if (workspaceService === undefined) return;
      const cfg = projectConfigFor(workspace);
      void workspaceService.saveProject({ ...cfg, path: workspace, pinned: !cfg.pinned }).catch((error) => {
        const msg = errorMessage(error);
        navigationService?.showToast(`更新项目置顶失败：${msg}`, "error");
      });
    },
    [navigationService, projectConfigFor, workspaceService],
  );

  const handleCreateWorktree = useCallback(
    (workspace: string) => {
      if (workspaceService === undefined) return;
      void workspaceService
        .createWorktree(workspace)
        .then((createdPath) => {
          navigationService?.emitSidebarCommand({ type: "close-preview" });
          navigationService?.navigate({ kind: "home", workspace: createdPath });
          navigationService?.showToast("已创建永久工作树", "info");
        })
        .catch((error) => {
          const msg = errorMessage(error);
          navigationService?.showToast(`创建工作树失败：${msg}`, "error");
        });
    },
    [navigationService, workspaceService],
  );

  const handleCommitProjectRename = useCallback(() => {
    if (editingProject === null || workspaceService === undefined) {
      setEditingProject(null);
      return;
    }
    const target = editingProject;
    const alias = aliasDraft.trim();
    const cfg = projectConfigFor(target);
    setEditingProject(null);
    void workspaceService
      .saveProject({ ...cfg, path: target, name: alias === repoName(target) ? "" : alias })
      .catch((error) => {
        const msg = errorMessage(error);
        navigationService?.showToast(`重命名项目失败：${msg}`, "error");
      });
  }, [aliasDraft, editingProject, navigationService, projectConfigFor, workspaceService]);

  const handleArchiveProject = useCallback(
    (workspace: string) => {
      if (sessionService === undefined) return;
      const chats = groups.find(([ws]) => sameLocalPath(ws, workspace))?.[1] ?? [];
      if (chats.length === 0) return;
      const scope = trimmedQuery === "" ? "全部" : "匹配的";
      if (!window.confirm(`归档“${displayProjectName(workspace)}”中${scope} ${chats.length} 个会话？可在已归档会话中恢复。`)) return;
      void archiveSidebarGroup(chats, async (chat) => {
        await sessionService.archiveSession(chat.file);
        cleanupAfterRemovedActive(chat);
      }).then((failed) => {
        // Concurrent archives can share a refresh that started before the last write.
        if (chats.length > 1) void sessionService.refreshSessions();
        if (failed.length > 0) {
          const count = chats.length - failed.length;
          navigationService?.showToast(`已归档 ${count} 个会话，${failed.length} 个失败：${errorMessage(failed[0])}`, "error");
        } else {
          navigationService?.showToast(`已归档 ${chats.length} 个会话`, "info");
        }
      });
    },
    [cleanupAfterRemovedActive, displayProjectName, groups, navigationService, sessionService, trimmedQuery],
  );

  const handleRemoveProject = useCallback(
    (workspace: string) => {
      if (workspaceService === undefined) return;
      setWorkspaceOrder((prev) => {
        const next = prev.filter((ws) => !sameLocalPath(ws, workspace));
        writeStringList(SIDEBAR_PROJECT_ORDER_KEY, next);
        return next;
      });
      void workspaceService.removeLocalProject(workspace).catch((error) => {
        const msg = errorMessage(error);
        navigationService?.showToast(`移除本地项目失败：${msg}`, "error");
      });
    },
    [navigationService, workspaceService],
  );

  const commitSessionRename = useCallback(() => {
    if (editingSessionFile === null) return;
    const target = sessions.find((s) => sameLocalPath(s.file, editingSessionFile));
    const nextTitle = sessionTitleDraft.trim();
    setEditingSessionFile(null);
    if (target === undefined || nextTitle === "" || nextTitle === formatSessionTitle(target)) return;
    void sessionService?.renameSession(nextTitle, target.file).catch((error) => {
      const msg = errorMessage(error);
      navigationService?.showToast(`重命名对话失败：${msg}`, "error");
    });
  }, [editingSessionFile, navigationService, sessionService, sessionTitleDraft, sessions]);

  return {
    navigationService,
    sessionService,
    workspaceService,
    workspaceView,
    setWorkspaceView,
    groupMode,
    selectGroupMode,
    filterMenuOpen,
    setFilterMenuOpen,
    pinnedFiles,
    collapsedKeys,
    pinnedKeys,
    runningKeys,
    approvalKeys,
    activeKey,
    expandedProjects,
    setExpandedProjects,
    recentExpanded,
    setRecentExpanded,
    archivedLoading,
    setArchivedLoading,
    setArchivedSessions,
    projectMenu,
    setProjectMenu,
    threadMenu,
    setThreadMenu,
    editingProject,
    setEditingProject,
    aliasDraft,
    setAliasDraft,
    editingSessionFile,
    setEditingSessionFile,
    sessionTitleDraft,
    setSessionTitleDraft,
    trimmedQuery,
    searchPending,
    snippetByFile,
    runningSessionFiles,
    approvalSessionFiles,
    activeCwd,
    projectConfigFor,
    projectName,
    displayProjectName,
    groups,
    recentSessions,
    pinnedSessions,
    filteredArchivedSessions,
    isImportantSession,
    togglePinned,
    toggleCollapsedProject,
    handleOpenSession,
    handleArchiveSession,
    handleDeleteSession,
    handleTogglePinProject,
    handleCreateWorktree,
    handleCommitProjectRename,
    handleArchiveProject,
    handleRemoveProject,
    commitSessionRename,
  };
}
