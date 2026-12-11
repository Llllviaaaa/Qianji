/** Built-in `"files"` / `"editor"` / `"code"` workbench pane (ADR 0023). The view is the host's `host.workbench.codeWorkspace`. */
import { type ReactElement } from "react";
import {
  useWorkspaceState
} from "@qianji/client";
import {
  type SlotComponentProps, type WorkbenchPaneSlotProps
} from "@qianji/client-slots";

/** Core `"files"` / `"editor"` / `"code"` workbench pane. */
export function CoreCodeWorkspacePane({
  cwd: propCwd,
  renderFactory,
  ctx,
}: SlotComponentProps<WorkbenchPaneSlotProps, "session-maybe">): ReactElement {
  const workspace = useWorkspaceState(ctx);
  return (
    <div data-core-workbench-pane="files" style={{ display: "contents" }}>
      {renderFactory("host.workbench.codeWorkspace", { cwd: propCwd ?? workspace?.cwd ?? "" })}
    </div>
  );
}
