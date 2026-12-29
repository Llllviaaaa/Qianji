import { localPathKey, sameLocalPath, errorMessage } from "@qianji/protocol";
import { memo, type MouseEvent as ReactMouseEvent } from "react";
import { useFrontendService, useMenusState, useNavigationState, useSessionState, useWorkspaceState } from "@qianji/client";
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
import { CoreSidebarSessionRow, SidebarThreadContext } from "./CoreSidebarSessionRow";
import { openSessionContextMenu } from "./sidebarSessionContextMenu";
import {
  formatSessionTitle,
  groupSessionsByTimeBucket,
  VISIBLE_RECENT_THREADS,
  visibleProjectSessions,
  type SidebarSessionItem,
} from "./sidebarHelpers";
import type { SidebarMenuPlacement } from "./sidebarPopover";
import { handleSidebarSearchKey } from "./sidebarSearch";
import { useCoreSidebarThreads, type SidebarThreadData } from "./useCoreSidebarThreads";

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

const EMPTY_LIST: readonly never[] = [];

// Token updates replace the full session snapshot. Keep the list subscribed
// only to catalog, navigation and activity fields that can change its rows.
export function CoreSidebarThreads(props: SlotComponentProps<SidebarThreadsSlotProps, "root">) {
  const sessions = useSessionState(props.ctx);
  const nav = useNavigationState(props.ctx);
  const workspace = useWorkspaceState(props.ctx);
  return (
    <SidebarThreadList
      ctx={props.ctx}
      searchQuery={props.searchQuery}
      activeCwd={props.cwd ?? workspace?.cwd ?? sessions?.cwd ?? ""}
      activeSessionFile={props.activeSessionFile === undefined ? sessions?.sessionFile ?? null : props.activeSessionFile}
      newTaskActive={(nav?.newTask ?? true) && (nav?.hubView ?? null) === null}
      sessions={sessions?.sessions ?? EMPTY_LIST}
      runningSessionFiles={sessions?.runningSessionFiles ?? EMPTY_LIST}
      approvalSessionFiles={sessions?.approvalSessionFiles ?? EMPTY_LIST}
      projects={workspace?.projects ?? EMPTY_LIST}
    />
  );
}

const SidebarThreadList = memo(function SidebarThreadList(props: SidebarThreadData) {
  const composer = useFrontendService("composerService", props.ctx);
  const hasDraft = (session: SidebarSessionItem) => Boolean(composer?.hasUnsentDraft(session.sessionId || session.file, session.cwd));
  const menuService = useFrontendService("menuService", props.ctx);
  useMenusState(props.ctx);
  const state = useCoreSidebarThreads(props);

  const renderSessionRow = (session: SidebarSessionItem, projectLabel?: string) => {
    const key = localPathKey(session.file);
    const isActive = state.activeKey === key;
    const isRunning = state.runningKeys.has(key);
    const isApproval = state.approvalKeys.has(key);
    const isPinned = state.pinnedKeys.has(key);
    const snippet = state.snippetByFile?.get(key);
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
              openSessionContextMenu(event, computeMenuPlacement(event, "context"), session, state, menuService),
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

  const showAllRecent = state.recentExpanded || state.trimmedQuery !== "";
  const searching = state.trimmedQuery !== "";
  const archived = state.workspaceView === "archived";
  const resultCount = archived
    ? state.filteredArchivedSessions.length
    : state.groups.reduce((total, [, chats]) => total + chats.length, 0);
  const noSearchResults = searching && resultCount === 0 &&
    (archived || state.groupMode === "recent" || state.groups.length === 0);
  const pending = state.searchPending || (archived && state.archivedLoading);
  const resultLabel = resultCount > 0 ? `${resultCount} 个会话` : `${state.groups.length} 个项目`;
  const showArchived = () => {
    state.setArchivedLoading(true);
    state.setWorkspaceView("archived");
    state.setFilterMenuOpen(false);
  };
  const { visible: visibleRecent, hiddenCount: hiddenRecentCount, expandLabel } = visibleProjectSessions(
    state.recentSessions,
    showAllRecent,
    state.isImportantSession,
    VISIBLE_RECENT_THREADS,
    state.groupMode === "recent" ? hasDraft : undefined,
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
    <SidebarThreadContext ctx={props.ctx} query={state.trimmedQuery}>
      {!archived && state.groupMode !== "recent" && !noSearchResults && (
        <CoreSidebarPinnedSection
          sessions={state.pinnedSessions}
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
          if (archived) {
            state.setWorkspaceView("active");
            state.setFilterMenuOpen(false);
          } else showArchived();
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

      {searching && (!noSearchResults || pending) && (
        <div className="sidebar-search-summary">
          <span role="status">
            {pending ? "正在搜索…" : resultLabel}
          </span>
          {!noSearchResults && <span>↑↓ 选择 · Enter 打开</span>}
        </div>
      )}
      <div
        className="sidebar-scroll"
        onKeyDown={handleSidebarSearchKey}
        data-dsh-claude-ws-view={state.workspaceView}
        onScroll={() => {
          if (state.projectMenu !== null) state.setProjectMenu(null);
          if (state.threadMenu !== null) state.setThreadMenu(null);
        }}
      >
        {noSearchResults ? pending ? null : (
          <div className="sidebar-empty">
            <span role="status">{archived ? "已归档会话中没有匹配项" : "当前会话和项目中没有匹配项"}</span>
            <button
              type="button"
              className="sidebar-search-switch"
              onClick={() => {
                if (archived) state.setWorkspaceView("active");
                else showArchived();
                state.navigationService?.emitSidebarCommand({ type: "focus-search" });
              }}
            >
              {archived ? "返回当前会话" : "搜索已归档会话"}
            </button>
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
            snippetByFile={state.snippetByFile}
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
            onDelete={state.handleDeleteSession}
          />
        ) : state.groups.length === 0 ? (
          <div className="sidebar-empty">
            <span>还没有项目</span>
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
            {state.recentSessions.length === 0 && (
              <div className="sidebar-empty">
                <span>暂无最近会话</span>
                <button type="button" className="text-link" onClick={() => state.selectGroupMode("project")}>
                  按项目查看
                </button>
              </div>
            )}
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
                {state.recentExpanded ? "收起" : expandLabel}
              </button>
            )}
          </div>
        ) : (
          state.groups.map(([workspace, allChats]) => {
            const chats = allChats.filter((session) => !state.pinnedKeys.has(localPathKey(session.file)));
            if (searching && allChats.length > 0 && chats.length === 0) return null;
            const cfg = state.projectConfigFor(workspace);
            const collapsed = !searching && state.collapsedKeys.has(localPathKey(workspace));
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
                hasDraft={hasDraft}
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
          state.setAliasDraft(state.projectName(workspace));
        }}
        onArchiveProject={state.handleArchiveProject}
        archiveCount={projectMenuChats.length}
        archivePending={pending}
        filtering={searching}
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
    </SidebarThreadContext>
  );
});
