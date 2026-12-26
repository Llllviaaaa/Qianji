/**
 * Conversational message stream, embedded task handoff cards, and runtime error banner
 * extracted from `BotChatView` so every module stays well within the 420-line budget.
 */
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import type { BotDeliverableFileCard, BotTaskHandoffPayload, PendingBotApproval } from "@qianji/protocol";
import { CalendarTaskTileIcon } from "./BotAvatarArt";
import { BotChatHeroStage } from "./BotCharacterStage";
import {
  BotAssistantBubbleRow,
  BotHistoryHydratingState,
  BotLiveThinkingRow,
  stripBotThinking,
} from "./BotChatThreadWidgets";
import type { BotPeerRequestChip } from "./botPeerRequests";
import { useBotRoster } from "./botRoster";
import { patchBotUi, useBotController } from "./botStore";
import { useBotRosterActions } from "./useBotRosterActions";
import type { BotActiveFilePreviewTarget } from "./botUiAtoms";
import { BotUserBubbleRow, type BotAttachedImage } from "./BotUserBubble";
import { formatBotDividerTimestamp } from "./useBotChatScroll";

export interface BotChatVisibleMessage {
  readonly id: string;
  readonly role: string;
  readonly content: string;
  readonly model?: string;
  readonly images?: readonly BotAttachedImage[];
  readonly usedSkills?: readonly string[];
  readonly deliverables?: readonly BotDeliverableFileCard[];
  readonly peerRequests?: readonly BotPeerRequestChip[];
}

