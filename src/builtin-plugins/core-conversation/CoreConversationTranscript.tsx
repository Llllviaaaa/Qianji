/**
 * Built-in `conversation.turn` and `conversation.transcript` slot components
 * (ADR 0023 `core-conversation`).
 */
import { createContext, memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronUp, LoaderCircle } from "lucide-react";
import {
  useFrontendService,
  useLocaleState,
  useSessionHandle,
  useSessionState,
  useThemeState,
  useWorkspaceState,
  type UiMessage,
} from "@qianji/client";
import type {
  ConversationTranscriptSlotProps,
  ConversationTurnSlotProps,
  SlotComponentProps,
} from "@qianji/client-slots";
import { useSlotScope } from "@qianji/client-slots";
import { groupMessagesIntoTurns, type ConversationTurnGroup } from "./conversationHelpers";
import { TurnNavigator } from "./TurnNavigator";

const EMPTY_MESSAGES: readonly UiMessage[] = [];
const INITIAL_VISIBLE_TURNS = 80;

// Share a handle for actions instead of subscribing every visible turn to
// the full streaming snapshot. Custom transcript owners still get a fallback.
const TranscriptHandle = createContext<{
  sessionId: string;
  handle: ReturnType<typeof useSessionHandle>["handle"];
} | null>(null);

const TurnSlot = memo(function TurnSlot({
  turn, cwd, sessionFile, isStreaming, isLastUserTurn, renderSlotChain,
}: {
  turn: ConversationTurnGroup;
  cwd: string;
  sessionFile: string | null;
  isStreaming: boolean;
  isLastUserTurn: boolean;
  renderSlotChain: SlotComponentProps<ConversationTranscriptSlotProps, "session">["renderSlotChain"];
}): ReactNode {
  return renderSlotChain("conversation.turn", {
    cwd,
    sessionFile,
    turnIndex: turn.turnIndex,
    ...(turn.userMessage === undefined ? {} : { userMessage: turn.userMessage }),
    assistantMessages: turn.assistantMessages,
    isStreaming,
    isLastTurn: turn.isLastTurn,
    isLastUserTurn,
  });
});

export function CoreConversationTurn({
  cwd,
  sessionFile,
  turnIndex,
  userMessage,
  assistantMessages,
  isStreaming,
  isLastTurn,
  isLastUserTurn = isLastTurn,
  sessionId,
  renderSlot,
  renderSlotChain,
}: SlotComponentProps<ConversationTurnSlotProps, "session">): ReactNode {
  const sessionService = useFrontendService("sessionService");
  const composerService = useFrontendService("composerService");
  const navigationService = useFrontendService("navigationService");
  const parent = useContext(TranscriptHandle);
  const shared = parent?.sessionId === sessionId ? parent : null;
  const standalone = useSessionHandle(shared === null ? sessionId : null);
  const handle = shared === null ? standalone.handle : shared.handle;
  // The smart rewind controller and its checkpoint restore act on the main workspace.
  const { isolated } = useSlotScope();
  const canRewind = !isolated && composerService?.hasRewindHandler() === true;

  const handleRewind = useCallback(
    (message: UiMessage) => {
      if (isStreaming) {
        navigationService?.showToast("请等待当前回复完成后再回退消息", "warning");
        return;
      }
      if (composerService !== undefined && composerService.hasRewindHandler()) {
        void composerService.tryHandleRewind(message);
        return;
      }
      if (message.entryId === undefined) return;
      if (handle !== null) {
        void handle.rewind(message.entryId);
      } else {
        void sessionService?.rewind(message.entryId);
      }
    },
    [composerService, handle, isStreaming, navigationService, sessionService],
  );

  const handleEditAndResend = useCallback(
    (entryId: string, text: string) => {
      if (isStreaming) {
        navigationService?.showToast("请等待当前回复完成后再编辑消息", "warning");
        return;
      }
      if (handle !== null) {
        void handle.editAndResend(entryId, text);
      } else {
        void sessionService?.editAndResend(entryId, text);
      }
    },
    [handle, isStreaming, navigationService, sessionService],
  );

  let lastAssistantIdx = -1;
  for (let i = assistantMessages.length - 1; i >= 0; i -= 1) {
    if (assistantMessages[i]?.role === "assistant") {
      lastAssistantIdx = i;
      break;
    }
  }
  const lastAssistant = lastAssistantIdx >= 0 ? assistantMessages[lastAssistantIdx] : undefined;
  const footerMessage = lastAssistant ?? userMessage;
  const turnFooterNode =
    isLastTurn && !isStreaming && footerMessage !== undefined
      ? renderSlot("conversation.turnFooter", {
          cwd,
          sessionFile,
          message: footerMessage,
          ...(footerMessage.durationMs === undefined ? {} : { durationMs: footerMessage.durationMs }),
        })
      : undefined;

  return (
    <div
      className="conversation-turn"
      data-slot="conversation.turn"
      data-turn-index={turnIndex}
      data-session-id={sessionId}
    >
      {userMessage !== undefined &&
        renderSlotChain("conversation.message", {
          cwd,
          sessionFile,
          message: userMessage,
          isStreaming: false,
          isLast: isLastTurn && assistantMessages.length === 0,
          isLastUserTurn,
          ...(canRewind ? { onRewind: handleRewind } : {}),
          ...(!isolated ? { onEditAndResend: handleEditAndResend } : {}),
        })}

      {assistantMessages.map((msg, idx) => (
        <div key={msg.id} style={{ display: "contents" }}>
          {renderSlotChain("conversation.message", {
            cwd,
            sessionFile,
            message: msg,
            isStreaming: isStreaming && isLastTurn && idx === lastAssistantIdx,
            isLast: isLastTurn && idx === lastAssistantIdx,
            ...(userMessage === undefined ? {} : { turnStartedAt: userMessage.timestamp }),
            ...(idx === lastAssistantIdx && turnFooterNode !== undefined ? { footer: turnFooterNode } : {}),
          })}
        </div>
      ))}

      {lastAssistantIdx < 0 && turnFooterNode !== undefined && (
        <div className="dshc-turn-footer">{turnFooterNode}</div>
      )}
    </div>
  );
}

