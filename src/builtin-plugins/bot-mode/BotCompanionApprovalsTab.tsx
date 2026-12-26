/**
 * 1:1 Meta Muse Outbound Approval Queue tab (`批准`).
 */
import type { BotActionKind } from "@qianji/protocol";
import type { ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { ShieldCheck } from "lucide-react";
import { useBotController, useBotSnapshot, useBotUiState } from "./botStore";

const KIND_LABELS: Record<BotActionKind | "connector-tool", string> = {
  "connector-tool": "连接器工具 · 仅本次",
  "send-email": "邮件回复草稿（待发出）",
  "send-telegram": "Telegram 外发草稿",
  "send-feishu": "飞书推送草稿",
  "send-slack": "Slack 频道推送",
  "github-comment": "GitHub Issue / PR 评论",
  "notion-page": "Notion 页面归档",
  "trigger-webhook": "触发外部 Webhook",
  shell: "外部系统写操作",
};

export function formatApprovalSummary(summary: string): string {
  return summary.replace(/^刚刚\s*·\s*/, "")
    .replace(/已批准执行（退出码 (\d+)(?:：.*)?）/, "已批准，执行失败（退出码 $1）")
    .replace(/已批准并在本机执行完成（.*）/, "已批准，本机执行完成")
    .replace(/(本机执行完成|本机执行失败，退出码 \d+)（.*）/, "$1")
    .replace(/用户手动批准执行$/, "用户已批准，执行结果未知")
    .replace(/已批准执行$/, "已批准，执行结果未知")
    .replace(/https?:\/\/\S+/gi, "[链接已隐藏]")
    .replace(/[\w.+-]+@[\w.-]+/g, "[邮箱已隐藏]");
}

export function BotCompanionApprovalsTab({ ctx }: { readonly ctx?: Context }): ReactElement {
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const { pendingActions } = useBotUiState();
  const visibleRecent = snapshot.recentApprovals.filter((rec) => rec.timeLabel !== "已失效");

  if (snapshot.pendingApprovals.length === 0 && visibleRecent.length === 0) {
    return (
      <div className="qj-animate-page-in qj-muse-panel-center-empty">
        <ShieldCheck size={20} strokeWidth={1.75} className="qj-muse-empty-icon" />
        <div className="qj-soft-empty-title">审核</div>
        <div className="qj-soft-empty-desc">暂无批准记录</div>
      </div>
    );
  }

  return (
    <div className="qj-animate-page-in qj-sheet-pane">
      {snapshot.pendingApprovals.map((apr) => (
        <div
          key={apr.id}
          data-testid={`approval-card-${apr.id}`}
          className="qj-soft-card qj-sheet-approval-card"
        >
          <div className="qj-sheet-approval-head">
            <div className="qj-sheet-circle-icon">
              <ShieldCheck size={15} />
            </div>
            <div className="qj-sheet-approval-titles">
              <div className="qj-sheet-kicker">
                {apr.deliveryStartedAt !== undefined ? "外发结果待核对" : KIND_LABELS[apr.kind ?? "shell"] ?? "外发操作"}
              </div>
              <div className="qj-sheet-card-title">{apr.title}</div>
              <div className="qj-sheet-card-sub">{apr.commandSignature}</div>
            </div>
          </div>

          {apr.recipient && (
            <div className="qj-sheet-card-sub">
              <strong>收件对象：</strong>
              {apr.recipient}
              {apr.subject ? ` · ${apr.subject}` : ""}
            </div>
          )}

          {apr.draftBody ? (
            <pre className="qj-sheet-draft-pre">{apr.draftBody}</pre>
          ) : (
            <p className="qj-sheet-card-desc">{apr.summary}</p>
          )}

          {apr.deliveryStartedAt !== undefined && (
            <p className="qj-sheet-card-desc" role="status">尚未收到回执，请先核对发送记录。关闭本项不会撤回已发出的内容。</p>
          )}
          <div className="qj-sheet-card-actions">
            <button
              type="button"
              className="qj-primary-pill-btn qj-sheet-pill-fill"
              disabled={apr.deliveryStartedAt !== undefined || pendingActions.includes("approval:" + apr.id)}
              onClick={() => void ctrl.resolveApproval(apr.id, "approved")}
            >
              {pendingActions.includes("approval:" + apr.id) ? "处理中…" : apr.deliveryStartedAt !== undefined ? "请勿重复发送" : "批准并执行"}
            </button>
            <button
              type="button"
              className="qj-soft-btn qj-sheet-pill-fill surface"
              disabled={pendingActions.includes("approval:" + apr.id)}
              onClick={() => void ctrl.resolveApproval(apr.id, "denied")}
            >
              {apr.deliveryStartedAt !== undefined ? "关闭此项" : "拒绝"}
            </button>
          </div>
        </div>
      ))}

      {visibleRecent.length > 0 && (
        <div className="qj-sheet-recent-block">
          <div className="qj-sheet-recent-head">
            <div className="qj-sheet-day-title">最近审核记录</div>
            <button
              type="button"
              data-testid="clear-recent-approvals-btn"
              disabled={pendingActions.includes("clear-history")}
              className="qj-sheet-recent-clear-btn"
              onClick={() => void ctrl.clearApprovalHistory()}
            >
              清空记录
            </button>
          </div>
          {visibleRecent.map((rec) => (
            <div key={rec.id} className="qj-soft-card qj-sheet-recent-row">
              <div className="qj-sheet-recent-copy">
                <div className="qj-sheet-card-title">{formatApprovalSummary(rec.title)}</div>
                <div className="qj-sheet-card-sub">
                  {new Date(rec.resolvedAt).toLocaleString("zh-CN", { hour12: false })} · #{rec.id.slice(-8)}
                </div>
                <details className="qj-sheet-card-sub">
                  <summary>{formatApprovalSummary(rec.summary)}</summary>
                  <div>审核编号 {rec.id}</div>
                  <div>审核结果仅表示授权决定，实际执行结果以任务回执为准。</div>
                </details>
              </div>
              <span className="qj-sheet-activity-time">{rec.timeLabel}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
