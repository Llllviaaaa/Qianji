import { memo, useState, type ReactNode } from "react";
import { goalToolKind } from "../lib/activeGoal";
import type { TaskPlanSummary } from "../lib/envSources";
import { extractInlineThinking, foldThinking } from "@qianji/protocol";
import { normalizeTranscriptDensity, type TranscriptDensity } from "../lib/transcriptDensity";
import { useAppStore } from "../store";
import type { UiMessage, UiToolCall, WorkStep } from "../types";
import { RunningPlan } from "./LivePlanBar";
import { ConversationPlan } from "./ConversationPlan";
import { IconChevronDown } from "./DshIcons";
import { Markdown } from "./Markdown";
import {
  MessageIconActions,
  PluginMessageActions,
  TerminalOrNoticeMessageRow,
} from "./message/MessageActionToolbar";
import {
  buildProcessSummary,
  computeMergedFileTools,
  formatMessageClock,
  formatRunDuration,
  isUserMessageOverLineLimit,
  liveActivityLabel,
  processSegments,
  settledEmptyTurnHint,
  summarizeProcessGroup,
  TRANSCRIPT_POLICIES,
  USER_MESSAGE_COLLAPSED_LINES,
  workDurationMs,
  type DurationPart,
  type ProcessSegment,
} from "./message/messageHelpers";
import { ReasoningRow, RunningRow, ProcessSegments } from "./message/MessageProcessBlocks";
import { summarizeTurnChanges, TurnChangesCard, TurnChangesPill } from "./message/TurnChangesCard";
import { TurnErrorCard, TurnIncompleteBanner } from "./message/TurnErrorCard";
import { UserMessageRow } from "./message/UserMessageRow";
import { SlottedToolCall, ToolCall } from "./ToolCall";

export {
  buildProcessSummary, formatMessageClock, formatRunDuration, isUserMessageOverLineLimit,
  processSegments, summarizeProcessGroup, USER_MESSAGE_COLLAPSED_LINES,
  type DurationPart, type ProcessSegment,
};

