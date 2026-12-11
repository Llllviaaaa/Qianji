/** Built-in `intelligent-ui` workbench canvas pane (ADR 0023). The view is the host's `host.intelligentUi.canvas`. */
import { type ReactElement } from "react";
import type { SlotComponentProps, WorkbenchPaneSlotProps } from "@qianji/client-slots";

/** Keyed `"intelligent-ui-canvas"` pane registered onto `workbench.panes`. */
export function IntelligentUiCanvasTab({
  renderFactory,
}: SlotComponentProps<WorkbenchPaneSlotProps, "session-maybe">): ReactElement {
  return (
    <div data-feature-pane="intelligent-ui" style={{ display: "contents" }}>
      {renderFactory("host.intelligentUi.canvas", {})}
    </div>
  );
}
