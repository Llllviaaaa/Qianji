/**
 * Fallback permission approval card rendered by `ExtensionDialog` when the
 * dynamic `permission` client plugin bundle has not mounted yet (cold start,
 * Safe Mode, disabled/errored client bundle, or legacy surfaces).
 */
import { permissionAnswer, type PermissionDecisionKind, type PermissionEnvelopeView } from "@qianji/protocol";
import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, Lock, MessageSquareReply, Shield, ShieldAlert, ShieldCheck, Terminal, X } from "lucide-react";
import { parseConfirmDiffMessage } from "@qianji/protocol";

export function diffLineClass(line: string): string {
  if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("@@")) {
    return "diff-line diff-meta";
  }
  if (line.startsWith("+")) return "diff-line diff-add";
  if (line.startsWith("-")) return "diff-line diff-del";
  return "diff-line";
}

export function ExtensionPermissionFallback({
  requestId,
  envelope,
  onAnswer,
}: {
  requestId: string;
  envelope: PermissionEnvelopeView;
  onAnswer: (response: { value?: string; confirmed?: boolean; cancelled?: true }) => void;
}) {
  const [trackedId, setTrackedId] = useState(requestId);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackDraft, setFeedbackDraft] = useState("");
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  if (trackedId !== requestId) {
    setTrackedId(requestId);
    setFeedbackOpen(false);
    setFeedbackDraft("");
    setSubmittedId(null);
  }

  const isSubmitting = submittedId === requestId && requestId !== "";

  const respond = (decision: PermissionDecisionKind) => {
    if (isSubmitting) return;
    if (requestId !== "") setSubmittedId(requestId);
    const trimmed = feedbackDraft.trim();
    onAnswer({ value: permissionAnswer(decision, decision === "deny" ? trimmed : undefined) });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      respond("deny");
      return;
    }
    if (feedbackOpen || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    if (event.key === "Enter") {
      if (target instanceof HTMLButtonElement) return;
      event.preventDefault();
      respond("allow_once");
    } else if ((event.key === "s" || event.key === "S") && envelope.allowSessionOption) {
      event.preventDefault();
      respond("allow_session");
    } else if ((event.key === "a" || event.key === "A") && envelope.allowAlwaysOption) {
      event.preventDefault();
      respond("allow_always");
    }
  };

  const parsedDiff = parseConfirmDiffMessage(envelope.message);
  const isAgentRequest = envelope.source === "agent_request";
  const RiskIcon = envelope.riskLevel === "high" ? ShieldAlert : envelope.riskLevel === "low" ? ShieldCheck : Shield;

  return (
    <section
      className="question-card question-confirm"
      data-permission-fallback=""
      role="dialog"
      aria-label={envelope.title}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <header className="question-card-header">
        <span className="question-kind">
          <RiskIcon size={14} />
          {isAgentRequest ? "智能体申请权限" : "需要确认"}
          {envelope.showRiskBadge ? ` · ${envelope.riskLabel}` : ""}
        </span>
        <span className="question-shortcut">
          {envelope.allowSessionOption ? "Enter 允许一次 · S 本会话允许 · Esc 拒绝" : "Enter 批准 · Esc 拒绝"}
        </span>
      </header>

      <h2>{envelope.title}</h2>

      {(envelope.toolName || envelope.requestedPermission || envelope.targetPath) && (
        <div className="question-message" style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
          {envelope.toolName && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Terminal size={12} />
              {envelope.toolName}
            </span>
          )}
          {envelope.requestedAgentMode && <span>模式: {envelope.requestedAgentMode}</span>}
          {envelope.requestedPermission && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Lock size={11} />
              权限: {envelope.requestedPermission}
            </span>
          )}
          {envelope.targetPath && <span>{envelope.targetPath}</span>}
        </div>
      )}

      {envelope.reason && <div className="question-message">申请理由：{envelope.reason}</div>}

      {parsedDiff.diffLines !== null ? (
        <div className="question-message question-message-diff">
          {parsedDiff.before && <p className="question-diff-summary">{parsedDiff.before}</p>}
          <div className="question-diff-preview" role="region" aria-label="变更预览">
            {parsedDiff.diffLines.map((line, lineIndex) => (
              <div key={`${lineIndex}-${line.slice(0, 12)}`} className={diffLineClass(line)}>
                {line || " "}
              </div>
            ))}
          </div>
          {parsedDiff.after && <p className="question-diff-summary">{parsedDiff.after}</p>}
        </div>
      ) : (
        envelope.message.trim() !== "" && <div className="question-message">{envelope.message}</div>
      )}

      {envelope.suggestedGrantLabel && (envelope.allowSessionOption || envelope.allowAlwaysOption) && (
        <div className="question-message" style={{ fontSize: 12 }}>
          同类匹配范围：<strong>{envelope.suggestedGrantLabel}</strong>
        </div>
      )}

      {feedbackOpen && envelope.allowDenyFeedback && (
        <input
          className="question-field"
          autoFocus
          value={feedbackDraft}
          placeholder="告诉智能体拒绝原因或替代做法（按 Enter 直接附言拒绝）…"
          onChange={(event) => setFeedbackDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            respond("deny");
          }}
        />
      )}

      <footer className="question-footer">
        <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => respond("deny")}>
          <X size={14} />
          {feedbackDraft.trim() !== "" ? "附言拒绝" : "拒绝"}
        </button>
        {envelope.allowDenyFeedback && !feedbackOpen && (
          <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => setFeedbackOpen(true)}>
            <MessageSquareReply size={13} />
            附言说明
          </button>
        )}
        {envelope.allowAlwaysOption && (
          <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => respond("allow_always")}>
            <ShieldCheck size={14} />
            始终允许
          </button>
        )}
        {envelope.allowSessionOption && (
          <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => respond("allow_session")}>
            <Shield size={14} />
            本会话允许
          </button>
        )}
        <button type="button" className="primary-button" autoFocus disabled={isSubmitting} onClick={() => respond("allow_once")}>
          <Check size={14} />
          {isAgentRequest && !envelope.allowSessionOption ? "批准切换" : "允许一次"}
        </button>
      </footer>
    </section>
  );
}