export function CoreConversationTranscript({
  cwd: ownerCwd,
  sessionFile: ownerSessionFile,
  messages: ownerMessages,
  isStreaming: ownerStreaming,
  isCompacting: ownerCompacting,
  retryStatus: ownerRetryStatus,
  compact = false,
  sessionId,
  renderSlotChain,
}: SlotComponentProps<ConversationTranscriptSlotProps, "session">): ReactNode {
  const sessionState = useSessionState();
  const workspaceState = useWorkspaceState();
  const themeState = useThemeState();
  const english = useLocaleState()?.locale === "en";
  const { handle, snapshot: handleSnap } = useSessionHandle(sessionId);
  const sharedHandle = useMemo(() => ({ sessionId, handle }), [sessionId, handle]);
  const rootRef = useRef<HTMLDivElement>(null);
  const pagingAnchor = useRef<{ scroller: Element; top: number; height: number } | null>(null);

  const matchesActiveMain =
    sessionState !== undefined &&
    (sessionId === "active" ||
      sessionId === sessionState.sessionId ||
      sessionId === sessionState.sessionFile);

  const messages =
    ownerMessages ??
    (handleSnap !== null
      ? handleSnap.messages
      : matchesActiveMain
        ? sessionState.messages
        : EMPTY_MESSAGES);
  const isStreaming =
    ownerStreaming ??
    (handleSnap !== null
      ? handleSnap.isStreaming
      : matchesActiveMain
        ? sessionState.isStreaming
        : false);
  const isCompacting =
    ownerCompacting ??
    (handleSnap !== null
      ? handleSnap.isCompacting
      : matchesActiveMain
        ? sessionState.isCompacting
        : false);
  const retryStatus =
    ownerRetryStatus !== undefined
      ? ownerRetryStatus
      : handleSnap !== null
        ? handleSnap.retryStatus
        : matchesActiveMain
          ? sessionState.retryStatus
          : null;

  const resolvedCwd = ownerCwd ?? handleSnap?.cwd ?? sessionState?.cwd ?? workspaceState?.cwd ?? "";
  const resolvedSessionFile =
    ownerSessionFile !== undefined
      ? ownerSessionFile
      : handleSnap !== null
        ? handleSnap.sessionFile
        : matchesActiveMain
          ? sessionState.sessionFile
          : null;
  const density = themeState?.transcriptDensity ?? "normal";

  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_TURNS);
  // Saved history is visible before the runtime id arrives. Preserve the turn picker,
  // keyboard focus and paging across that handoff, but reset on a real thread switch.
  const threadKey = matchesActiveMain ? resolvedSessionFile || sessionId : sessionId;
  const [pagedSessionId, setPagedSessionId] = useState(threadKey);
  if (pagedSessionId !== threadKey) {
    setPagedSessionId(threadKey);
    setVisibleCount(INITIAL_VISIBLE_TURNS);
  }

  const visibleTurns = useMemo(() => groupMessagesIntoTurns(messages, visibleCount), [messages, visibleCount]);
  const firstVisibleTurnIndex = visibleTurns[0]?.turnIndex ?? 0;
  const previousCount = Math.min(INITIAL_VISIBLE_TURNS, firstVisibleTurnIndex);
  const lastUserTurnId = visibleTurns[visibleTurns.length - 1]?.userMessage?.id ?? null;

  const revealEarlier = useCallback(() => {
    const scroller = rootRef.current?.closest?.(".conversation-scroll");
    if (scroller != null) {
      pagingAnchor.current = { scroller, top: scroller.scrollTop, height: scroller.scrollHeight };
    }
    setVisibleCount((count) => count + INITIAL_VISIBLE_TURNS);
  }, []);

  useLayoutEffect(() => {
    const anchor = pagingAnchor.current;
    pagingAnchor.current = null;
    if (!anchor || !anchor.scroller.contains(rootRef.current)) return;
    // Set an absolute offset. Chromium may already have anchored the viewport.
    anchor.scroller.scrollTop = anchor.top + anchor.scroller.scrollHeight - anchor.height;
  }, [visibleCount]);

  const isOpeningSession =
    visibleTurns.length === 0 &&
    !isStreaming &&
    !isCompacting &&
    (retryStatus === null || retryStatus === "") &&
    (handleSnap?.phase === "starting" ||
      (matchesActiveMain && sessionState?.connection === "starting"));

  return (
    <div
      ref={rootRef}
      className={`conversation-transcript${compact ? " is-compact" : ""}`}
      data-slot="conversation.transcript"
      data-session-id={sessionId}
      data-density={density}
    >
      {isOpeningSession && (
        <div
          className="dshc-flow message-row notice-message"
          role="status"
          data-testid="session-loading-indicator"
        >
          <LoaderCircle className="spin" size={14} strokeWidth={1.8} aria-hidden="true" />
          <span>{english ? "Loading conversation…" : "正在加载会话记录…"}</span>
        </div>
      )}

      {!compact && visibleTurns.length > 1 && (
        <TurnNavigator
          key={threadKey}
          turns={visibleTurns}
          leadingNotice={messages[0]?.role !== "user"}
          previousCount={previousCount}
          revealEarlier={revealEarlier}
        />
      )}

      {firstVisibleTurnIndex > 0 && (
        <button
          type="button"
          className="load-earlier-messages"
          onClick={revealEarlier}
        >
          <ChevronUp size={14} strokeWidth={1.8} />
          {english ? `Show ${previousCount} earlier ${previousCount === 1 ? "turn" : "turns"}` : `更早的 ${previousCount} 轮对话`}
        </button>
      )}

      <TranscriptHandle.Provider value={sharedHandle}>
        {visibleTurns.map((turn) => (
          <TurnSlot
            key={turn.key}
            turn={turn}
            cwd={resolvedCwd}
            sessionFile={resolvedSessionFile}
            isStreaming={isStreaming}
            isLastUserTurn={turn.userMessage?.id === lastUserTurnId}
            renderSlotChain={renderSlotChain}
          />
        ))}
      </TranscriptHandle.Provider>

      {isCompacting && (
        <div className="dshc-flow compaction-divider is-compaction" role="status">
          <span>正在压缩上下文…</span>
        </div>
      )}

      {retryStatus !== null && retryStatus !== "" && (
        <div className="dshc-flow message-row notice-message" role="status">
          <span>{retryStatus}</span>
        </div>
      )}
    </div>
  );
}