export const Message = memo(function Message({
  message,
  showThinking = true,
  expectVisibleThinking = false,
  isLastAssistant = false,
  globalStreaming = false,
  workingLabel,
  turnStartedAt,
  allowRichContent = false,
  reviewInWorkspace = false,
  summaryMode = false,
  density = "normal",
  editing = false,
  requireCtrlEnter = false,
  plan,
  sessionId,
  inlineCalls = [],
  renderThinking,
  renderToolCall,
  hasToolSlot,
  renderActions,
  onContinue,
  onRetry,
  footer,
  onOpenPlan,
  onEdit,
  onRewind,
  onCancelEdit,
  onSubmitEdit,
}: {
  message: UiMessage;
  showThinking?: boolean;
  expectVisibleThinking?: boolean;
  isLastAssistant?: boolean;
  globalStreaming?: boolean;
  workingLabel?: string;
  turnStartedAt?: number;
  allowRichContent?: boolean;
  reviewInWorkspace?: boolean;
  summaryMode?: boolean;
  density?: TranscriptDensity;
  editing?: boolean;
  requireCtrlEnter?: boolean;
  plan?: TaskPlanSummary;
  sessionId?: string;
  inlineCalls?: readonly UiToolCall[];
  renderThinking?: (thinking: string, running: boolean) => ReactNode;
  renderToolCall?: (call: UiToolCall) => ReactNode;
  hasToolSlot?: (name: string) => boolean;
  renderActions?: (text: string) => ReactNode;
  onContinue?: () => void;
  onRetry?: () => void;
  footer?: ReactNode;
  onOpenPlan?: () => void;
  onEdit?: (message: UiMessage) => void;
  onRewind?: (message: UiMessage) => Promise<boolean>;
  onCancelEdit?: () => void;
  onSubmitEdit?: (message: UiMessage, text: string) => Promise<boolean>;
}) {
  const [processOpen, setProcessOpen] = useState<boolean | null>(null);
  const slotCwd = useAppStore((store) => store.cwd);
  const slotSessionFile = useAppStore((store) => store.sessionFile);
  const transcriptDensity = summaryMode ? "summary" : normalizeTranscriptDensity(density);
  const policy = TRANSCRIPT_POLICIES[transcriptDensity];

  if (message.role === "user") {
    return (
      <UserMessageRow
        message={message}
        editing={editing}
        requireCtrlEnter={requireCtrlEnter}
        slotCwd={slotCwd}
        slotSessionFile={slotSessionFile}
        onEdit={onEdit}
        onRewind={onRewind}
        onCancelEdit={onCancelEdit}
        onSubmitEdit={onSubmitEdit}
      />
    );
  }

  if (message.role === "terminal" || message.role === "notice") {
    return <TerminalOrNoticeMessageRow message={message} transcriptDensity={transcriptDensity} />;
  }

  const working = message.role === "assistant" && (message.isStreaming || (isLastAssistant && globalStreaming));
  const normalizedAssistant = extractInlineThinking(message.content, message.thinking);
  const assistantContent = normalizedAssistant.content;
  const toolCalls = (message.toolCalls ?? []).filter((call) => goalToolKind(call.name) !== "get");
  const inProcess = (call: UiToolCall) => call.name !== "find_plugin" || !inlineCalls.some(entry => entry.id === call.id);
  const thinkingText = showThinking ? foldThinking(normalizedAssistant.thinking, assistantContent) : "";
  const steps: WorkStep[] = message.workSteps
    ? message.workSteps.filter((step) => (step.kind === "tool"
      ? goalToolKind(step.call.name) !== "get" && inProcess(step.call)
      : step.kind !== "thinking" || showThinking))
    : [
      ...(thinkingText ? [{ kind: "thinking" as const, text: thinkingText }] : []),
      ...toolCalls.filter(inProcess).map((call) => ({ kind: "tool" as const, call })),
    ];
  const hasProcess = steps.length > 0;
  const hasContent = Boolean(assistantContent.trim());
  // A failed turn can use the provider error as its fallback text. Only offer
  // normal answer actions for actual prose, including a partial reply.
  const hasAnswer = hasContent && (!message.isError || (message.error !== undefined
    && assistantContent.trim() !== message.error.message.trim()
    && assistantContent.trim() !== message.error.rawBody?.trim()));
  const hasRunningTool = toolCalls.some((call) => call.running);
  const lastStep = steps[steps.length - 1];
  const reasoningLive = showThinking && working && !hasContent && lastStep?.kind === "thinking";
  const thinkingCount = steps.filter((step) => step.kind === "thinking").length;
  const segments = processSegments(steps);
  const mergedFileTools = computeMergedFileTools(steps.flatMap((step) => (step.kind === "tool" ? [step.call] : [])));
  const reasoningUnavailable = showThinking
    && expectVisibleThinking
    && isLastAssistant
    && !working
    && thinkingCount === 0
    && hasContent
    && !message.isError
    && !message.isAborted;
  const durationMs = message.durationMs !== undefined && message.durationMs > 0 ? message.durationMs : workDurationMs(toolCalls);
  const hadOnlyHiddenTools = (message.toolCalls?.length ?? 0) > 0 && toolCalls.length === 0;
  const hasUiWidgets = !message.isError && inlineCalls.length > 0;
  const emptyTurn = settledEmptyTurnHint({
    working,
    hasContent,
    hasProcess,
    hasUiWidgets,
    hadOnlyHiddenTools,
    toolCallCount: toolCalls.length,
    hasTurnTelemetry: message.durationMs !== undefined || message.usage !== undefined,
    isError: message.isError,
    isAborted: message.isAborted,
    stopReason: message.stopReason,
  });
  const effectiveProcessOpen = processOpen ?? emptyTurn.autoOpenProcess;
  const isLengthIncomplete = !working && !message.isError && !message.isAborted && message.stopReason === "length";

  if (!hasContent && !working && !hasProcess && !hasUiWidgets && !reasoningUnavailable && !emptyTurn.hint && !isLengthIncomplete && !message.isError && !message.isAborted) return null;

  const usage = message.usage;
  const copyTitle = usage
    ? `复制回复${message.model ? ` · ${message.model}` : ""} · ${(usage.totalTokens ?? usage.input + usage.output).toLocaleString()} 个 token`
    : "复制回复";

  const renderStep = (step: WorkStep, index: number) => {
    if (step.kind === "thinking") {
      const running = reasoningLive && index === steps.length - 1;
      if (renderThinking) return <div key={`thinking-${index}`}>{renderThinking(step.text, running)}</div>;
      return (
        <ReasoningRow
          key={`thinking-${index}`}
          text={step.text}
          running={running}
          settledPreview={policy.settledReasoningPreview}
        />
      );
    }
    if (step.kind === "note") return null;
    const inline = step.call.name === "render_ui" || step.call.name === "update_ui";
    if (!inline && renderToolCall && hasToolSlot?.(step.call.name)) {
      return <div key={step.call.id}>{renderToolCall(step.call)}</div>;
    }
    const Tool = renderToolCall ? ToolCall : SlottedToolCall;
    const mergeMeta = mergedFileTools.get(step.call.id);
    const head = mergeMeta?.headId === step.call.id;
    return (
      <Tool
        call={step.call}
        key={step.call.id}
        mergedCount={head ? mergeMeta.count : undefined}
        mergedAdded={head ? mergeMeta.added : undefined}
        mergedRemoved={head ? mergeMeta.removed : undefined}
        mergedDiff={head ? mergeMeta.diff : undefined}
        mergedHidden={mergeMeta !== undefined && !head}
      />
    );
  };

  const renderProcess = (grouped: boolean) => (
    <ProcessSegments
      sessionId={sessionId}
      segments={segments}
      grouped={grouped}
      working={working}
      hasContent={hasContent}
      hasRunningTool={hasRunningTool}
      renderStep={renderStep}
    />
  );

  const canCollapse = hasProcess;
  const turnChanges = !working && !message.isError ? summarizeTurnChanges(toolCalls) : [];
  const settledProcessVisible = hasProcess && effectiveProcessOpen;
  const showTurnProcess = !working && (
    hasProcess
    || (showThinking && durationMs !== null)
    || reasoningUnavailable
    || Boolean(emptyTurn.hint)
    || isLengthIncomplete
    || message.isAborted === true
    || message.isError === true
  );
  const turnProcessLabel = message.isError
    ? "处理失败"
    : message.isAborted
      ? (durationMs !== null ? "已停止，用时 " : "已停止")
      : isLengthIncomplete
        ? (durationMs !== null ? "未完成（输出受限），用时 " : "未完成（输出受限）")
        : (durationMs !== null ? "已完成，用时 " : "已完成");
  const durationParts = !message.isError && durationMs !== null ? formatRunDuration(Math.max(1000, durationMs)) : [];
  const liveProcessVisible = working && hasProcess;
  const liveLabel = liveActivityLabel(workingLabel, hasRunningTool, reasoningLive, working && hasContent);
  const toolActivity = toolCalls.map((call) => `${call.id}:${call.running ? 1 : 0}:${Object.keys(call.args).length}`).join(",");
  const activityKey = `${workingLabel ?? ""}:${assistantContent.length}:${(normalizedAssistant.thinking ?? "").length}:${toolActivity}`;

  return (
    <article
      className={`dshc-flow dshc-turn${message.isError ? " is-error" : ""}`}
      data-chat-flow-kind="assistant"
      data-turn-open={working || undefined}
      data-actions-reveal={isLastAssistant ? "always" : "hover"}
      data-session-id={sessionId}
      data-message-id={message.id}
      id={`message-${message.id}`}
    >
      {showTurnProcess && (
        <button
          type="button"
          className="dshc-turn-process"
          data-completed={!message.isError && !message.isAborted && !isLengthIncomplete && !emptyTurn.hint || undefined}
          data-open={(canCollapse && effectiveProcessOpen) || undefined}
          disabled={!canCollapse}
          aria-expanded={canCollapse ? effectiveProcessOpen : undefined}
          aria-label={canCollapse ? (effectiveProcessOpen ? "收起工作过程" : "展开工作过程") : undefined}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            setProcessOpen((value) => !(value ?? emptyTurn.autoOpenProcess));
          }}
        >
          <span className="dshc-turn-process-label">
            {turnProcessLabel}
            {durationParts.map((part, index) => (
              <span key={index} className={part.numeric ? "dshc-duration-number" : undefined}>{part.text}</span>
            ))}
          </span>
          {turnChanges.length > 0 && <TurnChangesPill changes={turnChanges} />}
          {canCollapse && <IconChevronDown className="dshc-turn-process-chevron" />}
        </button>
      )}
      {reasoningUnavailable && !hasProcess && <div className="dshc-hint">模型未返回可见推理</div>}
      {settledProcessVisible && !working && renderProcess(true)}
      {working && reviewInWorkspace ? (
        <RunningPlan>
          {liveProcessVisible ? renderProcess(policy.liveGrouping) : null}
        </RunningPlan>
      ) : liveProcessVisible && renderProcess(policy.liveGrouping)}
      {plan && !working && <ConversationPlan plan={plan} onOpenPlan={onOpenPlan} />}
      {emptyTurn.hint && <div className="dshc-hint">{emptyTurn.hint}</div>}
      {hasUiWidgets && renderToolCall && (
        <div className="dshc-turn-widgets">
          {inlineCalls.map((call) => (
            <div key={call.id} style={{ display: "contents" }}>{renderToolCall(call)}</div>
          ))}
        </div>
      )}
      {hasAnswer && (
        <div className="dshc-answer" data-streaming={working || undefined}>
          <div className="dshc-md dshc-md-prose">
            <Markdown content={assistantContent} allowRichContent={allowRichContent && !working} isStreaming={working} />
          </div>
        </div>
      )}
      {turnChanges.length > 0 && <TurnChangesCard changes={turnChanges} reviewInWorkspace={reviewInWorkspace} />}
      {isLengthIncomplete && <TurnIncompleteBanner isLast={isLastAssistant} onContinue={onContinue} />}
      {message.isError && <TurnErrorCard message={message} fallbackContent={assistantContent} isLast={isLastAssistant && !working} onRetry={onRetry} />}
      {working && (
        <RunningRow
          label={liveLabel}
          startTime={turnStartedAt ?? message.timestamp}
          activityKey={activityKey}
          divider={hasProcess || hasContent}
          overtimeAllowed={!hasRunningTool}
        />
      )}
      {footer && !working && <div className="dshc-turn-footer">{footer}</div>}
      {hasAnswer && !working && (
        <MessageIconActions
          text={assistantContent}
          time={message.timestamp}
          clock="end"
          copyTitle={copyTitle}
          className="dshc-turn-actions"
          extraActions={renderActions ? renderActions(assistantContent) : (
            <PluginMessageActions
              message={message}
              contentText={assistantContent}
              cwd={slotCwd}
              sessionFile={slotSessionFile}
            />
          )}
        />
      )}
    </article>
  );
});
