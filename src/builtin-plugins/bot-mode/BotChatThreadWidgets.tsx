/**
 * Message stream helpers, Muse Floating Topbar, and Quick-Option Bubble renderer
 * for `BotChatView` (`src/builtin-plugins/bot-mode/BotChatThreadWidgets.tsx`).
 */
import { useAppStore } from "@qianji/client";
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  ArrowLeftRight,
  ArrowUpRight,
  GitBranch,
  LoaderCircle,
  Monitor,
  MoreHorizontal,
  PanelRight,
  Reply,
  ShieldAlert,
  Smile,
  Sparkles,
} from "lucide-react";
import { Markdown } from "@qianji/client-primitives";
import type { BotDeliverableFileCard } from "@qianji/protocol";
import {
  extractBotQuickOptions,
  filterVisibleBotMessages,
  stripBotThinking,
} from "./botChatMessageFilter";
import type { BotPeerRequestChip } from "./botPeerRequests";
import { BotDeliverableCardList } from "./BotDeliverableCards";
import { stripLocalMarkdownImages } from "./botDeliverableFiles";
import type { BotActiveFilePreviewTarget } from "./botUiAtoms";

export { extractBotQuickOptions, filterVisibleBotMessages, stripBotThinking };

export function BotLiveThinkingRow(props: {
  /** Other Bots this turn has asked or handed work to so far. */
  readonly peerRequests?: readonly BotPeerRequestChip[];
  readonly onOpenPeer?: (botName: string) => void;
} = {}): ReactElement {
  return (
    <div
      className="qj-msg-row qj-sanctuary-msg-bot-row is-thinking"
      data-testid="bot-live-thinking"
    >
      <div className="qj-muse-typing-pill" aria-label="正在回复">
        <span className="dot" />
        <span className="dot" />
        <span className="dot" />
      </div>
      {props.peerRequests?.map((chip) => (
        <button
          key={`${chip.kind}-${chip.bot}`}
          type="button"
          className="qj-bot-peer-chip"
          data-testid="bot-peer-chip"
          title={`打开 ${chip.bot}，看它的进度`}
          onClick={() => props.onOpenPeer?.(chip.bot)}
        >
          <ArrowLeftRight size={12} strokeWidth={2} aria-hidden="true" />
          {chip.kind === "ask" ? "正在询问" : "已交给"} {chip.bot}
        </button>
      ))}
    </div>
  );
}

export function BotHistoryHydratingState(): ReactElement {
  return (
    <div className="qj-bot-hydrating-state" data-testid="bot-chat-hydrating" role="status">
      <LoaderCircle size={16} strokeWidth={1.9} className="qj-bot-spin" aria-hidden="true" />
      <span>正在加载历史对话…</span>
    </div>
  );
}

export function BotChatFloatingTopbar(props: {
  readonly topTitle: string;
  readonly botName: string;
  readonly isMain: boolean;
  readonly compactSplit: boolean;
  readonly rightPanelOpen: boolean;
  readonly computerOpen?: boolean;
  readonly computerTakeoverAlert?: boolean;
  readonly pendingApprovalsCount: number;
  readonly onOpenApprovals: () => void;
  readonly onToggleComputer?: () => void;
  readonly onOpenRightPanel: () => void;
}): ReactElement {
  const {
    topTitle,
    botName,
    isMain,
    compactSplit,
    rightPanelOpen,
    computerOpen = false,
    computerTakeoverAlert = false,
    pendingApprovalsCount,
    onOpenApprovals,
    onToggleComputer,
    onOpenRightPanel,
  } = props;

  const showName = useAppStore(s => s.settings?.showBotName !== false);
  return (
    <header className="qj-muse-float-topbar" data-tauri-drag-region="">
      <div className="qj-bot-topbar-left">
        {(!isMain || showName) && <span className="qj-muse-pill-label">{isMain ? botName : topTitle}</span>}
      </div>

      <div className="qj-bot-topbar-right">
        {pendingApprovalsCount > 0 && (
          <button type="button" className="qj-muse-pill-btn alert" onClick={onOpenApprovals}>
            <ShieldAlert size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>{pendingApprovalsCount}</span>
          </button>
        )}


        {!compactSplit && onToggleComputer !== undefined && (
          <button
            type="button"
            data-testid="bot-header-computer-btn"
            aria-pressed={computerOpen}
            title={computerOpen ? "收起电脑面板" : "打开电脑面板"}
            aria-label={computerOpen ? "收起电脑面板" : "打开电脑面板"}
            className={`qj-muse-pill-icon-btn qj-cs-header-monitor-btn${computerOpen ? " active" : ""}${computerTakeoverAlert ? " is-alert" : ""}`}
            onClick={onToggleComputer}
          >
            <Monitor size={15.5} strokeWidth={1.85} aria-hidden="true" />
            {computerTakeoverAlert && <span className="qj-cs-header-monitor-dot" aria-hidden="true" />}
          </button>
        )}

        {!compactSplit && !rightPanelOpen && !computerOpen && (
          <button
            id="btn-toggle-right-panel"
            type="button"
            title="展开陪伴面板"
            aria-label="展开陪伴面板"
            className="qj-muse-pill-icon-btn"
            onClick={onOpenRightPanel}
          >
            <PanelRight size={16} strokeWidth={1.8} />
          </button>
        )}
      </div>
    </header>
  );
}

