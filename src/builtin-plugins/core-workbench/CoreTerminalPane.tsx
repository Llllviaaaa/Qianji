/**
 * Built-in `"terminal"` workbench pane & bottom terminal tab (`CoreTerminalPane`, ADR 0023).
 *
 * Uses xterm.js (`@xterm/xterm`) + Tauri PTY commands when running inside the
 * desktop shell, and degrades cleanly in browser/SSR/headless test environments.
 */
import { type ReactElement } from "react";
import { useWorkspaceState } from "@qianji/client";
import type {
  SlotComponentProps,
  WorkbenchBottomTabSlotProps,
  WorkbenchPaneSlotProps,
} from "@qianji/client-slots";

/** Right-workbench keyed `"terminal"` pane. */
export function CoreTerminalPane({
  cwd: propCwd,
  active,
  renderFactory,
  ctx,
}: SlotComponentProps<WorkbenchPaneSlotProps, "session-maybe">): ReactElement {
  const workspace = useWorkspaceState(ctx);
  const cwd = propCwd ?? workspace?.cwd ?? "";
  return renderFactory("host.workbench.terminal", { cwd, visible: active, compactHeader: true }) as ReactElement;
}

/** Bottom-drawer keyed `"terminal"` tab. */
export function CoreBottomTerminalTab({
  cwd: propCwd,
  active,
  renderFactory,
  ctx,
}: SlotComponentProps<WorkbenchBottomTabSlotProps, "session-maybe">): ReactElement {
  const workspace = useWorkspaceState(ctx);
  const cwd = propCwd ?? workspace?.cwd ?? "";
  return renderFactory("host.workbench.terminal", { cwd, visible: active, compactHeader: false }) as ReactElement;
}
