import { formatDraftCommentsPrompt, matchesReviewPath } from "@qianji/protocol";
import { useComposerState } from "../../sdk/frontendServices";
import { revealMainComposer } from "../../lib/revealMainComposer";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, MessageSquarePlus, Pencil, Send, Sparkles, Trash2, X } from "lucide-react";
import type { CodeReviewComment } from "@qianji/protocol";
import {
  dispatchWorkbenchPrompt,
  type DraftDiffComment,
} from "../../store/workbenchLayoutStore";

export function partitionAiCommentsForFile(
  comments: readonly CodeReviewComment[],
  diffFilePath: string,
): { byLine: Map<number, CodeReviewComment[]>; fileLevel: CodeReviewComment[] } {
  const byLine = new Map<number, CodeReviewComment[]>();
  const fileLevel: CodeReviewComment[] = [];
  for (const comment of comments) {
    if (!matchesReviewPath(comment.file, diffFilePath)) continue;
    if (comment.start !== null && comment.start > 0) {
      const bucket = byLine.get(comment.start);
      if (bucket) bucket.push(comment);
      else byLine.set(comment.start, [comment]);
    } else {
      fileLevel.push(comment);
    }
  }
  return { byLine, fileLevel };
}

export interface InlineCommentComposerProps {
  file: string;
  line: number;
  side: "new" | "old";
  body: string;
  onChange: (body: string) => void;
  onSave: (body: string) => void;
  onAddToDraft?: (body: string) => void;
  onDismiss?: () => void;
  onCancel: () => void;
}

export function InlineCommentComposer({
  file,
  line,
  side,
  body,
  onChange,
  onSave,
  onAddToDraft,
  onDismiss,
  onCancel,
}: InlineCommentComposerProps) {
  const submit = () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    onSave(trimmed);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      (onDismiss ?? onCancel)();
    }
  };

  return (
    <div className="pid-wb-inline-comment-box is-composer" role="region" aria-label={`在 ${file} 第 ${line} 行添加批注`}>
      <div className="pid-wb-inline-comment-head">
        <span className="pid-wb-inline-comment-tag">
          <MessageSquarePlus size={12} />
          <span>{side === "old" ? `旧行 ${line}` : `第 ${line} 行`}批注</span>
        </span>
        <button
          type="button"
          className="pid-wb-icon-btn"
          title="收起批注 (Esc)"
          aria-label="收起批注"
          onClick={onDismiss ?? onCancel}
        >
          <X size={12} />
        </button>
      </div>
      <textarea
        autoFocus
        rows={2}
        className="pid-wb-inline-comment-input"
        placeholder="描述希望 Agent 修改的内容（Ctrl+Enter 保存）…"
        value={body}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="pid-wb-inline-comment-actions">
        <button type="button" className="pid-wb-btn small" onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="pid-wb-btn small"
          disabled={body.trim() === ""}
          onClick={submit}
        >
          <Check size={12} />
          <span>保存批注</span>
        </button>
        {onAddToDraft && <button type="button" className="pid-wb-btn small primary"
          title="追加到主对话草稿，稍后再发送" disabled={!body.trim()}
          onClick={() => onAddToDraft(body.trim())}>加入草稿</button>}
      </div>
    </div>
  );
}

