/**
 * Built-in default slot components for `conversation.approvalDialog` and
 * `conversation.turnFooter` (ADR 0023 `core-conversation`).
 */
import { type ReactNode } from "react";
import { useWorkspaceState } from "@qianji/client";
import { useSlotScope } from "@qianji/client-slots";
import type {
  ConversationApprovalDialogSlotProps,
  ConversationTurnFooterSlotProps,
  SlotComponentProps,
} from "@qianji/client-slots";

/* ── conversation.approvalDialog: ExtensionDialog ── */

export function CoreApprovalDialog({
  request,
  onAnswer,
  renderFactory,
}: SlotComponentProps<ConversationApprovalDialogSlotProps, "session">): ReactNode {
  // These requests carry no question, so no dialog is shown for them.
  if (
    request.method === "notify" ||
    request.method === "setStatus" ||
    request.method === "setWidget" ||
    request.method === "setTitle" ||
    request.method === "set_editor_text"
  ) {
    return null;
  }
  return renderFactory("host.conversation.approvalDialog", { request, onAnswer });
}

/* ── conversation.turnFooter: SessionChangeCard ── */

export function CoreSessionChangeCard({
  cwd: ownerCwd,
  renderFactory,
}: SlotComponentProps<ConversationTurnFooterSlotProps, "session">): ReactNode {
  const workspaceState = useWorkspaceState();
  if (useSlotScope().isolated) return null;
  return renderFactory("host.conversation.sessionChangeCard", { cwd: ownerCwd ?? workspaceState?.cwd ?? "" });
}