export function BotChatMessageStream(props: {
  readonly ctx?: Context;
  readonly isMain: boolean;
  readonly topTitle: string;
  readonly isHydratingHistory: boolean;
  readonly isEmptyChat: boolean;
  readonly isStreaming: boolean;
  readonly showTrailingThinking: boolean;
  readonly visibleMessages: readonly BotChatVisibleMessage[];
  readonly knownSkills?: ReadonlySet<string>;
  readonly embeddedTasks: readonly BotTaskHandoffPayload[];
  readonly pendingActions?: readonly string[];
  readonly pendingApprovals?: readonly PendingBotApproval[];
  readonly runtimeError: string | null;
  readonly reactedIds: Readonly<Record<string, boolean>>;
  readonly moreMsgId: string | null;
  readonly onToggleReaction: (msgId: string, curReacted: boolean) => void;
  readonly onQuote: (snippet: string) => void;
  readonly onToggleMore: (msgId: string) => void;
  readonly onCloseMore: () => void;
  readonly onCopy: (body: string) => void;
  readonly onBranchSideChat: (body: string) => void;
  readonly onOpenInWorkbench: (msgId: string, body: string) => void;
  readonly onOpenFile?: (target: BotActiveFilePreviewTarget) => void;
  readonly onSelectQuickOption: (option: string) => void;
  readonly onResolveApproval?: (id: string, decision: "approved" | "denied") => void;
  readonly onTriggerHandoff: (task: BotTaskHandoffPayload) => void;
  readonly onOpenModels: () => void;
}): ReactElement {
  const roster = useBotRoster();
  const { refresh } = useBotController(props.ctx);
  const rosterActions = useBotRosterActions(props.ctx, refresh);
  /** Bring up the Bot that was asked, at the latest chat another Bot started there. */
  const openPeer = (name: string) => {
    const entry = roster?.find((bot) => bot.displayName === name && !bot.archived);
    if (!entry) return;
    rosterActions.open(entry);
    const asked = (entry.sessions ?? []).filter((t) => t.from !== undefined).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (asked) patchBotUi({ activeSessionId: asked.sessionId, activeView: "chat" });
  };
  const {
    ctx,
    isMain,
    topTitle,
    isHydratingHistory,
    isEmptyChat,
    isStreaming,
    showTrailingThinking,
    visibleMessages,
    knownSkills,
    embeddedTasks,
    pendingApprovals = [],
    pendingActions = [],
    runtimeError,
    reactedIds,
    moreMsgId,
    onToggleReaction,
    onQuote,
    onToggleMore,
    onCloseMore,
    onCopy,
    onBranchSideChat,
    onOpenInWorkbench,
    onOpenFile,
    onSelectQuickOption,
    onResolveApproval,
    onTriggerHandoff,
    onOpenModels,
  } = props;

  return (
    <>
      {isHydratingHistory ? (
        <div className="qj-sanctuary-empty-stack">
          <BotHistoryHydratingState />
        </div>
      ) : isEmptyChat ? (
        <div className="qj-sanctuary-empty-stack">
          <BotChatHeroStage
            isMain={isMain}
            topTitle={isMain ? "主聊天" : topTitle}
            isStreaming={isStreaming}
          />
        </div>
      ) : (
        <>
          <div className="qj-muse-date-divider">{formatBotDividerTimestamp()}</div>

          {visibleMessages.map((msg) => {
            if (msg.role === "user") {
              return (
                <BotUserBubbleRow
                  key={msg.id}
                  content={msg.content}
                  images={msg.images}
                  knownSkills={knownSkills}
                  onCopy={onCopy}
                  onQuote={onQuote}
                  onOpenFile={onOpenFile}
                />
              );
            }
            const cleanContent = stripBotThinking(msg.content);
            if (cleanContent.trim() === "" && (msg.deliverables?.length ?? 0) === 0) {
              return <BotLiveThinkingRow key={msg.id} peerRequests={msg.peerRequests} onOpenPeer={openPeer} />;
            }
            const reacted = reactedIds[msg.id] === true;
            const replyModel =
              typeof msg.model === "string" && msg.model !== "" && msg.model !== "bot-companion"
                ? msg.model
                : undefined;
            return (
              <BotAssistantBubbleRow
                key={msg.id}
                ctx={ctx}
                msgId={msg.id}
                cleanContent={cleanContent}
                replyModel={replyModel}
                usedSkills={msg.usedSkills}
                deliverables={msg.deliverables}
                peerRequests={msg.peerRequests}
                onOpenPeer={openPeer}
                isStreaming={isStreaming}
                reacted={reacted}
                moreOpen={moreMsgId === msg.id}
                onToggleReaction={() => onToggleReaction(msg.id, reacted)}
                onQuote={onQuote}
                onToggleMore={() => onToggleMore(msg.id)}
                onCloseMore={onCloseMore}
                onCopy={onCopy}
                onBranchSideChat={onBranchSideChat}
                onOpenInWorkbench={(body) => onOpenInWorkbench(msg.id, body)}
                onOpenFile={onOpenFile}
                onSelectQuickOption={onSelectQuickOption}
              />
            );
          })}

          {showTrailingThinking && <BotLiveThinkingRow />}
        </>
      )}

      {isMain &&
        embeddedTasks.map((task) => (
          <div key={task.id} className="qj-msg-row qj-sanctuary-msg-bot-row" data-testid="bot-handoff-card">
            <div className="qj-sanctuary-handoff-card">
              <div className="qj-sanctuary-handoff-head">
                <CalendarTaskTileIcon />
                <div className="qj-sanctuary-handoff-titles">
                  <div className="qj-sanctuary-handoff-title">{task.title}</div>
                  <div className="qj-sanctuary-handoff-kind">{task.kindLabel}</div>
                </div>
              </div>
              <p className="qj-sanctuary-handoff-summary">{task.summary}</p>
              <button
                type="button"
                className="qj-sanctuary-handoff-btn"
                onClick={() => onTriggerHandoff(task)}
              >
                <span>在 Agent 工作台中打开</span>
                <ArrowUpRight size={14} />
              </button>
            </div>
          </div>
        ))}

      {!isEmptyChat &&
        onResolveApproval !== undefined &&
        pendingApprovals.map((apr) => (
          <div
            key={apr.id}
            className="qj-msg-row qj-sanctuary-msg-bot-row"
            data-testid="bot-chat-inline-approval-card"
            data-approval-id={apr.id}
          >
            <div className="qj-bot-inline-approval-card">
              <div className="qj-bot-inline-approval-head">
                <ShieldCheck size={15} strokeWidth={2} />
                <div className="qj-bot-inline-approval-titles">
                  <div className="qj-bot-inline-approval-title">{apr.title}</div>
                  <div className="qj-bot-inline-approval-sub">{apr.commandSignature}</div>
                </div>
              </div>
              {apr.summary && <p className="qj-bot-inline-approval-desc">{apr.summary}</p>}
              {apr.deliveryStartedAt !== undefined && (
                <p className="qj-bot-inline-approval-desc" role="status">尚未收到回执，请核对发送记录。关闭本项不会撤回已发出的内容。</p>
              )}
              <div className="qj-bot-inline-approval-actions">
                <button
                  type="button"
                  data-testid={`chat-approve-btn-${apr.id}`}
                  className="qj-primary-pill-btn"
                  disabled={apr.deliveryStartedAt !== undefined || pendingActions.includes("approval:" + apr.id)}
                  onClick={() => onResolveApproval(apr.id, "approved")}
                >
                  {pendingActions.includes("approval:" + apr.id) ? "处理中…" : apr.deliveryStartedAt !== undefined ? "请勿重复发送" : "批准并执行"}
                </button>
                <button
                  type="button"
                  data-testid={`chat-deny-btn-${apr.id}`}
                  className="qj-soft-btn surface"
                  disabled={pendingActions.includes("approval:" + apr.id)}
                  onClick={() => onResolveApproval(apr.id, "denied")}
                >
                  {apr.deliveryStartedAt !== undefined ? "关闭此项" : "拒绝"}
                </button>
              </div>
            </div>
          </div>
        ))}

      {runtimeError && (
        <div className="qj-sanctuary-error-card">
          <span>{runtimeError}</span>
          <button
            type="button"
            className="qj-primary-pill-btn qj-sanctuary-error-btn"
            onClick={onOpenModels}
          >
            配置模型服务
          </button>
        </div>
      )}
    </>
  );
}
