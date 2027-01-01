/**
 * Built-in `web-preview` workbench pane (`BrowserPreviewTab`) & topbar toggle button (ADR 0023).
 *
 * Wired purely via `@qianji/client` Frontend Cordis Services with strict
 * `sanitizePreviewUrl` SSRF/same-origin/IPC-host protection.
 */
import { type ReactElement } from "react";
import {
  Globe
} from "lucide-react";
import {
  useFrontendService,
  useWorkbenchState,
  useWorkspaceState
} from "@qianji/client";
import type {
  SlotComponentProps,
  WorkbenchPaneSlotProps,
  WorkbenchSlotBaseProps,
} from "@qianji/client-slots";

/** Topbar toggle button registered onto `workbench.topbarControls` by `web-preview`. */
export function WebPreviewTopbarButton({
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement {
  const workbench = useWorkbenchState(ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const isOpen = workbench?.rightOpen && workbench.activeTab === "preview";

  return (
    <button
      type="button"
      data-wb-tab="preview"
      data-plugin-topbar="web-preview"
      className={`pid-wb-top-toggle${isOpen ? " active" : ""}`}
      title={isOpen ? "收起预览" : "网页预览 (Ctrl+T)"}
      aria-label="预览"
      aria-pressed={isOpen}
      onClick={() => workbenchService?.toggleTool("preview")}
    >
      <Globe size={15} strokeWidth={1.65} />
      <span>预览</span>
    </button>
  );
}

/** Keyed `"preview"` pane rendered inside `workbench.panes`. */
export function BrowserPreviewTab(
  props: SlotComponentProps<WorkbenchPaneSlotProps, "session-maybe">,
): ReactElement {
  const workspace = useWorkspaceState(props.ctx);
  const cwd = props.cwd ?? workspace?.cwd ?? "";
  return props.renderFactory(
    "host.workbench.webPreview",
    {
      cwd,
      ...(props.paneControls === undefined ? {} : { paneControls: props.paneControls }),
      ...(props.onHeaderPointerDown === undefined ? {} : { onHeaderPointerDown: props.onHeaderPointerDown }),
    },
  ) as ReactElement;
}
