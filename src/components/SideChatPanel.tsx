/**
 * A side chat: a throwaway fork of the conversation on screen, in its own
 * runtime, shown in the right sidebar's Side Chat tab. Pi forks the session
 * into a scratch directory; the Harness Host forks it into a hidden session.
 * Either way the fork is removed when the runtime stops.
 *
 * Full convergence with `<SessionArea>` (`src/builtin-plugins/side-chat/SideChatTab.tsx`)
 * remains tracked under PD-04 pending isolated runtime parity (`ExtensionDialog`,
 * parent-turn re-fork sync, expired runtime state, and `Composer.tsx` retirement).
 */
import { useEffect, useRef } from "react";
import { ArrowLeftToLine, GitBranch, LoaderCircle, MessageSquare, Plus, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { mergeThinkingLevels } from "../lib/thinkingLevels";
import { findMentionCandidates } from "../lib/workspaceSearch";
import { useAppStore } from "../store";
import { Composer } from "./Composer";
import { ExtensionDialog } from "./ExtensionDialog";
import { Message } from "./Message";
import {
  EMPTY_COMMANDS,
  permissionLabel,
  type SideChatMeta,
  type SideChatPanelProps,
  type SideChatPhase,
} from "./side-chat/sideChatHelpers";
import { useSideChatSession } from "./side-chat/useSideChatSession";

export type { SideChatMeta, SideChatPhase };

const SIDE_CHAT_STARTERS = [
  "总结主对话当前结论",
  "检查刚才改动的边界风险",
  "解释相关模块实现逻辑",
] as const;

export function SideChatPanel({
  chatId,
  cwd,
  parentSessionFile,
  parentModel = null,
  parentThinkingLevel,
  parentCommands = EMPTY_COMMANDS,
  parentMessageCount = 0,
  parentIsStreaming = false,
  hidden = false,
  showThinking,
  settings,
  onClose,
  onDelete,
  onNew,
  onStateChange,
  onError,
}: SideChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const session = useSideChatSession({
    chatId,
    cwd,
    parentSessionFile,
    parentModel,
    parentThinkingLevel,
    parentCommands,
    parentMessageCount,
    parentIsStreaming,
    settings,
    onStateChange,
    onError,
  });

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (node) node.scrollTop = node.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [session.isStreaming, session.messages]);

  const requestDelete = () => {
    const confirmed = window.confirm("这个侧边对话将被删除，且无法恢复。你确定吗？");
    if (confirmed) onDelete?.();
  };

  const statusBadge = session.isCompacting
    ? "正在压缩…"
    : session.retryStatus || (session.hasNewerParentContext ? "主对话已有新进展" : "独立分叉 · 不修改主对话");

  const latestAssistantReply = !session.isStreaming
    ? [...session.displayMessages]
        .reverse()
        .find((msg) => msg.role === "assistant" && msg.content.trim().length > 0) ?? null
    : null;

  return (
    <section className="side-chat-pane" aria-label="侧边聊天" hidden={hidden}>
      <header className="pid-wb-subbar side-chat-header">
        <span className="side-chat-title-group">
          <GitBranch size={12.5} strokeWidth={1.8} className="side-chat-fork-icon" />
          <strong className="side-chat-topic" title={session.title}>{session.title}</strong>
          <span className={`side-chat-context-pill${session.hasNewerParentContext ? " is-stale" : ""}`}>
            {statusBadge}
          </span>
          {(session.isStreaming || session.isCompacting) && (
            <LoaderCircle className="spin side-chat-running" size={13} aria-label="运行中" />
          )}
        </span>
        <span className="pid-wb-subbar-actions">
          {latestAssistantReply && (
            <button
              type="button"
              className="pid-wb-btn small side-chat-apply-btn"
              title="将侧边对话最新回复填入主对话输入框"
              onClick={() => {
                useAppStore.setState({ composerPrefill: latestAssistantReply.content.trim() });
                useAppStore.getState().showToast("已将侧边结论填入主对话输入框", "info");
              }}
            >
              <ArrowLeftToLine size={12} strokeWidth={1.8} />
              <span>回填主对话</span>
            </button>
          )}
          <button
            type="button"
            className="pid-wb-btn small side-chat-reset-btn"
            disabled={session.phase === "starting" || session.isStreaming}
            title={session.hasNewerParentContext ? "清空当前侧边对话并同步主对话最新上下文" : "清空并重新分叉侧边对话"}
            onClick={session.restart}
          >
            <RotateCcw size={12} strokeWidth={1.8} />
            <span>{session.hasNewerParentContext ? "同步最新" : "重新开始"}</span>
          </button>
          {onNew && (
            <button type="button" className="pid-wb-icon-btn" title="新建侧边聊天" onClick={onNew}>
              <Plus size={13} strokeWidth={1.75} />
            </button>
          )}
          {onClose && (
            <button type="button" className="pid-wb-icon-btn" title="隐藏侧边聊天" onClick={onClose}>
              <X size={13} strokeWidth={1.75} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="pid-wb-icon-btn side-chat-delete-action"
              title="删除侧边聊天"
              onClick={requestDelete}
            >
              <Trash2 size={13} strokeWidth={1.75} />
            </button>
          )}
        </span>
      </header>

      <div ref={scrollRef} className="side-chat-messages">
        {session.phase === "starting" && (
          <div className="side-chat-state">
            <LoaderCircle className="spin" size={19} />
            <strong>正在创建侧边对话</strong>
            <span>正在从当前主对话创建独立临时分支…</span>
          </div>
        )}
        {session.phase === "error" && (
          <div className="side-chat-state error">
            <strong>无法创建侧边对话</strong>
            <span>{session.error}</span>
            <button type="button" onClick={session.restart}><RotateCcw size={14} />重试</button>
          </div>
        )}
        {session.phase === "expired" && (
          <div className="side-chat-state">
            <strong>侧边对话已过期</strong>
            <span>这个临时侧边对话已结束，点击重新开始即可从主对话最新上下文继续。</span>
            <button type="button" onClick={session.restart}><RotateCcw size={14} />重新开始</button>
          </div>
        )}
        {session.phase === "ready" && session.messages.length === 0 && (
          <div className="side-chat-state side-chat-empty-state">
            <MessageSquare size={22} strokeWidth={1.45} />
            <strong>侧边对话</strong>
            <span>继承当前主对话上下文，用于临时追问、验证想法或查阅代码。</span>
            <small>这里的提问和回复完全独立，不会写入或打乱左侧主对话。</small>
            <div className="side-chat-starters" role="group" aria-label="快捷追问">
              {SIDE_CHAT_STARTERS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="side-chat-starter-chip"
                  onClick={() => void session.submit(prompt)}
                >
                  <Sparkles size={11.5} strokeWidth={1.8} />
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {session.displayMessages.map((message, index) => (
          <Message
            key={message.id}
            message={message}
            showThinking={showThinking}
            expectVisibleThinking={session.thinkingLevel !== "off" && session.model?.reasoning === true}
            isLastAssistant={message.role === "assistant" && index === session.displayMessages.length - 1}
            globalStreaming={session.isStreaming}
            requireCtrlEnter={settings?.requireCtrlEnter}
            allowRichContent
          />
        ))}
      </div>

      <div className="side-chat-composer-dock">
        <Composer
          variant="follow-up"
          scope="side"
          isStreaming={session.isStreaming}
          isSwitchingModel={session.isSwitchingModel}
          disabled={session.phase !== "ready"}
          attachments={session.attachments}
          commands={session.commands}
          models={session.visibleModels}
          model={session.model}
          thinkingLevel={session.thinkingLevel}
          thinkingLevels={mergeThinkingLevels(session.thinkingLevels, settings?.customThinkingLevels)}
          pendingCount={0}
          requireCtrlEnter={settings?.requireCtrlEnter}
          defaultFollowUpBehavior={settings?.followUpBehavior}
          workspace={cwd}
          permissionMode={session.permissionMode}
          permissionLabel={permissionLabel(session.permissionMode)}
          agentMode={session.agentMode}
          contextUsage={session.stats?.contextUsage}
          sessionCost={session.stats?.cost}
          sessionTokens={session.stats?.tokens}
          onSend={session.submit}
          onStop={session.stop}
          onPickAttachments={() => void session.pickAttachments()}
          onAttachFiles={(files) => void session.attachFiles(files)}
          onAttachPayloads={session.attachPayloads}
          onSearchFiles={cwd ? (query, signal) => findMentionCandidates(cwd, query, signal) : undefined}
          onRemoveAttachment={session.removeAttachment}
          onModelChange={(next) => void session.changeModel(next)}
          onThinkingChange={(level) => void session.changeThinking(level)}
          onPermissionChange={session.changePermission}
          onAgentModeChange={session.changeAgentMode}
        />
      </div>

      {session.extensionRequest && (
        <ExtensionDialog
          request={session.extensionRequest}
          onAnswer={session.answerExtension}
        />
      )}
    </section>
  );
}
