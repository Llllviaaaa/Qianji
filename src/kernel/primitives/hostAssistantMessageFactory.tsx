/** Resolve slot contributions, session-specific telemetry and callbacks for the shared message view. */
import { useCallback, useContext, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import type { SlotComponentProps } from "@qianji/client-slots";
import { Message } from "../../components/Message";
import { DEFAULT_TURN_CONTINUE_PROMPT, DEFAULT_TURN_RETRY_PROMPT } from "../../components/message/TurnErrorCard";
import { deriveTurnPlanState } from "../../lib/envSources";
import { normalizeTranscriptDensity } from "../../lib/transcriptDensity";
import { groupTranscriptMessages } from "../../lib/transcriptTurns";
import { useAppStore } from "../../store";
import { useWorkbenchStore } from "../../store/workbenchStore";
import type { UiMessage, UiToolCall } from "../../types";
import { SlotKernelContext, useSlotScope } from "../slots/boundaries";
import { useSessionHandle } from "../../sdk/frontendServices";
import { clientSlotsRegistry } from "../slots/registry";
import { hasCustomToolSlot } from "../runtime/featureSlotQueries";
import { readPluginSearchResult } from "../../lib/pluginSearchReply";

const DEFAULT_THINKING_ENTRY_ID = "core-conversation:thinking";
const EMPTY_MESSAGES: readonly UiMessage[] = [];

export interface HostAssistantMessageFactoryProps {
  readonly message: UiMessage;
  readonly working: boolean;
  readonly isLast?: boolean;
  readonly cwd?: string;
  readonly sessionFile?: string | null;
  readonly sessionId?: string;
  readonly turnStartedAt?: number;
  readonly footer?: ReactNode;
  readonly renderToolCall?: (call: UiToolCall) => ReactNode;
  readonly renderThinking?: (thinking: string, running: boolean) => ReactNode;
  readonly renderActions?: (contentText: string) => ReactNode;
}

function collectInlineUiCalls(
  toolCalls: readonly UiToolCall[],
  hasCustomToolSlot: (name: string) => boolean,
): UiToolCall[] {
  const byWidgetId = new Map<string, UiToolCall>();
  const anonymous: UiToolCall[] = [];
  for (const call of toolCalls) {
    if (readPluginSearchResult(call) && hasCustomToolSlot(call.name)) {
      anonymous.push(call);
      continue;
    }
    if (call.name !== "render_ui" && call.name !== "update_ui") continue;
    if (!hasCustomToolSlot(call.name)) continue;
    const rawId = typeof call.args?.id === "string" ? call.args.id.trim() : "";
    if (rawId !== "") {
      byWidgetId.set(rawId, call);
    } else {
      anonymous.push(call);
    }
  }
  return [...byWidgetId.values(), ...anonymous];
}

export function HostAssistantMessageFactory({
  message,
  working,
  isLast = false,
  sessionId,
  turnStartedAt,
  footer,
  renderToolCall,
  renderThinking,
  renderActions,
  ctx,
}: SlotComponentProps<HostAssistantMessageFactoryProps, "root">): ReactElement | null {
  const kernel = useContext(SlotKernelContext);
  const registry = kernel.registry ?? clientSlotsRegistry;
  useSyncExternalStore(registry.subscribe, registry.getVersion, registry.getVersion);

  const settings = useAppStore((s) => s.settings);
  const { isolated } = useSlotScope();
  const { handle, snapshot } = useSessionHandle(isolated ? sessionId : null, undefined, ctx);
  const thinkingLevel = useAppStore((s) => isolated ? snapshot?.thinkingLevel : s.thinkingLevel);
  const model = useAppStore((s) => isolated ? snapshot?.model : s.model);
  const retryStatus = useAppStore((s) => isLast && (isolated ? snapshot?.retryStatus : s.retryStatus));
  const isCompacting = useAppStore((s) => isLast && (isolated ? snapshot?.isCompacting : s.isCompacting));

  const showThinking = settings?.showThinking ?? true;
  const transcriptDensity = normalizeTranscriptDensity(settings?.transcriptDensity ?? "normal");
  const expectVisibleThinking = thinkingLevel !== "off" && model?.reasoning === true;
  const workingLabel = isLast
    ? (retryStatus || (isCompacting ? "正在压缩上下文…" : undefined))
    : undefined;

  // Keep the array identity for both WeakMap caches. A streaming token should
  // update this historical row only if the plan it owns actually changed.
  const plansFor = (state: { messages: readonly UiMessage[]; isStreaming: boolean }) => {
    const source = isolated ? snapshot : state;
    return deriveTurnPlanState(groupTranscriptMessages(source?.messages ?? EMPTY_MESSAGES), source?.isStreaming);
  };
  const plan = useAppStore((s) => plansFor(s).turnPlans.get(message.id));
  const canOpenPlan = useAppStore((s) => !isolated && message.id === plansFor(s).latestPlanMessageId);
  const onOpenPlan = useCallback(() => {
    useWorkbenchStore.getState().openSummary("overview");
  }, []);

  const hasCustomThinkingSlot =
    registry.getWrappers("conversation.thinking").length > 0 ||
    registry
      .getRankedCandidates("conversation.thinking")
      .some(
        (entry) =>
          entry.id !== DEFAULT_THINKING_ENTRY_ID &&
          !registry.abdication.isAbdicated("conversation.thinking", entry.id, entry.pluginId),
      );

  const hasToolSlot = (name: string) => hasCustomToolSlot(name, registry);
  const inlineCalls = !message.isError && renderToolCall ? collectInlineUiCalls(message.toolCalls ?? [], hasToolSlot) : [];
  const dispatch = (prompt: string) => {
    if (handle && !handle.released && !handle.getSnapshot().isStreaming) void handle.sendMessage(prompt);
  };

  return (
    <Message
      message={message}
      sessionId={sessionId}
      isLastAssistant={isLast}
      globalStreaming={working}
      workingLabel={workingLabel}
      turnStartedAt={turnStartedAt}
      showThinking={showThinking}
      expectVisibleThinking={expectVisibleThinking}
      density={transcriptDensity}
      allowRichContent
      reviewInWorkspace={!isolated}
      plan={plan}
      onOpenPlan={canOpenPlan ? onOpenPlan : undefined}
      inlineCalls={inlineCalls}
      renderThinking={hasCustomThinkingSlot ? renderThinking : undefined}
      renderToolCall={renderToolCall}
      hasToolSlot={hasToolSlot}
      renderActions={renderActions}
      onContinue={isolated ? () => dispatch(DEFAULT_TURN_CONTINUE_PROMPT) : undefined}
      onRetry={isolated ? () => dispatch(DEFAULT_TURN_RETRY_PROMPT) : undefined}
      footer={footer}
    />
  );
}
