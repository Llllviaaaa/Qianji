/**
 * Built-in `code-review` workbench pane (`ReviewDiffTab`) & topbar toggle button (ADR 0023).
 *
 * Wired strictly via `@qianji/client` Frontend Cordis Services — zero internal
 * store imports or host component traversals.
 */
import { type ReactElement } from "react";
import {
  useFrontendService, useWorkbenchState,
  useWorkspaceState
} from "@qianji/client";
import type {
  SlotComponentProps,
  WorkbenchPaneSlotProps,
  WorkbenchSlotBaseProps,
} from "@qianji/client-slots";

function ChangesDiffIcon({ size = 15 }: { readonly size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.4" stroke="currentColor" strokeWidth="1.25" />
      <path d="M5.5 6H10.5M8 4.4V7.6" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      <path d="M5.5 10.6H10.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

/** Topbar toggle button registered onto `workbench.topbarControls` by `code-review`. */
export function CodeReviewTopbarButton({
  ctx,
}: SlotComponentProps<WorkbenchSlotBaseProps, "session-maybe">): ReactElement {
  const workbench = useWorkbenchState(ctx);
  const workbenchService = useFrontendService("workbenchService", ctx);
  const isOpen = workbench?.rightOpen && workbench.activeTab === "review";

  return (
    <button
      type="button"
      data-wb-tab="review"
      data-plugin-topbar="code-review"
      className={`pid-wb-top-toggle${isOpen ? " active" : ""}`}
      title={isOpen ? "收起改动" : "查看代码改动"}
      aria-label="改动"
      aria-pressed={isOpen}
      onClick={() => workbenchService?.toggleTool("review")}
    >
      <ChangesDiffIcon size={15} />
      <span>改动</span>
    </button>
  );
}

/** Keyed `"review"` pane rendered inside `workbench.panes`. */
export function ReviewDiffTab(
  props: SlotComponentProps<WorkbenchPaneSlotProps, "session-maybe">,
): ReactElement {
  const workspace = useWorkspaceState(props.ctx);
  const cwd = props.cwd ?? workspace?.cwd ?? "";
  return props.renderFactory("host.workbench.review", { cwd }) as ReactElement;
}
