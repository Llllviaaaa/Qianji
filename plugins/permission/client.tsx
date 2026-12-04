import { useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { callHostRpc, useActiveSession, useHostRpcQuery } from "@qianji/client";
import type { SlotComponentProps, SlotPropsOf } from "@qianji/client-slots";
import {
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { PermissionApprovalCard } from "./approval-card.tsx";
import {
  parsePermissionEnvelopeFromRequest,
  parseRequestPermissionResult,
  type PermissionInspectResult,
  type PermissionPromptEnvelope,
} from "./shared.ts";
import { PERMISSION_SCOPED_CSS } from "./styles.ts";

export { PermissionApprovalCard };

export const name = "permission";
export const inject = ["slots", "styles"];

type ToolCallProps = SlotComponentProps<SlotPropsOf<"conversation.toolCall">, "session">;
type SettingsSectionProps = SlotComponentProps<SlotPropsOf<"settings.sections">, "root">;

export function PermissionToolCallCard({ call, state }: ToolCallProps) {
  const rawArgs = (typeof call.args === "object" && call.args !== null ? call.args : {}) as Record<string, unknown>;
  const parsed = parseRequestPermissionResult(call.result);
  const reason = parsed?.reason ?? (typeof rawArgs.reason === "string" ? rawArgs.reason : "申请执行权限");

  const targetSummary =
    parsed?.grantLabel ??
    (parsed?.requestedPermission
      ? `${parsed.requestedAgentMode ?? "agent"} · ${parsed.requestedPermission}`
      : typeof rawArgs.requestedPermission === "string"
        ? `${typeof rawArgs.requestedAgentMode === "string" ? rawArgs.requestedAgentMode : "agent"} · ${rawArgs.requestedPermission}`
        : typeof rawArgs.commandPrefix === "string"
          ? `命令前缀 "${rawArgs.commandPrefix}"`
          : typeof rawArgs.toolName === "string"
            ? rawArgs.toolName
            : "会话权限");

  const badge =
    state === "running"
      ? { label: "等待审批…", cls: "is-running" }
      : parsed?.status === "granted"
        ? {
            label:
              parsed.decision === "allow_always"
                ? "已始终允许"
                : parsed.decision === "allow_session"
                  ? "本会话已允许"
                  : "已批准",
            cls: "",
          }
        : { label: "已拒绝", cls: "is-denied" };

  return (
    <div className="qj-perm-tool-card" data-qj-plugin="permission" data-tool-card="request_permission">
      <div className="qj-perm-tool-main">
        {state === "running" ? <LoaderCircle size={13.5} /> : <ShieldCheck size={14} />}
        <span className="qj-perm-tool-text" title={`${targetSummary} — ${reason}`}>
          <strong>权限申请（{targetSummary}）</strong>：{reason}
          {parsed?.feedback ? `（反馈：${parsed.feedback}）` : ""}
        </span>
      </div>
      <span className={`qj-perm-tool-pill ${badge.cls}`}>{badge.label}</span>
    </div>
  );
}

export function PermissionGrantsSettingsSection({ page }: SettingsSectionProps) {
  const activeSession = useActiveSession();
  const sessionId = activeSession.sessionId?.trim() ?? "";
  const [busy, setBusy] = useState(false);

  const shouldRender = page === "plugins" || page === "general";
  const { data, refetch } = useHostRpcQuery<PermissionInspectResult>(
    "permissionPlugin.inspect",
    sessionId !== "" ? { sessionId } : {},
    { enabled: shouldRender },
  );

  if (!shouldRender) return null;

  const sessionGrants = data?.sessionGrants ?? [];
  const alwaysRules = data?.alwaysRules ?? [];

  if (page === "general" && sessionGrants.length === 0 && alwaysRules.length === 0) {
    return null;
  }

  const revokeSession = async (grantId?: string) => {
    if (sessionId === "" || busy) return;
    setBusy(true);
    try {
      await callHostRpc("permissionPlugin.revokeSessionGrant", {
        sessionId,
        ...(grantId === undefined ? {} : { grantId }),
      });
      await refetch();
    } finally {
      setBusy(false);
    }
  };

  const removeAlways = async (ruleId?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await callHostRpc("permissionPlugin.removeAlwaysRule", ruleId === undefined ? {} : { ruleId });
      await refetch();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="settings-layered-section settings-plugin-section"
      data-qj-plugin="permission"
      data-testid="permission-grants-settings-section"
    >
      <div className="qj-perm-settings">
        <div className="qj-perm-settings-head">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <ShieldCheck size={15} style={{ color: "var(--qj-brand-primary)" }} />
            <strong style={{ fontSize: "13px" }}>会话临时授权与持久允许规则</strong>
          </div>
          <button type="button" className="qj-perm-btn" disabled={busy} onClick={() => void refetch()}>
            <RefreshCw size={12} />
            <span>刷新</span>
          </button>
        </div>

        {sessionGrants.length === 0 && alwaysRules.length === 0 ? (
          <div style={{ fontSize: "12px", color: "var(--qj-text-secondary)" }}>
            暂无已记录的「本会话允许」或「始终允许」规则。在工具审批弹窗中点击对应按钮即可在此集中查看或撤销。
          </div>
        ) : (
          <div className="qj-perm-rule-list">
            {sessionGrants.map((item) => (
              <div key={item.id} className="qj-perm-rule-row">
                <span>
                  <strong>[本会话]</strong> {item.label}
                </span>
                <button
                  type="button"
                  className="qj-perm-btn is-danger"
                  disabled={busy}
                  onClick={() => void revokeSession(item.id)}
                >
                  <Trash2 size={12} />
                  <span>撤销</span>
                </button>
              </div>
            ))}
            {alwaysRules.map((item) => (
              <div key={item.id} className="qj-perm-rule-row">
                <span>
                  <strong>[始终允许]</strong> {item.label}
                </span>
                <button
                  type="button"
                  className="qj-perm-btn is-danger"
                  disabled={busy}
                  onClick={() => void removeAlways(item.id)}
                >
                  <Trash2 size={12} />
                  <span>移除</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function apply(ctx: Context): void {
  ctx.styles.inject(PERMISSION_SCOPED_CSS, "permission:styles");

  ctx.slots.register<"conversation.approvalDialog", unknown, PermissionPromptEnvelope>(
    "conversation.approvalDialog",
    {
      id: "permission:approval-dialog",
      priority: 25,
      select: (props) => parsePermissionEnvelopeFromRequest(props.request) ?? false,
      component: PermissionApprovalCard,
    },
  );

  ctx.slots.register("conversation.toolCall", {
    id: "permission:tool-call",
    key: ["request_permission"],
    priority: 20,
    component: PermissionToolCallCard,
  });

  ctx.slots.register("settings.sections", {
    id: "permission:settings-grants",
    order: 45,
    component: PermissionGrantsSettingsSection,
  });
}

export default {
  name,
  inject,
  apply,
};
