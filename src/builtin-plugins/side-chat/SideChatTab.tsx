/**
 * Built-in `side-chat` workbench pane (`SideChatTab`) & topbar toggle button (ADR 0023).
 * The chat itself is the host view `host.workbench.sideChat`.
 */
import { type ReactElement } from "react";
import { MessageSquare } from "lucide-react";
import {
  useFrontendService, useSessionState,
  useWorkbenchState,
  useWorkspaceState
} from "@qianji/client";
import {
  type SlotComponentProps,
  type WorkbenchPaneSlotProps,
  type WorkbenchSlotBaseProps
} from "@qianji/client-slots";

/** Topbar toggle button registered onto `workbench.topbarControls` by `side-chat`. */
export function SideChatTopbarButton({
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement {
  const workbench = useWorkbenchState(ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const isOpen = (workbench?.openPanes ?? []).includes("side-chat");

  return (
    <button
      type="button"
      data-wb-tab="side-chat"
      data-plugin-topbar="side-chat"
      className={`pid-wb-top-toggle${isOpen ? " active" : ""}`}
      title={isOpen ? "关闭侧边对话" : "打开侧边对话 (Ctrl+Alt+S)"}
      aria-label="侧边对话"
      aria-pressed={isOpen}
      onClick={() => workbenchService?.togglePane("side-chat")}
    >
      <MessageSquare size={14} strokeWidth={1.65} />
    </button>
  );
}

/** Keyed `"side-chat"` pane rendered inside `workbench.panes`, bound to an isolated `<SessionArea>`. */
export function SideChatTab({
  cwd: propCwd,
  sessionFile: propSessionFile,
  active,
  renderFactory,
  ctx,
}: SlotComponentProps<WorkbenchPaneSlotProps, "session-maybe">): ReactElement {
  const session = useSessionState(ctx);
  const workspace = useWorkspaceState(ctx);
  const sessionFile = propSessionFile !== undefined ? propSessionFile : (session?.sessionFile ?? null);
  const cwd = propCwd ?? workspace?.cwd ?? session?.cwd ?? "";
  return (
    <div className="pid-wb-sidechat-host" data-feature-pane="side-chat" hidden={!active}>
      {renderFactory("host.workbench.sideChat", { cwd, sessionFile, active })}
    </div>
  );
}
