/** A disposable, read-only-by-default fork of the current main conversation. */
import { useState } from "react";
import { SessionArea, SlotFactoryHost } from "@qianji/client-slots";
import { useFrontendService } from "@qianji/client";
import { ArrowLeftToLine, GitBranch, LoaderCircle, MessageSquare, Plus, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { revealMainComposer } from "../lib/revealMainComposer";
import { useAppStore } from "../store";
import type { SideChatPanelProps } from "./side-chat/sideChatHelpers";
import { useSideChatSession } from "./side-chat/useSideChatSession";

export type { SideChatMeta, SideChatPhase } from "./side-chat/sideChatHelpers";

const SIDE_CHAT_STARTERS = [
  "总结主对话当前结论",
  "检查刚才改动的边界风险",
  "解释相关模块实现逻辑",
] as const;

export function SideChatPanel(props: SideChatPanelProps) {
  return <SideChatBranch key={JSON.stringify([props.chatId, props.cwd, props.parentSessionFile])} {...props} />;
}

function SideChatBranch(props: SideChatPanelProps) {
  const { cwd, onDelete, onNew, onClose, hidden = false } = props;
  const composer = useFrontendService("composerService");
  const session = useSideChatSession(props);
  const [applied, setApplied] = useState<string>();
  const requestDelete = () => {
    const confirmed = window.confirm("这个侧边对话将被删除，且无法恢复。你确定吗？");
    if (confirmed) onDelete?.();
  };

  const statusBadge = session.isCompacting
    ? "正在压缩…"
    : session.retryStatus || (session.hasNewerParentContext ? "主对话已有新进展" : "仅在此处提问");

  const last = session.messages.at(-1);
  const latestAssistantReply = !session.isStreaming && last?.role === "assistant"
    && !last.isAborted && !last.isError && last.content.trim() ? last : null;
  const afterTranscript = latestAssistantReply && props.bringBack !== "off" && (
    <button
      type="button"
      className="pid-wb-btn small side-chat-apply-btn"
      title="将侧边对话最新回复填入主对话输入框"
      onClick={() => {
        if (!composer || useAppStore.getState().sessionFile !== props.parentSessionFile) return;
        if (props.bringBack === "ask" && !window.confirm("将这条回复追加到主对话草稿？")) return;
        const main = composer.getSnapshot();
        const original = main.prefill ?? main.draft;
        const reply = latestAssistantReply.content.trim();
        if (!original.trimEnd().endsWith(reply)) composer.prefill([original, reply].filter(Boolean).join("\n\n"));
        setApplied(latestAssistantReply.id);
        revealMainComposer();
        composer.focusInput();
        useAppStore.getState().showToast("已将侧边结论填入主对话输入框", "info");
      }}
    >
      <ArrowLeftToLine size={12} strokeWidth={1.8} />
      <span>{applied === latestAssistantReply.id ? "已放入草稿" : "放回主对话"}</span>
    </button>
  );

  return (
    <section className="side-chat-pane" aria-label="侧边聊天" hidden={hidden} data-thread={session.messages.length > 0 || undefined}>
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
          <button
            type="button"
            className="pid-wb-btn small side-chat-reset-btn"
            aria-label={session.hasNewerParentContext ? "同步最新" : "重新开始"}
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

      {(session.phase !== "ready" || !session.messages.length) && (
        <div className="side-chat-messages">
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
          {session.phase === "ready" && session.messages.length === 0 && (
            <div className="side-chat-state side-chat-empty-state">
              <MessageSquare size={22} strokeWidth={1.45} />
              <strong>想单独问点什么？</strong>
              <span>这里能看到主对话的内容，回复只留在这里。需要时可以带回主对话草稿。</span>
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
        </div>
      )}
      {session.phase === "ready" && (
        <SessionArea sessionId={session.sessionId} isolated disposeStoresOnUnmount>
          <SlotFactoryHost
            factoryKey="conversation.surface"
            occurrenceKey={session.sessionId}
            props={{
              cwd,
              sessionId: session.sessionId,
              sessionFile: session.sessionFile,
              isolated: true,
              compact: true,
              afterTranscript,
              className: `side-chat-surface side-chat-composer-dock${session.messages.length ? "" : " is-empty"}`,
            }}
            fallback={<div role="alert">侧边对话视图不可用，请检查对话插件。</div>}
          />
        </SessionArea>
      )}
    </section>
  );
}
