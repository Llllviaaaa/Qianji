import { useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { callHostRpc, openSettingsPage, useActiveSession, useHostRpcQuery } from "@qianji/client";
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

const permissionPage = "plugin:feature:builtin:permission";

export function PermissionGrantsSettingsSection({ page }: SettingsSectionProps) {
  const sessionId = useActiveSession().sessionId?.trim() ?? "";
  if (page !== permissionPage && page !== "general") return null;
  return <SavedGrants key={sessionId} sessionId={sessionId} shortcut={page === "general"} />;
}

function SavedGrants({ sessionId, shortcut }: { sessionId: string; shortcut: boolean }) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [failure, setFailure] = useState(false);
  const { data, error, loading, refetch } = useHostRpcQuery<PermissionInspectResult>(
    "permissionPlugin.inspect", sessionId ? { sessionId } : {},
  );
  const grants = [
    ...(data?.sessionGrants ?? []).map(item => ({ ...item, temporary: true })),
    ...(data?.alwaysRules ?? []).map(item => ({ ...item, temporary: false })),
  ];
  if (shortcut) {
    if (!grants.length) return null;
    return (
      <section className="qj-settings-shortcut" data-qj-plugin="permission">
        <div>
          <strong>已保存的授权</strong>
          <p>当前有 {grants.length} 条记录。可以到权限审批中查看或撤销。</p>
        </div>
        <button type="button" className="secondary-button" onClick={() => openSettingsPage(permissionPage)}>
          查看权限审批
        </button>
      </section>
    );
  }

  const revoke = async (id: string, temporary: boolean) => {
    // Empty ids select the bulk endpoints. Only revoke the explicitly selected rule.
    if (busy || !id.trim() || (temporary && !sessionId)) return;
    setBusy(true);
    setFailure(false);
    try {
      if (temporary) await callHostRpc("permissionPlugin.revokeSessionGrant", { sessionId, grantId: id });
      else await callHostRpc("permissionPlugin.removeAlwaysRule", { ruleId: id });
      setConfirm(undefined);
      await refetch();
    } catch {
      setFailure(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="qj-perm-settings" data-qj-plugin="permission" data-testid="permission-grants-settings-section">
      <div className="qj-perm-settings-head">
        <h2 tabIndex={-1} data-settings-field="permission-grants">已保存的授权</h2>
        <button type="button" className="qj-perm-btn" disabled={busy || loading} onClick={() => {
          setConfirm(undefined);
          setFailure(false);
          void refetch();
        }}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      {error ? <p role="alert">无法刷新授权记录，请稍后重试。</p>
        : failure ? <p role="alert">撤销失败，请刷新记录后重试。</p>
        : loading ? <p role="status">正在读取授权记录…</p>
        : !grants.length ? <p>还没有已保存的授权。审批时选择「本会话允许同类」或「始终允许」后，可以在这里撤销。</p>
        : <p>撤销会立即生效，下一次操作将按当前权限重新判断。</p>}
      {grants.map(({ id, label, temporary }) => {
        const key = (temporary ? "session:" : "always:") + id;
        const pending = confirm === key;
        const scope = temporary ? "本次对话" : "始终允许";
        return (
          <div key={key} className="qj-perm-rule-row">
            <div><span>{scope}</span><strong>{label}</strong></div>
            <div>
              {pending && <button type="button" className="qj-perm-btn" disabled={busy}
                onClick={() => setConfirm(undefined)}>取消</button>}
              <button type="button" className="qj-perm-btn is-danger" disabled={busy || !!error || !id.trim()}
                aria-label={(pending ? "确认撤销" : "撤销") + " " + scope + " " + label}
                onClick={() => { if (pending) void revoke(id, temporary); else setConfirm(key); }}>
                {!pending && <Trash2 size={13} />}{pending ? "确认撤销" : "撤销"}
              </button>
            </div>
          </div>
        );
      })}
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
