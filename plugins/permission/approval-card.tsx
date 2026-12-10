import { parseConfirmDiffMessage } from "@qianji/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SlotComponentProps, SlotPropsOf } from "@qianji/client-slots";
import {
  Check,
  Lock,
  MessageSquareReply,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import {
  parsePermissionEnvelopeFromRequest,
  serializePermissionResponse,
  type PermissionDecisionKind,
  type PermissionPromptEnvelope,
} from "./shared.ts";

type ApprovalProps = SlotComponentProps<
  SlotPropsOf<"conversation.approvalDialog">,
  "session",
  unknown,
  PermissionPromptEnvelope
>;

function diffLineClass(line: string): string {
  if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("@@")) {
    return "qj-perm-diff-line is-meta";
  }
  if (line.startsWith("+")) return "qj-perm-diff-line is-add";
  if (line.startsWith("-")) return "qj-perm-diff-line is-del";
  return "qj-perm-diff-line";
}

function isTypingInExternalEditable(cardEl: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  if (cardEl !== null && cardEl.contains(active)) return false;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    return active.value.trim().length > 0;
  }
  if (active.isContentEditable) {
    return (active.textContent ?? "").trim().length > 0;
  }
  return false;
}

export function PermissionApprovalCard({ request, onAnswer, selected }: ApprovalProps) {
  const envelope = selected ?? parsePermissionEnvelopeFromRequest(request);
  const requestId = typeof request.id === "string" ? request.id : "";

  const [trackedId, setTrackedId] = useState(requestId);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackDraft, setFeedbackDraft] = useState("");
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const feedbackInputRef = useRef<HTMLInputElement>(null);

  if (trackedId !== requestId) {
    setTrackedId(requestId);
    setFeedbackOpen(false);
    setFeedbackDraft("");
    setSubmittedId(null);
  }

  const hasEnvelope = envelope !== null;
  useEffect(() => {
    if (!hasEnvelope) return;
    if (isTypingInExternalEditable(cardRef.current)) return;
    (primaryBtnRef.current ?? cardRef.current)?.focus({ preventScroll: true });
  }, [requestId, hasEnvelope]);

  useEffect(() => {
    if (!feedbackOpen) return;
    feedbackInputRef.current?.focus({ preventScroll: true });
  }, [feedbackOpen]);

  if (!envelope) return null;

  const isSubmitting = submittedId === requestId && requestId !== "";

  const respond = (decision: PermissionDecisionKind) => {
    if (isSubmitting) return;
    if (requestId !== "") setSubmittedId(requestId);
    const trimmedFeedback = feedbackDraft.trim();
    const payload = serializePermissionResponse({
      decision,
      ...(decision === "deny" && trimmedFeedback !== "" ? { feedback: trimmedFeedback } : {}),
    });
    onAnswer(requestId, { value: payload });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent?.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      respond("deny");
      return;
    }
    if (feedbackOpen || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    if (event.key === "Enter") {
      // Preserve native activation on focused buttons (e.g. Tab to "拒绝" + Enter must deny).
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
      ref={cardRef}
      tabIndex={-1}
      className={`qj-perm-card is-${envelope.riskLevel}`}
      data-qj-plugin="permission"
      data-permission-dialog=""
      data-risk-level={envelope.riskLevel}
      role="dialog"
      aria-label={envelope.title}
      onKeyDown={handleKeyDown}
    >
      <header className="qj-perm-head">
        <div className="qj-perm-head-left">
          <span className="qj-perm-kind-badge">
            <RiskIcon size={13.5} />
            <span>{isAgentRequest ? "智能体申请权限" : "需要确认"}</span>
          </span>
          {envelope.showRiskBadge && (
            <span className={`qj-perm-risk-pill is-${envelope.riskLevel}`}>{envelope.riskLabel}</span>
          )}
        </div>
        <span className="qj-perm-shortcut">
          {envelope.allowSessionOption ? "Enter 允许一次 · S 本会话允许 · Esc 拒绝" : "Enter 批准 · Esc 拒绝"}
        </span>
      </header>

      <div className="qj-perm-body">
        <h2 className="qj-perm-title">{envelope.title}</h2>

        {(envelope.toolName || envelope.requestedPermission || envelope.targetPath) && (
          <div className="qj-perm-meta-chips">
            {envelope.toolName && (
              <span className="qj-perm-chip">
                <Terminal size={11.5} />
                <span>{envelope.toolName}</span>
              </span>
            )}
            {envelope.requestedAgentMode && (
              <span className="qj-perm-chip">模式: {envelope.requestedAgentMode}</span>
            )}
            {envelope.requestedPermission && (
              <span className="qj-perm-chip">
                <Lock size={11} />
                <span>权限: {envelope.requestedPermission}</span>
              </span>
            )}
            {envelope.targetPath && <span className="qj-perm-chip">{envelope.targetPath}</span>}
          </div>
        )}

        {envelope.reason && <div className="qj-perm-reason">申请理由：{envelope.reason}</div>}

        {parsedDiff.diffLines !== null ? (
          <div>
            {parsedDiff.before !== "" && (
              <p style={{ margin: "0 0 6px", fontSize: "12.5px", color: "var(--qj-text-secondary)" }}>
                {parsedDiff.before}
              </p>
            )}
            <div className="qj-perm-diff" role="region" aria-label="变更预览">
              {parsedDiff.diffLines.map((line, idx) => (
                <div key={`${idx}-${line.slice(0, 10)}`} className={diffLineClass(line)}>
                  {line || " "}
                </div>
              ))}
            </div>
            {parsedDiff.after !== "" && (
              <p style={{ margin: "6px 0 0", fontSize: "12.5px", color: "var(--qj-text-secondary)" }}>
                {parsedDiff.after}
              </p>
            )}
          </div>
        ) : (
          envelope.message.trim() !== "" && <pre className="qj-perm-codebox">{envelope.message}</pre>
        )}

        {envelope.suggestedGrant && (envelope.allowSessionOption || envelope.allowAlwaysOption) && (
          <div className="qj-perm-scope-hint">
            同类匹配范围：<strong>{envelope.suggestedGrant.label}</strong>
          </div>
        )}

        {feedbackOpen && envelope.allowDenyFeedback && (
          <div className="qj-perm-feedback-box">
            <input
              ref={feedbackInputRef}
              type="text"
              className="qj-perm-feedback-input"
              value={feedbackDraft}
              placeholder="告诉智能体拒绝原因或替代做法（按 Enter 直接附言拒绝）…"
              onChange={(e) => setFeedbackDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent?.isComposing) return;
                e.preventDefault();
                e.stopPropagation();
                respond("deny");
              }}
            />
          </div>
        )}
      </div>

      <footer className="qj-perm-footer">
        <div className="qj-perm-footer-left">
          <button type="button" className="qj-perm-btn is-danger" disabled={isSubmitting} onClick={() => respond("deny")}>
            <X size={13.5} />
            <span>{feedbackDraft.trim() !== "" ? "附言拒绝" : "拒绝"}</span>
          </button>

          {envelope.allowDenyFeedback && !feedbackOpen && (
            <button
              type="button"
              className="qj-perm-btn is-ghost"
              disabled={isSubmitting}
              onClick={() => setFeedbackOpen(true)}
              title="附带拒绝原因或修改建议反馈给智能体"
            >
              <MessageSquareReply size={13} />
              <span>附言说明</span>
            </button>
          )}
        </div>

        <div className="qj-perm-footer-right">
          {envelope.allowAlwaysOption && (
            <button
              type="button"
              className="qj-perm-btn"
              disabled={isSubmitting}
              title={`永久允许 ${envelope.suggestedGrant?.label ?? "此类操作"}（可在设置中随时移除）`}
              onClick={() => respond("allow_always")}
            >
              <ShieldCheck size={13.5} />
              <span>始终允许</span>
            </button>
          )}

          {envelope.allowSessionOption && (
            <button
              type="button"
              className="qj-perm-btn is-session"
              disabled={isSubmitting}
              title={`当前会话内自动放行 ${envelope.suggestedGrant?.label ?? "同类操作"}`}
              onClick={() => respond("allow_session")}
            >
              <Shield size={13.5} />
              <span>本会话允许</span>
            </button>
          )}

          <button
            ref={primaryBtnRef}
            type="button"
            className="qj-perm-btn is-primary"
            disabled={isSubmitting}
            onClick={() => respond("allow_once")}
          >
            <Check size={13.5} />
            <span>{isAgentRequest && !envelope.allowSessionOption ? "批准切换" : "允许一次"}</span>
          </button>
        </div>
      </footer>
    </section>
  );
}
