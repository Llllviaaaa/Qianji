import { useEffect, useRef, useState, type ReactNode } from "react";
import { Info, Terminal } from "lucide-react";
import { SlotHost } from "@qianji/client-slots";
import type { TranscriptDensity } from "../../lib/transcriptDensity";
import type { UiMessage } from "../../types";
import { IconCheck, IconCopy } from "../DshIcons";
import { Markdown } from "../Markdown";
import { formatMessageClock } from "./messageHelpers";

export function MessageIconActions({
  text,
  time,
  clock,
  copyTitle = "复制",
  className,
  extraActions,
}: {
  text: string;
  time?: number;
  clock: "start" | "end";
  copyTitle?: string;
  className?: string;
  extraActions?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
  }, []);

  const onCopy = () => {
    if (copied) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      copyTimer.current = window.setTimeout(() => {
        copyTimer.current = null;
        setCopied(false);
      }, 1000);
    }).catch(() => undefined);
  };

  const clockEl = typeof time === "number" && time > 0
    ? <span className={clock === "start" ? "dshc-time-start" : "dshc-time-end"}>{formatMessageClock(time)}</span>
    : null;

  return (
    <div className={`dshc-actions${className ? ` ${className}` : ""}`} data-clock={clock}>
      {clock === "start" ? clockEl : null}
      <button
        type="button"
        className="dshc-action"
        title={copied ? "已复制" : copyTitle}
        aria-label={copied ? "已复制" : "复制"}
        onClick={onCopy}
      >
        {copied ? <IconCheck /> : <IconCopy />}
      </button>
      {extraActions}
      {clock === "end" && clockEl ? <span className="dshc-end-info">{clockEl}</span> : null}
    </div>
  );
}

export function TerminalOrNoticeMessageRow({
  message,
  transcriptDensity,
}: {
  message: UiMessage;
  transcriptDensity: TranscriptDensity;
}) {
  if (message.role === "terminal") {
    return (
      <article className={`dshc-flow message-row terminal-message ${message.isError ? "error" : ""}`} id={`message-${message.id}`}>
        <div className="notice-heading"><Terminal size={14} /> 终端</div>
        <pre>{message.content}</pre>
      </article>
    );
  }

  if (message.noticeKind === "continuation") {
    return (
      <div className="dshc-flow compaction-divider is-continuation" role="separator" id={`message-${message.id}`}>
        <span>↻ {message.content}</span>
      </div>
    );
  }

  if (message.noticeKind === "goal-complete") {
    const newlineIdx = message.content.indexOf("\n");
    const objective = (newlineIdx >= 0 ? message.content.slice(0, newlineIdx) : message.content).trim();
    const notes = newlineIdx >= 0 ? message.content.slice(newlineIdx + 1).trim() : "";
    return (
      <div className="dshc-flow goal-complete-banner" role="status" id={`message-${message.id}`}>
        <span className="goal-complete-badge">
          <IconCheck />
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
      <div className={`dshc-flow compaction-divider is-${message.noticeKind}`} role="separator" id={`message-${message.id}`}>
        <span>{label}</span>
        {detail && transcriptDensity === "verbose" && <small>{detail}</small>}
      </div>
    );
  }

  return (
    <article className="dshc-flow message-row notice-message" id={`message-${message.id}`}>
      <Info size={14} strokeWidth={1.75} aria-hidden="true" />
      <div className="notice-content"><Markdown content={message.content} /></div>
    </article>
  );
}

/** Plugin buttons under a message, for transcripts the conversation plugin does not draw (side chat). */
export function PluginMessageActions({
  message,
  contentText,
  cwd,
  sessionFile,
}: {
  message: UiMessage;
  contentText: string;
  cwd: string;
  sessionFile: string | null;
}) {
  return (
    <SlotHost
      slotKey="conversation.message.actions"
      kind="list"
      scope="session-maybe"
      compact
      props={{ cwd, sessionFile, message, contentText }}
    />
  );
}
