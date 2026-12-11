/**
 * Built-in default slot components for `conversation.thinking`,
 * `conversation.toolCall` and `conversation.markdown.codeBlock`
 * (ADR 0023 `core-conversation`).
 */
import { useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy, Sparkles
} from "lucide-react";
import { Markdown } from "@qianji/client-primitives";
import {
  type ConversationCodeBlockSlotProps,
  type ConversationThinkingSlotProps,
  type ConversationToolCallSlotProps,
  type SlotComponentProps,
} from "@qianji/client-slots";
import {
  singleLineExcerpt
} from "./conversationHelpers";

/* ── conversation.thinking ── */

export function CoreThinkingBlock({
  thinking,
  isStreaming = false,
  cwd,
}: SlotComponentProps<ConversationThinkingSlotProps, "session">): ReactNode {
  const [expanded, setExpanded] = useState(isStreaming);
  const trimmed = thinking.trim();
  if (trimmed === "") return null;

  const summary = singleLineExcerpt(trimmed.replace(/\*\*/g, ""), 72);

  return (
    <div
      className="dshc-reasoning"
      data-variant="think"
      data-state={isStreaming ? "running" : "ok"}
      data-expanded={expanded || undefined}
    >
      <button
        type="button"
        className="dshc-reasoning-row"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <Sparkles size={13} strokeWidth={1.75} aria-hidden="true" />
        <span className="dshc-reasoning-title">思考</span>
        {!expanded && (
          <span className="dshc-reasoning-summary">
            <span className="dshc-reasoning-summary-text">{summary}</span>
          </span>
        )}
        {expanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
      </button>
      {expanded && (
        <div className="dshc-think-body" role="log" aria-label="思考过程">
          <div className="dshc-md dshc-md-compact" data-markdown-variant="compact">
            <Markdown content={trimmed} cwd={cwd} />
          </div>
        </div>
      )}
    </div>
  );
}

/* ── conversation.toolCall ── */

export function CoreToolCallCard({
  call,
  renderFactory,
}: SlotComponentProps<ConversationToolCallSlotProps, "session">): ReactNode {
  return renderFactory("host.conversation.toolCall", { call });
}

/* ── conversation.markdown.codeBlock ── */

export function CoreCodeBlock({
  language,
  code,
}: SlotComponentProps<ConversationCodeBlockSlotProps, "session">): ReactNode {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    if (typeof navigator === "undefined" || navigator.clipboard === undefined) return;
    void navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopied(true);
        if (typeof window !== "undefined") {
          window.setTimeout(() => setCopied(false), 1200);
        }
      })
      .catch(() => undefined);
  };

  return (
    <div className="dshc-code-card" data-code-language={language}>
      <div className="dshc-code-card-header">
        <span className="dshc-code-card-title">{language}</span>
        <button
          type="button"
          className="dshc-action"
          aria-label={copied ? "已复制代码" : "复制代码"}
          title={copied ? "已复制" : "复制代码"}
          onClick={handleCopy}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
        </button>
      </div>
      <div className="dshc-code-card-body">
        <pre className="dshc-code-pre">
          <code className={`language-${language}`}>{code}</code>
        </pre>
      </div>
    </div>
  );
}
