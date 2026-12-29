/**
 * Built-in default `conversation.message` slot component (ADR 0023 `core-conversation`).
 */
import type { ReactNode } from "react";
import { Check, Info, Terminal } from "lucide-react";
import { useFrontendService, useThemeState, type UiToolCall } from "@qianji/client";
import { Markdown } from "@qianji/client-primitives";
import { ReusePrompt } from "./ReusePrompt";
import type {
  ConversationMessageSlotProps,
  SlotComponentProps,
} from "@qianji/client-slots";

export function CoreMessageItem({
  cwd: ownerCwd,
  sessionFile: ownerSessionFile,
  message,
  isStreaming = false,
  isLast = false,
  isLastUserTurn = true,
  turnStartedAt,
  footer,
  onRewind,
  onEditAndResend,
  sessionId,
  renderSlot,
  renderSlotChain,
  renderFactory,
}: SlotComponentProps<ConversationMessageSlotProps, "session">): ReactNode {
  const workbenchService = useFrontendService("workbenchService");
  const themeState = useThemeState();
  const resolvedCwd = ownerCwd ?? "";
  const resolvedSessionFile = ownerSessionFile ?? null;
  const density = themeState?.transcriptDensity ?? "normal";

  const openFileFromMarkdown = (filePath: string, line?: number) => {
    void workbenchService?.openFile(filePath, {
      ...(resolvedCwd !== "" ? { cwd: resolvedCwd } : {}),
      ...(typeof line === "number" && line > 0 ? { line } : {}),
    });
  };

  if (message.role === "terminal") {
    return (
      <article
        className={`dshc-flow message-row terminal-message ${message.isError ? "error" : ""}`}
        id={`message-${message.id}`}
        data-session-id={sessionId}
        data-message-id={message.id}
      >
        <div className="notice-heading">
          <Terminal size={14} /> 终端
        </div>
        <pre>{message.content}</pre>
      </article>
    );
  }

  if (message.role === "notice") {
    if (message.noticeKind === "continuation") {
      return (
        <div
          className="dshc-flow compaction-divider is-continuation"
          role="separator"
          id={`message-${message.id}`}
          data-session-id={sessionId}
          data-message-id={message.id}
        >
          <span>↻ {message.content}</span>
        </div>
      );
    }
    if (message.noticeKind === "goal-complete") {
      const newlineIdx = message.content.indexOf("\n");
      const objective = (newlineIdx >= 0 ? message.content.slice(0, newlineIdx) : message.content).trim();
      const notes = newlineIdx >= 0 ? message.content.slice(newlineIdx + 1).trim() : "";
      return (
        <div
          className="dshc-flow goal-complete-banner"
          role="status"
          id={`message-${message.id}`}
          data-session-id={sessionId}
          data-message-id={message.id}
        >
          <span className="goal-complete-badge">
            <Check size={14} strokeWidth={2} />
            <span>目标已达成</span>
          </span>
          <span className="goal-complete-objective">{objective}</span>
          {notes !== "" && <span className="goal-complete-notes">{notes}</span>}
        </div>
      );
    }
    if (message.noticeKind === "compaction" || message.noticeKind === "branch") {
      const label = message.noticeKind === "compaction" ? "上下文已压缩" : "会话已分叉";
      const detail = message.content.replace(/^(Context compacted|Branch summary)\s*/i, "").trim();
      return (
        <div
          className={`dshc-flow compaction-divider is-${message.noticeKind}`}
          role="separator"
          id={`message-${message.id}`}
          data-session-id={sessionId}
          data-message-id={message.id}
        >
          <span>{label}</span>
          {detail !== "" && density === "verbose" && <small>{detail}</small>}
        </div>
      );
    }
    return (
      <article
        className="dshc-flow message-row notice-message"
        id={`message-${message.id}`}
        data-session-id={sessionId}
        data-message-id={message.id}
      >
        <Info size={14} strokeWidth={1.75} aria-hidden="true" />
        <div className="notice-content">
          <Markdown content={message.content} cwd={resolvedCwd} onOpenFile={openFileFromMarkdown} />
        </div>
      </article>
    );
  }

  if (message.role === "user") {
    const messageActions = renderSlot("conversation.message.actions", {
      cwd: resolvedCwd,
      sessionFile: resolvedSessionFile,
      message,
      contentText: message.content,
    });
    return renderFactory("host.conversation.userMessage", {
      message,
      cwd: resolvedCwd,
      sessionFile: resolvedSessionFile,
      sessionId,
      isLastUserTurn,
      onRewind,
      onEditAndResend,
      extraSlotActions: (
        <>
          {onEditAndResend && resolvedSessionFile && (
            <ReusePrompt message={message} sessionFile={resolvedSessionFile} cwd={resolvedCwd} />
          )}
          {messageActions}
        </>
      ),
    });
  }

  const working = message.isStreaming === true || (isLast && isStreaming);

  const renderToolCall = (call: UiToolCall): ReactNode => {
    const state: "running" | "error" | "ok" = call.running ? "running" : call.isError ? "error" : "ok";
    return renderSlot(
      "conversation.toolCall",
      {
        cwd: resolvedCwd,
        sessionFile: resolvedSessionFile,
        call,
        state,
        messageId: message.id,
      },
      { key: call.name },
    );
  };

  const renderThinking = (thinking: string, running: boolean): ReactNode =>
    renderSlotChain("conversation.thinking", {
      cwd: resolvedCwd,
      sessionFile: resolvedSessionFile,
      message,
      thinking,
      isStreaming: running,
      ...(message.workSteps === undefined ? {} : { workSteps: message.workSteps }),
    });

  const renderActions = (contentText: string): ReactNode =>
    renderSlot("conversation.message.actions", {
      cwd: resolvedCwd,
      sessionFile: resolvedSessionFile,
      message,
      contentText,
    });

  return renderFactory("host.conversation.assistantMessage", {
    message,
    working,
    isLast,
    cwd: resolvedCwd,
    sessionFile: resolvedSessionFile,
    sessionId,
    ...(turnStartedAt === undefined ? {} : { turnStartedAt }),
    ...(footer === undefined ? {} : { footer }),
    renderToolCall,
    renderThinking,
    renderActions,
  });
}
