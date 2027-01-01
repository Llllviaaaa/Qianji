import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  useFrontendService,
  useNavigationState,
  useSessionState,
  useThemeState,
  useWorkbenchState,
  useWorkspaceState,
} from "@qianji/client";
import type { CoreRootSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { IntegratedTopbar } from "./IntegratedTopbar";
import { CoreShellGlobalChrome, CoreShellStatusbar } from "./CoreShellChrome";
import { isCollapsibleNarrowViewport } from "./narrowViewport";
import {
  clampPanelSize,
  resolveActiveSessionTitle,
  SIDEBAR_BOUNDS,
  WORKSPACE_PANEL_BOUNDS,
} from "./shellHelpers";
import { useCorePanelResize } from "./useCorePanelResize";
import { useDismissMenu } from "./useDismissMenu";
import { useSlotRegistryVersion } from "./useSlotRegistryVersion";

export function CoreShellRoot(props: SlotComponentProps<CoreRootSlotProps, "root">) {
  const { renderSlot, renderSlotChain, renderFactory, ctx } = props;

  const navigationService = useFrontendService("navigationService", ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const themeService = useFrontendService("themeService", ctx);

  const navSnap = useNavigationState(ctx);
  const sessionSnap = useSessionState(ctx);
  const workspaceSnap = useWorkspaceState(ctx);
  const workbenchSnap = useWorkbenchState(ctx);
  const themeSnap = useThemeState(ctx);

  const slotsRegistry = ctx?.slots?.registry;
  useSlotRegistryVersion(slotsRegistry);

  const [sidebarHoverPreview, setSidebarHoverPreview] = useState(false);
  const [hoverCloseScheduled, setHoverCloseScheduled] = useState(false);
  const [sidebarSearchActive, setSidebarSearchActive] = useState(false);

  const sidebarPinned = navSnap?.sidebarVisible ?? true;
  const storedSidebarWidth = navSnap?.sidebarWidth ?? SIDEBAR_BOUNDS.fallback;
  const settingsOpen = navSnap?.settingsOpen ?? false;
  const hubView = navSnap?.hubView ?? null;
  const draftMode = navSnap?.draftMode ?? true;
  const activeRoute = navSnap?.activeRoute ?? { kind: "home" as const, workspace: workspaceSnap?.cwd ?? "" };

  const effectiveCwd = draftMode
    ? (workspaceSnap?.draftWorkspace || workspaceSnap?.cwd || sessionSnap?.cwd || "")
    : (workspaceSnap?.cwd || sessionSnap?.cwd || workspaceSnap?.draftWorkspace || "");
  const sessionFile = sessionSnap?.sessionFile ?? null;
  const rightOpen = workbenchSnap?.rightOpen ?? false;
  const bottomOpen = workbenchSnap?.bottomOpen ?? false;
  const layoutScale = themeSnap?.resolvedScale ?? 1;

  // Only adapt the default. User-resized sidebars keep their stored width.
  const [viewportWidth, setViewportWidth] = useState(() => typeof window === "undefined" ? 1440 : window.innerWidth);
  const sidebarWidth = storedSidebarWidth === SIDEBAR_BOUNDS.fallback
    ? Math.round(Math.max(202, Math.min(storedSidebarWidth, (viewportWidth / layoutScale - 216) / 4)))
    : storedSidebarWidth;

  const [isNarrowViewport, setIsNarrowViewport] = useState(() => {
    if (typeof window === "undefined") return false;
    return isCollapsibleNarrowViewport(window.innerWidth, window.innerHeight, layoutScale);
  });

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const syncViewport = () => {
      if (window.innerWidth <= 0 || window.innerHeight <= 0) return;
      setViewportWidth(window.innerWidth);
      setIsNarrowViewport(isCollapsibleNarrowViewport(window.innerWidth, window.innerHeight, layoutScale));
    };
    const raf = typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame(syncViewport)
      : null;
    window.addEventListener("resize", syncViewport);
    return () => {
      if (raf !== null && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(raf);
      }
      window.removeEventListener("resize", syncViewport);
    };
  }, [layoutScale]);

  const botAvailable = (slotsRegistry?.getFactoryCandidates("bot.stage").length ?? 0) > 0;
  const effectiveShellMode = botAvailable && navSnap?.shellMode === "bot" ? "bot" : "agent";
  const isBotMode = effectiveShellMode === "bot";

  // A full page (scheduled tasks, plugins) takes the list column and the workbench; the rail stays.
  const pageOpen = !isBotMode && hubView !== null;
  const sidebarVisible = sidebarPinned && !isNarrowViewport && !pageOpen;

  const resolvedTitle = useMemo(
    () =>
      resolveActiveSessionTitle({
        sessions: sessionSnap?.sessions ?? [],
        sessionFile,
        sessionId: sessionSnap?.sessionId ?? null,
        sessionName: sessionSnap?.sessionName ?? null,
        messages: sessionSnap?.messages ?? [],
      }),
    [sessionFile, sessionSnap?.messages, sessionSnap?.sessionId, sessionSnap?.sessionName, sessionSnap?.sessions],
  );

  // Sync window focus chrome & desktop layout styling attribute.
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return undefined;
    const rootEl = document.documentElement;
    document.body?.setAttribute("data-dsh-claude-style", "");
    const syncWindowBlur = () => {
      rootEl.toggleAttribute("data-window-blur", !document.hasFocus());
    };
    syncWindowBlur();
    window.addEventListener("focus", syncWindowBlur);
    window.addEventListener("blur", syncWindowBlur);
    return () => {
      window.removeEventListener("focus", syncWindowBlur);
      window.removeEventListener("blur", syncWindowBlur);
    };
  }, []);

  // Apply active appearance palette & UI scale through themeService whenever theme snapshot updates.
  useEffect(() => {
    themeService?.applyToDocument();
  }, [themeService, themeSnap]);

  useEffect(() => {
    if (!hoverCloseScheduled || typeof window === "undefined") return undefined;
    const timer = window.setTimeout(() => {
      setHoverCloseScheduled(false);
      setSidebarHoverPreview(false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [hoverCloseScheduled]);

  const cancelHoverClose = useCallback(() => {
    setHoverCloseScheduled(false);
  }, []);

  const showHoverPreview = useCallback(() => {
    setHoverCloseScheduled(false);
    setSidebarHoverPreview(true);
  }, []);

  const scheduleHoverClose = useCallback(() => {
    if (sidebarSearchActive) return;
    if (typeof window === "undefined") {
      setSidebarHoverPreview(false);
      setHoverCloseScheduled(false);
      return;
    }
    setHoverCloseScheduled(true);
  }, [sidebarSearchActive]);

  const handleToggleSidebar = useCallback(() => {
    setHoverCloseScheduled(false);
    if (isNarrowViewport) {
      setSidebarHoverPreview((prev) => !prev);
      return;
    }
    setSidebarHoverPreview(false);
    if (pageOpen) {
      navigationService?.setHubView(null);
      navigationService?.setSidebarVisible(true);
      return;
    }
    navigationService?.toggleSidebar();
  }, [isNarrowViewport, navigationService, pageOpen]);

  useEffect(() => {
    if (navigationService === undefined) return undefined;
    return navigationService.onSidebarCommand((command) => {
      switch (command.type) {
        case "pin":
          setHoverCloseScheduled(false);
          setSidebarHoverPreview(false);
          navigationService.setSidebarVisible(true);
          return true;
        case "close-preview":
          setHoverCloseScheduled(false);
          setSidebarHoverPreview(false);
          return true;
        case "toggle-request":
          handleToggleSidebar();
          return true;
        case "open-search": {
          setHoverCloseScheduled(false);
          if (pageOpen) navigationService.setHubView(null);
          if (!sidebarPinned || isNarrowViewport) {
            setSidebarHoverPreview(true);
          }
          navigationService.markSidebarSearchPending();
          const dispatchSearch = () => {
            navigationService.emitSidebarCommand({ type: "focus-search" });
          };
          if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
            window.requestAnimationFrame(() => window.requestAnimationFrame(dispatchSearch));
          } else {
            dispatchSearch();
          }
          return true;
        }
        case "set-search-active":
          setSidebarSearchActive(command.active);
          if (command.active) setHoverCloseScheduled(false);
          return true;
        default:
          return false;
      }
    });
  }, [handleToggleSidebar, isNarrowViewport, navigationService, pageOpen, sidebarPinned]);

  // Dismiss hover-preview sidebar on outside pointerdown or Escape.
  useDismissMenu(sidebarHoverPreview && !sidebarVisible, ".primary-sidebar-panel, [data-sidebar-toggle], .sidebar-hover-zone", () => {
    setHoverCloseScheduled(false);
    setSidebarHoverPreview(false);
  });

  const handleSidebarWidthChange = useCallback(
    (nextWidth: number) => {
      navigationService?.setSidebarWidth(clampPanelSize(nextWidth, SIDEBAR_BOUNDS));
    },
    [navigationService],
  );

  const [fallbackWorkspaceWidth, setFallbackWorkspaceWidth] = useState(WORKSPACE_PANEL_BOUNDS.fallback);
  const workspacePanelWidth = workbenchSnap?.workspacePanelWidth ?? fallbackWorkspaceWidth;
  const handleWorkspacePanelWidthChange = useCallback(
    (nextWidth: number) => {
      if (workbenchService !== undefined) {
        workbenchService.setWorkspacePanelWidth(nextWidth);
      } else {
        setFallbackWorkspaceWidth(nextWidth);
      }
    },
    [workbenchService],
  );

  const resize = useCorePanelResize({
    sidebarWidth,
    sidebarVisible,
    workspacePanelWidth,
    layoutScale,
    onSidebarWidthChange: handleSidebarWidthChange,
    onWorkspacePanelWidthChange: handleWorkspacePanelWidthChange,
  });

  const listPreview = !sidebarVisible && sidebarHoverPreview;
  // A replacement for either slot keeps its own stage and lifecycle.
  const combineTitle = !settingsOpen && !isBotMode && !pageOpen && navSnap?.newTask === false
    && (["shell.menubar", "shell.topbar"] as const).every(slot =>
      slotsRegistry?.getEntries(slot).every(entry => entry.pluginId === "core-shell"));
  const sessionBar = renderSlot("shell.topbar", { cwd: effectiveCwd, sessionFile, title: resolvedTitle });
  const hasSlotStatusbarItems = (slotsRegistry?.getEntries("shell.statusbar").length ?? 0) > 0;

  return (
    <div
      className="app-shell codex-shot"
      data-core-plugin="core-shell"
      data-shell-mode={effectiveShellMode}
      data-page-open={pageOpen ? "true" : undefined}
      data-bot-available={botAvailable ? "true" : undefined}
      data-safe-mode={props.safeMode ? "true" : undefined}
      style={{ ["--sidebar-width" as string]: `${sidebarWidth}px` }}
    >
      <IntegratedTopbar.Provider value={combineTitle ? sessionBar : null}>
        {renderSlot("shell.menubar", {
          title: resolvedTitle,
          sidebarVisible,
          onToggleSidebar: handleToggleSidebar,
        })}
      </IntegratedTopbar.Provider>

      <div
        className="workspace-shell"
        inert={settingsOpen}
        aria-hidden={settingsOpen || undefined}
        style={{
          ["--sidebar-width" as string]: `${sidebarWidth}px`,
          ["--workspace-panel-width" as string]: `${resize.workspacePanelWidth}px`,
        }}
      >
        {!sidebarVisible && !settingsOpen && (
          <div
            aria-hidden="true"
            className="sidebar-hover-zone"
            onMouseEnter={showHoverPreview}
            onMouseLeave={scheduleHoverClose}
          />
        )}

        <div
          className={`primary-sidebar-panel${sidebarVisible ? " open" : ""}${listPreview ? " hover-preview" : ""}`}
          data-panel=""
          data-sidebar-panel-state={sidebarVisible ? "pinned" : listPreview ? "preview" : "closed"}
          onMouseEnter={cancelHoverClose}
          onMouseLeave={!sidebarVisible ? scheduleHoverClose : undefined}
        >
          {renderSlot("shell.sidebar", {
            visible: sidebarVisible,
            listOpen: sidebarVisible || listPreview,
            width: sidebarWidth,
            onResize: handleSidebarWidthChange,
          })}
        </div>

        {sidebarVisible && (
          <div
            className="sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整侧栏宽度"
            aria-valuemin={SIDEBAR_BOUNDS.min}
            aria-valuemax={SIDEBAR_BOUNDS.max}
            aria-valuenow={Math.round(sidebarWidth)}
            tabIndex={0}
            onPointerDown={resize.beginSidebarResize}
            onKeyDown={resize.resizeSidebarWithKeyboard}
          />
        )}

        <div className="work-surface">
          <div className="stage-canvas">
            {!combineTitle && sessionBar}

            <div className="work-body">
              <main className="main-stage">
                {renderSlotChain("shell.stage", {
                  route: activeRoute,
                  cwd: effectiveCwd,
                  sessionFile,
                  hubView,
                  draftMode,
                })}
              </main>
            </div>

            {renderSlot("shell.workbench.bottom", {
              cwd: effectiveCwd,
              sessionFile,
              open: bottomOpen,
              activeTab: workbenchSnap?.activeBottomTab ?? "terminal",
            })}

            <CoreShellStatusbar
              effectiveCwd={effectiveCwd}
              sessionFile={sessionFile}
              renderSlot={renderSlot}
              hasSlotStatusbarItems={hasSlotStatusbarItems}
            />
          </div>

          {renderSlot("shell.workbench.right", {
            cwd: effectiveCwd,
            sessionFile,
            open: rightOpen,
            maximized: workbenchSnap?.rightMaximized ?? false,
          })}

          {botAvailable && (
            <div className="qj-stage-pane-bot" aria-hidden={!isBotMode}>
              {renderFactory("bot.stage", { active: isBotMode, cwd: effectiveCwd })}
            </div>
          )}
        </div>
      </div>

      <CoreShellGlobalChrome
        ctx={ctx}
        effectiveCwd={effectiveCwd}
        sessionFile={sessionFile}
        renderSlot={renderSlot}
      />
    </div>
  );
}
