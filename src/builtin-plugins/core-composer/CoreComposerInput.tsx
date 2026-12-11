/**
 * Built-in default `composer.input` slot component (ADR 0023 `core-composer`).
 *
 * Syncs draft edits with `composerService` while also holding local React
 * state so draft text survives both `overlay: true` chain takeover under
 * `display: none` and standalone rendering.
 */
import { type ReactNode } from "react";
import type { ComposerInputSlotProps, SlotComponentProps } from "@qianji/client-slots";
import {
  resolveComposerSessionKey
} from "./composerHelpers";

export function CoreComposerInput({
  cwd = "",
  placeholder = "输入消息…",
  disabled = false,
  sessionKey,
  sessionFile,
  sessionId,
  isolated = false,
  quickChat = false,
  onSubmit,
  renderFactory,
}: SlotComponentProps<ComposerInputSlotProps, "session-maybe">): ReactNode {
  const resolvedKey = resolveComposerSessionKey(sessionKey, sessionId, sessionFile);
  return renderFactory(
    "host.composer.input",
    {
      cwd,
      sessionFile: sessionFile ?? null,
      sessionKey: resolvedKey,
      sessionId: sessionId ?? null,
      placeholder,
      disabled,
      isolated,
      quickChat,
      ...(onSubmit === undefined ? {} : { onSubmit }),
    },
  );
}
