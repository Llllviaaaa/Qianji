import { useContext } from "react";
import { IntegratedTopbar } from "./IntegratedTopbar";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowLeft, ArrowRight, FolderClosed, Minus, Square, X } from "lucide-react";
import {
  useFrontendService,
  useNavigationState,
  useSessionState,
  useThemeState,
  useWorkspaceState,
} from "@qianji/client";
import type { CoreShellMenubarProps, SlotComponentProps } from "@qianji/client-slots";
import { sameLocalPath, localPathKey } from "@qianji/protocol";
import { CoreShellAppMenu } from "./CoreShellAppMenu";
import { DockLeftIcon } from "./shellHelpers";
import { useSlotRegistryVersion } from "./useSlotRegistryVersion";

export function CoreShellMenubar(props: SlotComponentProps<CoreShellMenubarProps, "root">) {
  const navigationService = useFrontendService("navigationService", props.ctx);

  const navSnap = useNavigationState(props.ctx);
  const sessionSnap = useSessionState(props.ctx);
  const workspaceSnap = useWorkspaceState(props.ctx);
  const themeSnap = useThemeState(props.ctx);

  const sessionBar = useContext(IntegratedTopbar);
  const slotsRegistry = props.ctx?.slots?.registry;
  useSlotRegistryVersion(slotsRegistry);
  const hasWorkbenchControls = (slotsRegistry?.getEntries("workbench.topbarControls").length ?? 0) > 0;

  const sidebarVisible = props.sidebarVisible ?? navSnap?.sidebarVisible ?? true;
  const settingsOpen = navSnap?.settingsOpen ?? false;
  const canNavigateBack = navSnap?.canGoBack ?? false;
  const canNavigateForward = navSnap?.canGoForward ?? false;
  const cwd = navSnap?.draftMode
    ? (workspaceSnap?.draftWorkspace || workspaceSnap?.cwd || sessionSnap?.cwd || "")
    : (workspaceSnap?.cwd || sessionSnap?.cwd || "");
  const sessionFile = sessionSnap?.sessionFile ?? null;

  const project = workspaceSnap?.projects.find(item => sameLocalPath(item.path, cwd));
  const projectName = !project && localPathKey(cwd).endsWith("/qianji/quick-chat")
    ? "" : project?.name || cwd.split(/[\\/]/).filter(Boolean).at(-1);
  const inChat = !settingsOpen && navSnap?.shellMode !== "bot" && !navSnap?.hubView;
  const title = navSnap?.draftMode || navSnap?.newTask ? "新对话" : props.title || "新对话";

  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const appWindow = isTauri ? getCurrentWindow() : null;

  // Workbench panels live on the Agent stage.
  const showWorkbenchStage = (action: () => void) => {
    navigationService?.closeSettings(() => {
      navigationService.setShellMode("agent");
      navigationService.setHubView(null);
      action();
    });
  };

  const handleToggleSidebar = () => {
    if (props.onToggleSidebar !== undefined) {
      props.onToggleSidebar();
    } else {
      navigationService?.toggleSidebar();
    }
  };

  const sidebarToggleLabel = sidebarVisible ? "隐藏侧栏" : "显示侧栏";
  const toggleSidebarShortcut = themeSnap?.shortcutToggleSidebar || "Ctrl+B";

  return (
    <div className="window-menubar" data-expanded={sidebarVisible} data-preferences={settingsOpen} data-tauri-drag-region="">
      <div className="window-menubar-left" data-tauri-drag-region="">
        <CoreShellAppMenu
          ctx={props.ctx}
          cwd={cwd}
          sessionFile={sessionFile}
          sidebarVisible={sidebarVisible}
          onToggleSidebar={handleToggleSidebar}
          showWorkbenchStage={showWorkbenchStage}
          onCloseWindow={() => void appWindow?.close()}
        />
        <button
          type="button"
          className="window-nav-button"
          data-sidebar-toggle=""
          onClick={handleToggleSidebar}
          title={`${sidebarToggleLabel} (${toggleSidebarShortcut})`}
          aria-label={sidebarToggleLabel}
        >
          <DockLeftIcon open={sidebarVisible} size={15} />
        </button>
        <button
          type="button"
          className="window-nav-button"
          disabled={!settingsOpen && !canNavigateBack}
          onClick={() => {
            if (settingsOpen) navigationService?.closeSettings();
            else navigationService?.goBack();
          }}
          title="后退"
          aria-label="后退"
        >
          <ArrowLeft size={15} strokeWidth={1.6} />
        </button>
        <button
          type="button"
          className="window-nav-button"
          disabled={settingsOpen || !canNavigateForward}
          onClick={() => navigationService?.goForward()}
          title="前进"
          aria-label="前进"
        >
          <ArrowRight size={15} strokeWidth={1.6} />
        </button>

      </div>

      <div className="window-menubar-center" data-tauri-drag-region="">
        {inChat && <div className="qj-window-path" data-tauri-drag-region="">
          {projectName && <>
            <FolderClosed size={15} strokeWidth={1.65} aria-hidden="true" />
            <span>{projectName}</span><i aria-hidden="true">/</i>
          </>}
          {sessionBar ?? (navSnap?.newTask !== false ? <strong>{title}</strong> : null)}
        </div>}
      </div>

      <div className="window-menubar-right" data-tauri-drag-region="">
        {!settingsOpen && hasWorkbenchControls && (
          <div
            className="pid-wb-topbar-controls"
            role="toolbar"
            aria-label="工作区面板开关"
            onClickCapture={() => {
              if (navSnap?.hubView !== null && navSnap?.hubView !== undefined) {
                navigationService?.setHubView(null);
              }
            }}
          >
            {props.renderSlot("workbench.topbarControls", { cwd, sessionFile })}
          </div>
        )}
        <div className="window-controls">
          <button
            type="button"
            className="window-control"
            onClick={() => void appWindow?.minimize()}
            title="最小化"
            aria-label="最小化窗口"
          >
            <Minus size={15} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            className="window-control"
            onClick={() => void appWindow?.toggleMaximize()}
            title="最大化或还原"
            aria-label="最大化或还原窗口"
          >
            <Square size={12} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            className="window-control close"
            onClick={() => void appWindow?.close()}
            title="关闭"
            aria-label="关闭窗口"
          >
            <X size={16} strokeWidth={1.6} />
          </button>
        </div>
      </div>
    </div>
  );
}
