import { sameLocalPath, errorMessage } from "@qianji/protocol";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useFrontendService, useMenusState } from "@qianji/client";
import {
  SlotHost,
  type SidebarThreadsSlotProps,
  type SlotComponentProps,
} from "@qianji/client-slots";
import {
  SidebarArchivedList,
  SidebarContextMenus,
  SidebarProjectsHeader,
} from "./CoreSidebarMenus";
import { CoreSidebarPinnedSection } from "./CoreSidebarPinnedSection";
import { CoreSidebarProjectSection } from "./CoreSidebarProjectSection";
import { CoreSidebarSessionRow } from "./CoreSidebarSessionRow";
import {
  formatSessionTitle,
  groupSessionsByTimeBucket,
  VISIBLE_RECENT_THREADS,
  visibleProjectSessions,
  type SidebarSessionItem,
} from "./sidebarHelpers";
import type { SidebarMenuPlacement } from "./sidebarPopover";
import { useCoreSidebarThreads } from "./useCoreSidebarThreads";

export { CoreSidebarSessionRow };

function resolveMenuAnchor(event: ReactMouseEvent<HTMLElement>): Element | null {
  const targetCandidate = event.target as { closest?: Element["closest"] } | null;
  return (
    event.currentTarget ??
    (typeof Element !== "undefined" && event.target instanceof Element
      ? event.target
      : targetCandidate !== null && typeof targetCandidate?.closest === "function"
        ? (targetCandidate as Element)
        : null)
  );
}

export function computeMenuPlacement(
  event: ReactMouseEvent<HTMLElement>,
  mode: "button" | "context",
): SidebarMenuPlacement {
  const anchor = resolveMenuAnchor(event);
  const sidebar = anchor?.closest<HTMLElement>("[data-slot='sidebar']") ?? null;
  const sidebarRect = sidebar?.getBoundingClientRect();
  const sidebarTop = sidebarRect?.top ?? 0;
  const sidebarLeft = sidebarRect?.left ?? 0;
  const sidebarWidth = sidebarRect?.width ?? 0;

  if (mode === "button") {
    if (anchor !== null && typeof anchor.getBoundingClientRect === "function") {
      const anchorRect = anchor.getBoundingClientRect();
      if (anchorRect.height > 0) {
        return {
          top: Math.max(54, Math.round(anchorRect.bottom - sidebarTop + 4)),
          anchorTop: Math.round(anchorRect.top - sidebarTop),
        };
      }
    }
    return { top: Math.max(54, Math.round(event.clientY - sidebarTop - 7)) };
  }

  const top = Math.max(54, Math.round(event.clientY - sidebarTop + 2));
  const left =
    sidebarWidth > 0
      ? Math.max(8, Math.min(Math.round(event.clientX - sidebarLeft), Math.max(8, Math.round(sidebarWidth - 204))))
      : undefined;
  return left === undefined ? { top } : { top, left };
}

export function openSidebarProjectMenu(
  event: ReactMouseEvent<HTMLElement>,
  workspace: string,
  handlers: {
    readonly setThreadMenu: (next: null) => void;
    readonly setFilterMenuOpen: (next: boolean) => void;
    readonly setProjectMenu: (
      updater: (
        prev: ({ workspace: string } & SidebarMenuPlacement) | null,
      ) => ({ workspace: string } & SidebarMenuPlacement) | null,
    ) => void;
  },
): void {
  const placement = computeMenuPlacement(event, "button");
  handlers.setThreadMenu(null);
  handlers.setFilterMenuOpen(false);
  handlers.setProjectMenu((prev) =>
    prev !== null && sameLocalPath(prev.workspace, workspace) ? null : { workspace, ...placement },
  );
}

export function openSidebarSessionMenu(
  event: ReactMouseEvent<HTMLElement>,
  session: SidebarSessionItem,
  handlers: {
    readonly setProjectMenu: (next: null) => void;
    readonly setFilterMenuOpen: (next: boolean) => void;
    readonly setThreadMenu: (
      updater: (
        prev: ({ session: SidebarSessionItem } & SidebarMenuPlacement) | null,
      ) => ({ session: SidebarSessionItem } & SidebarMenuPlacement) | null,
    ) => void;
  },
  options?: { readonly toggle?: boolean },
): void {
  event.preventDefault();
  event.stopPropagation();
  const shouldToggle = options?.toggle === true;
  const placement = computeMenuPlacement(event, shouldToggle ? "button" : "context");
  handlers.setProjectMenu(null);
  handlers.setFilterMenuOpen(false);
  handlers.setThreadMenu((prev) =>
    shouldToggle && prev !== null && sameLocalPath(prev.session.file, session.file)
      ? null
      : { session, ...placement },
  );
}