export function BotAssistantBubbleRow(props: {
  readonly ctx?: Context;
  readonly msgId: string;
  readonly cleanContent: string;
  readonly replyModel?: string;
  readonly usedSkills?: readonly string[];
  readonly deliverables?: readonly BotDeliverableFileCard[];
  /** What this turn asked of other Bots; a chip opens that Bot. */
  readonly peerRequests?: readonly BotPeerRequestChip[];
  readonly onOpenPeer?: (botName: string) => void;
  readonly isStreaming: boolean;
  readonly reacted: boolean;
  readonly moreOpen: boolean;
  readonly onToggleReaction: () => void;
  readonly onQuote: (snippet: string) => void;
  readonly onToggleMore: () => void;
  readonly onCloseMore: () => void;
  readonly onCopy: (body: string) => void;
  readonly onBranchSideChat: (body: string) => void;
  readonly onOpenInWorkbench: (body: string) => void;
  readonly onOpenFile?: (target: BotActiveFilePreviewTarget) => void;
  readonly onSelectQuickOption: (option: string) => void;
}): ReactElement {
  const {
    ctx, cleanContent, replyModel, usedSkills, deliverables, isStreaming, reacted, moreOpen,
    onToggleReaction, onQuote, onToggleMore, onCloseMore,
    onCopy, onBranchSideChat, onOpenInWorkbench, onOpenFile, onSelectQuickOption,
  } = props;

  const { cleanBody, options } = extractBotQuickOptions(cleanContent);
  const displayBody = deliverables && deliverables.length > 0 ? stripLocalMarkdownImages(cleanBody) : cleanBody;
  const copyTarget = cleanBody !== "" ? cleanBody : cleanContent;

  return (
    <div className="qj-msg-row qj-sanctuary-msg-bot-row">
      <div className="qj-sanctuary-bubble-bot">
        {props.peerRequests && (
          <div className="qj-bot-peer-chips">
            {props.peerRequests.map((chip) => (
              <button
                key={`${chip.kind}-${chip.bot}`}
                type="button"
                className="qj-bot-peer-chip"
                data-testid="bot-peer-chip"
                title={`打开 ${chip.bot}，在它的会话里看完整过程`}
                onClick={() => props.onOpenPeer?.(chip.bot)}
              >
                <ArrowLeftRight size={12} strokeWidth={2} aria-hidden="true" />
                {chip.kind === "ask" ? "已询问" : "已交给"} {chip.bot}
              </button>
            ))}
          </div>
        )}
        {displayBody !== "" && (
          <Markdown
            content={displayBody}
            isStreaming={isStreaming}
            onOpenFile={onOpenFile ? (path) => onOpenFile({ path }) : undefined}
          />
        )}
        <BotDeliverableCardList files={deliverables} ctx={ctx} onOpenFile={onOpenFile} />
        {options.length > 0 && (
          <div className="qj-muse-bubble-options" data-testid="bot-bubble-options-group">
            {options.map((opt) => (
              <button
                key={opt}
                type="button"
                className="qj-muse-bubble-option-btn"
                data-testid="bot-bubble-option"
                onClick={() => onSelectQuickOption(opt)}
              >
                {opt}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={`qj-msg-actions${usedSkills && usedSkills.length > 0 ? " has-skill-tag" : ""}`}>
        {usedSkills?.map((skill) => (
          <span
            key={skill}
            className="qj-bot-msg-skill-tag"
            data-testid="bot-msg-skill-tag"
            title={`本轮回复已启用技能：${skill}`}
          >
            <Sparkles size={11} strokeWidth={2} aria-hidden="true" />
            <span>{skill}</span>
          </span>
        ))}
        {replyModel && (
          <span className="qj-bot-msg-model-tag" data-testid="bot-msg-model-tag" title={`本条回复生成模型：${replyModel}`}>
            {replyModel}
          </span>
        )}
        <button type="button" className={`qj-msg-action-btn${reacted ? " active" : ""}`} title="留下心情" onClick={onToggleReaction}>
          <Smile size={14.5} />
        </button>
        <button type="button" className="qj-msg-action-btn" title="引用回复" onClick={() => onQuote(copyTarget.slice(0, 100))}>
          <Reply size={14.5} />
        </button>
        <button type="button" className="qj-msg-action-btn" title="更多操作" onClick={onToggleMore}>
          <MoreHorizontal size={14.5} />
        </button>

        {moreOpen && (
          <div className="qj-bot-more-popover qj-msg-popover" onMouseLeave={onCloseMore}>
            <button type="button" onClick={() => onCopy(copyTarget)}>
              <span>复制文本</span>
            </button>
            <button type="button" data-testid="msg-branch-sidechat-btn" onClick={() => onBranchSideChat(copyTarget)}>
              <span>以此消息开启旁聊</span>
              <GitBranch size={13.5} />
            </button>
            <button type="button" onClick={() => onOpenInWorkbench(copyTarget)}>
              <span>在工作台中打开</span>
              <ArrowUpRight size={13.5} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