export interface UserDraftCommentCardProps {
  comment: DraftDiffComment;
  lineChanged: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

export function UserDraftCommentCard({ comment, lineChanged, onEdit, onDelete }: UserDraftCommentCardProps) {
  const text = useComposerState()?.draft;
  const prompt = formatDraftCommentsPrompt([comment]);
  const inserted = text === prompt || text?.endsWith("\n\n" + prompt);
  return (
    <div className="pid-wb-inline-comment-box is-user">
      <div className="pid-wb-inline-comment-head">
        <span className="pid-wb-inline-comment-tag">
          <MessageSquarePlus size={12} />
          <span>{inserted ? "已加入草稿" : `待发送批注 · ${comment.side === "old" ? "旧 " : ""}L${comment.line}`}</span>
        </span>
        <div className="pid-wb-subbar-actions">
          <button type="button" className="pid-wb-icon-btn" title="编辑批注" onClick={onEdit}>
            <Pencil size={11} />
          </button>
          <button type="button" className="pid-wb-icon-btn" title="删除批注" onClick={onDelete}>
            <Trash2 size={11} />
          </button>
        </div>
      </div>
      {lineChanged && (
        <p className="pid-wb-inline-comment-body [overflow-wrap:anywhere]">
          此行已变化，批注仍引用原文「{comment.lineText.trim() ? comment.lineText : "空白行"}」
        </p>
      )}
      <p className="pid-wb-inline-comment-body">{comment.body}</p>
    </div>
  );
}

export interface AiReviewCommentCardProps {
  comment: CodeReviewComment;
}

export function AiReviewCommentCard({ comment }: AiReviewCommentCardProps) {
  const lineLabel = comment.start !== null
    ? comment.end && comment.end !== comment.start
      ? `L${comment.start}-${comment.end}`
      : `L${comment.start}`
    : null;

  const handleAskAgentToFix = () => {
    const loc = lineLabel ? `${comment.file}:${lineLabel}` : comment.file;
    const prompt = [
      `请修复代码审查中指出的问题（${loc}）：`,
      `**${comment.title}**`,
      comment.body,
    ].join("\n\n");
    void dispatchWorkbenchPrompt(prompt);
  };

  return (
    <div className="pid-wb-inline-comment-box is-ai" data-ai-review-comment={comment.id}>
      <div className="pid-wb-inline-comment-head">
        <span className="pid-wb-inline-comment-tag is-ai">
          <Sparkles size={12} />
          {comment.priority !== null && (
            <span className={`pid-wb-priority-pill p${Math.min(Math.max(comment.priority, 0), 3)}`}>
              P{comment.priority}
            </span>
          )}
          <span>{comment.title}</span>
          {lineLabel && <span className="pid-wb-muted">{lineLabel}</span>}
        </span>
        <button
          type="button"
          className="pid-wb-btn small"
          onClick={handleAskAgentToFix}
        >
          让 Agent 修复
        </button>
      </div>
      <p className="pid-wb-inline-comment-body">{comment.body}</p>
    </div>
  );
}

export interface DraftReviewSubmitBarProps {
  cwd: string;
  comments: readonly DraftDiffComment[];
  children?: ReactNode;
  onClear: (submitted?: readonly DraftDiffComment[]) => void;
}

export function DraftReviewSubmitBar({ cwd, comments, onClear, children }: DraftReviewSubmitBarProps) {
  const [sending, setSending] = useState(false);
  const draft = useComposerState()?.draft;

  if (comments.length === 0) return children ?? null;

  const prompt = formatDraftCommentsPrompt(comments);
  const inserted = draft === prompt || draft?.endsWith("\n\n" + prompt);

  if (inserted && children) return children;

  const handleSend = async () => {
    if (sending) return;
    setSending(true);
    try {
      const sent = await dispatchWorkbenchPrompt(prompt, { cwd });
      if (sent) onClear(comments);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="pid-wb-review-submit-bar" role="region" aria-label="批注汇总操作栏">
      <div className="pid-wb-review-submit-info">
        <span className="pid-wb-badge">{comments.length} 条批注</span>
        <span className="pid-wb-muted">{inserted ? "已加入草稿，发送前可在输入框中修改" : "将合并为一轮指令发给当前对话"}</span>
      </div>
      <div className="pid-wb-subbar-actions">
        <button type="button" className="pid-wb-btn small" onClick={() => onClear()}>
          {inserted ? "清除批注副本" : "清空"}
        </button>
        {!inserted && <button
          type="button"
          className="pid-wb-btn small"
          onClick={() => void dispatchWorkbenchPrompt(prompt, { prefillOnly: true, cwd }).then(done => {
            if (done) revealMainComposer();
          })}
        >
          填入输入框
        </button>}
        {!inserted && <button
          type="button"
          className="pid-wb-btn small primary"
          disabled={sending}
          onClick={() => void handleSend()}
        >
          <Send size={12} />
          <span>{sending ? "发送中…" : "发送给 Agent 修改"}</span>
        </button>}
      </div>
    </div>
  );
}