export function CoreSidebarThreads(props: SlotComponentProps<SidebarThreadsSlotProps, "root">) {
  const menuService = useFrontendService("menuService", props.ctx);
  useMenusState(props.ctx);
  const state = useCoreSidebarThreads(props);

  const renderSessionRow = (session: SidebarSessionItem, projectLabel?: string) => {
    const isActive = !state.botStage && !state.newTaskActive && sameLocalPath(session.file, state.activeSessionFile);
    const isRunning = state.runningSessionFiles.some((file) => sameLocalPath(file, session.file));
    const isApproval = state.approvalSessionFiles.some((file) => sameLocalPath(file, session.file));
    const isPinned = state.pinnedFiles.some((file) => sameLocalPath(file, session.file));
    const snippet =
      state.trimmedQuery !== ""
        ? state.snippetByFile.get(session.file.replace(/\\/g, "/").toLowerCase())
        : undefined;
    const isEditing =
      state.editingSessionFile !== null && sameLocalPath(session.file, state.editingSessionFile);
    const isMenuOpen =
      state.threadMenu !== null && sameLocalPath(state.threadMenu.session.file, session.file);

    return (
      <div key={session.file} style={{ display: "contents" }}>
        <SlotHost
          slotKey="sidebar.sessionRow"
          kind="chain"
          scope="root"
          props={{
            session,
            active: isActive,
            running: isRunning,
            approval: isApproval,
            pinned: isPinned,
            ...(projectLabel === undefined ? {} : { projectLabel }),
            ...(snippet === undefined ? {} : { snippet }),
            menuOpen: isMenuOpen,
            editing: isEditing,
            renameDraft: isEditing ? state.sessionTitleDraft : "",
            onChangeRenameDraft: state.setSessionTitleDraft,
            onCommitRename: state.commitSessionRename,
            onCancelRename: () => state.setEditingSessionFile(null),
            onSelect: () => state.handleOpenSession(session),
            onTogglePinned: () => state.togglePinned(session.file),
            onRename: (nextTitle: string) => void state.sessionService?.renameSession(nextTitle, session.file),
            onArchive: () => state.handleArchiveSession(session),
            onDelete: () => state.handleDeleteSession(session),
            onOpenMenu: (event: ReactMouseEvent<HTMLElement>) =>
              openSidebarSessionMenu(event, session, state, { toggle: true }),
            onContextMenu: (event: ReactMouseEvent<HTMLElement>) =>
              openSidebarSessionMenu(event, session, state, { toggle: false }),
          }}
        />
      </div>
    );
  };

  const projectMenuChats =
    state.projectMenu !== null
      ? (state.groups.find(([ws]) => sameLocalPath(ws, state.projectMenu?.workspace))?.[1] ?? [])
      : [];
  const projectPluginItems =
    state.projectMenu !== null
      ? (menuService?.getItems("sidebar.project", {
          workspace: state.projectMenu.workspace,
          sessionFiles: projectMenuChats.map((item) => item.file),
        }) ?? [])
      : [];
  const threadPluginItems =
    state.threadMenu !== null
      ? (menuService?.getItems("sidebar.thread", {
          cwd: state.threadMenu.session.cwd,
          sessionFile: state.threadMenu.session.file,
          title: formatSessionTitle(state.threadMenu.session),
        }) ?? [])
      : [];

  const isPinnedSession = (session: SidebarSessionItem) =>
    state.pinnedFiles.some((file) => sameLocalPath(file, session.file));
  const pinnedSessions = state.recentSessions.filter(isPinnedSession);

  const showAllRecent = state.recentExpanded || state.trimmedQuery !== "";
  const noSearchResults = state.trimmedQuery !== "" && (
    state.workspaceView === "archived"
      ? !state.archivedLoading && state.filteredArchivedSessions.length === 0
      : state.groupMode === "recent" ? state.recentSessions.length === 0 : state.groups.length === 0
  );
  const { visible: visibleRecent, hiddenCount: hiddenRecentCount } = visibleProjectSessions(
    state.recentSessions,
    showAllRecent,
    state.isImportantSession,
    VISIBLE_RECENT_THREADS,
  );
  const canCollapseRecent =
    state.trimmedQuery === "" &&
    state.recentExpanded &&
    visibleProjectSessions(
      state.recentSessions,
      false,
      state.isImportantSession,
      VISIBLE_RECENT_THREADS,
    ).hiddenCount > 0;

  return (
    <>
      {state.workspaceView !== "archived" && state.groupMode !== "recent" && !noSearchResults && (
        <CoreSidebarPinnedSection
          sessions={pinnedSessions}
          displayProjectName={state.displayProjectName}
          renderSessionRow={renderSessionRow}
        />
      )}
      <SidebarProjectsHeader
        workspaceView={state.workspaceView}
        groupMode={state.groupMode}
        filterMenuOpen={state.filterMenuOpen}
        onToggleFilterMenu={() => {
          state.setProjectMenu(null);
          state.setThreadMenu(null);
          state.setFilterMenuOpen((prev) => !prev);
        }}
        onCloseFilterMenu={() => state.setFilterMenuOpen(false)}
        onSelectGroupMode={state.selectGroupMode}
        onToggleArchivedView={() => {
          const nextView = state.workspaceView === "archived" ? "active" : "archived";
          if (nextView === "archived") state.setArchivedLoading(true);
          state.setWorkspaceView(nextView);
          state.setFilterMenuOpen(false);
        }}
        onBackFromArchived={() => state.setWorkspaceView("active")}
        onPickFolder={() => {
          state.setFilterMenuOpen(false);
          void state.workspaceService?.pickFolder().then((selected) => {
            if (selected) {
              state.navigationService?.emitSidebarCommand({ type: "close-preview" });
              state.navigationService?.navigate({ kind: "home", workspace: selected });
            }
          });
        }}
      />

      <div
        className="sidebar-scroll"
        data-dsh-claude-ws-view={state.workspaceView}
        onScroll={() => {
          if (state.projectMenu !== null) state.setProjectMenu(null);
          if (state.threadMenu !== null) state.setThreadMenu(null);
        }}
      >
        {noSearchResults ? (
          <div className="sidebar-empty">
            <span>没有匹配项</span>
            <button
              type="button"
              className="text-link"
              onClick={() => state.navigationService?.emitSidebarCommand({ type: "clear-search" })}
            >
              清除筛选
            </button>
          </div>
        ) : state.workspaceView === "archived" ? (
          <SidebarArchivedList
            loading={state.archivedLoading}
            sessions={state.filteredArchivedSessions}
            displayProjectName={state.displayProjectName}
            onOpen={(session) => {
              state.setWorkspaceView("active");
              state.handleOpenSession(session);
            }}
            onRestore={(session) => {
              void state.sessionService
                ?.restoreSession(session.file)
                .then(() => {
                  state.setArchivedSessions((prev) => prev.filter((item) => item.file !== session.file));
                  state.navigationService?.showToast("已恢复对话", "info");
                })
                .catch((error) => {
                  const msg = errorMessage(error);
                  state.navigationService?.showToast(`恢复失败：${msg}`, "error");
                });
            }}
            onDelete={(session) => {
              void state.sessionService
                ?.deleteSession(session.file)
                .then(() => {
                  state.setArchivedSessions((prev) => prev.filter((item) => item.file !== session.file));
                  state.navigationService?.showToast("已删除对话", "info");
                })
                .catch((error) => {
                  const msg = errorMessage(error);
                  state.navigationService?.showToast(`删除失败：${msg}`, "error");
                });
            }}
          />
        ) : state.groups.length === 0 ? (
          <div className="sidebar-empty">
            <span>打开项目以开始</span>
            <button
              type="button"
              className="text-link"
              onClick={() => {
                void state.workspaceService?.pickFolder().then((selected) => {
                  if (selected) {
                    state.navigationService?.emitSidebarCommand({ type: "close-preview" });
                    state.navigationService?.navigate({ kind: "home", workspace: selected });
                  }
                });
              }}
            >
              选择文件夹
            </button>
          </div>
        ) : state.groupMode === "recent" ? (
          <div className="thread-list-recent">
            {groupSessionsByTimeBucket(visibleRecent, state.pinnedFiles).map((bucket) => (
              <section key={bucket.id} className="thread-bucket-section">
                <div className="thread-bucket-label">{bucket.label}</div>
                <div className="thread-list">
                  {bucket.sessions.map((session) =>
                    renderSessionRow(session, state.displayProjectName(session.cwd)),
                  )}
                </div>
              </section>
            ))}
            {state.trimmedQuery === "" && (hiddenRecentCount > 0 || canCollapseRecent) && (
              <button
                type="button"
                className="expand-threads"
                onClick={() => state.setRecentExpanded((prev) => !prev)}
              >
                {state.recentExpanded ? "收起" : `展开其余 ${hiddenRecentCount} 个会话`}
              </button>
            )}
          </div>
        ) : (
          state.groups.map(([workspace, allChats]) => {
            const chats = allChats.filter((session) => !isPinnedSession(session));
            if (state.trimmedQuery !== "" && allChats.length > 0 && chats.length === 0) return null;
            const cfg = state.projectConfigFor(workspace);
            const collapsed =
              state.trimmedQuery === "" &&
              state.collapsedProjects.some((p) => sameLocalPath(p, workspace));
            return (
              <CoreSidebarProjectSection
                key={workspace}
                workspace={workspace}
                chats={chats}
                projectName={state.displayProjectName(workspace)}
                projectPinned={cfg.pinned}
                isCurrentWorkspace={sameLocalPath(workspace, state.activeCwd)}
                isMenuOpen={
                  state.projectMenu !== null && sameLocalPath(state.projectMenu.workspace, workspace)
                }
                collapsed={collapsed}
                expanded={Boolean(state.expandedProjects[workspace])}
                trimmedQuery={state.trimmedQuery}
                isEditing={
                  state.editingProject !== null && sameLocalPath(state.editingProject, workspace)
                }
                aliasDraft={state.aliasDraft}
                runningSessionFiles={state.runningSessionFiles}
                approvalSessionFiles={state.approvalSessionFiles}
                isImportantSession={state.isImportantSession}
                onChangeAliasDraft={state.setAliasDraft}
                onCommitRename={state.handleCommitProjectRename}
                onCancelRename={() => state.setEditingProject(null)}
                onToggleCollapse={() => state.toggleCollapsedProject(workspace)}
                onSelectProject={() => {
                  state.setProjectMenu(null);
                  state.setThreadMenu(null);
                  if (collapsed) state.toggleCollapsedProject(workspace);
                  state.navigationService?.emitSidebarCommand({ type: "close-preview" });
                  state.workspaceService?.selectWorkspace(workspace);
                  state.navigationService?.navigate({ kind: "home", workspace });
                }}
                onNewProjectSession={() => {
                  state.setProjectMenu(null);
                  state.setThreadMenu(null);
                  state.navigationService?.emitSidebarCommand({ type: "close-preview" });
                  state.workspaceService?.selectWorkspace(workspace);
                  state.navigationService?.navigate({ kind: "home", workspace });
                }}
                onOpenProjectMenu={(event) => openSidebarProjectMenu(event, workspace, state)}
                onToggleExpand={() =>
                  state.setExpandedProjects((prev) => ({ ...prev, [workspace]: !prev[workspace] }))
                }
                renderSessionRow={(session) => renderSessionRow(session)}
              />
            );
          })
        )}
      </div>

      <SidebarContextMenus
        projectMenu={state.projectMenu}
        projectPinned={
          state.projectMenu !== null && state.projectConfigFor(state.projectMenu.workspace).pinned
        }
        projectItems={projectPluginItems}
        onTogglePinProject={state.handleTogglePinProject}
        onOpenProjectFolder={(workspace) => void state.workspaceService?.openInFileManager(workspace)}
        onCreateWorktree={state.handleCreateWorktree}
        onBeginRenameProject={(workspace) => {
          state.setEditingSessionFile(null);
          state.setEditingProject(workspace);
          state.setAliasDraft(state.displayProjectName(workspace));
        }}
        onArchiveProject={state.handleArchiveProject}
        onRemoveProject={state.handleRemoveProject}
        onCloseProjectMenu={() => state.setProjectMenu(null)}
        threadMenu={state.threadMenu}
        threadItems={threadPluginItems}
        pinnedFiles={state.pinnedFiles}
        onBeginRenameSession={(session) => {
          state.setEditingProject(null);
          state.setEditingSessionFile(session.file);
          state.setSessionTitleDraft(formatSessionTitle(session));
        }}
        onTogglePinned={state.togglePinned}
        onArchiveSession={state.handleArchiveSession}
        onDeleteSession={state.handleDeleteSession}
        onCloseThreadMenu={() => state.setThreadMenu(null)}
      />
    </>
  );
}
