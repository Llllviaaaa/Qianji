import type { Context } from "@deepseek-ai/cordis";
import "@qianji/commands";
import { ErrorCode } from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import { SectionOrder } from "@qianji/system-prompt";
import "@qianji/ui";
import {
  VALID_AGENT_MODES,
  VALID_PERMISSIONS,
  createPermissionGrantStore,
  reconstructSessionGrants,
  resolveSessionModes,
  updateSessionModes,
} from "./grants-store.ts";
import { PERMISSION_SYSTEM_PROMPT, createRequestPermissionTool } from "./request-tool.ts";
import {
  PERMISSION_PLACEHOLDER,
  assessPermissionRisk,
  deriveSuggestedGrant,
  extractPrimaryPath,
  extractShellCommand,
  isRecord,
  matchesGrantRules,
  parsePermissionResponse,
  serializePermissionEnvelope,
  type AgentModeValue,
  type PermissionInspectResult,
  type PermissionModeValue,
  type PermissionPromptEnvelope,
} from "./shared.ts";

export { PERMISSION_SYSTEM_PROMPT, reconstructSessionGrants };

export const name = "permission";
export const inject = ["tools", "ui", "sessions", "commands", "rpc", "systemPrompt", "hostInfo"];

export interface PermissionPluginConfig {
  enableSessionGrants?: boolean;
  enableAlwaysAllow?: boolean;
  enableDenyFeedback?: boolean;
  enableRequestTool?: boolean;
  showRiskLevelBadge?: boolean;
}

export function apply(ctx: Context, config: PermissionPluginConfig = {}): void {
  const grants = createPermissionGrantStore(ctx, name);

  // 1. Upgrade core Permissions confirm prompt with Session Grants, Always Allow, and Deny Feedback
  ctx.inject(["permissions"], (permCtx) => {
    permCtx.effect(
      () =>
        permCtx.permissions.registerConfirmHandler(async (req) => {
          const activeSessionGrants =
            config.enableSessionGrants !== false ? grants.getSessionGrants(req.sessionId, req.session) : [];
          const activeAlwaysRules = config.enableAlwaysAllow !== false ? grants.getAlwaysRules() : [];
          const combinedRules = [...activeAlwaysRules, ...activeSessionGrants];

          const matched = matchesGrantRules(combinedRules, req.toolName, req.args, req.cwd);
          if (matched !== undefined) {
            return { allowed: true };
          }

          const command = extractShellCommand(req.args);
          const targetPath = extractPrimaryPath(req.args);
          const { riskLevel, riskLabel } = assessPermissionRisk({
            toolName: req.toolName,
            command,
            message: req.message,
          });
          const { spec, allowAlways } = deriveSuggestedGrant(req.toolName, req.args, req.cwd);

          const envelope: PermissionPromptEnvelope = {
            source: "tool_guard",
            title: req.title,
            message: req.message,
            toolName: req.toolName,
            ...(command === undefined ? {} : { command }),
            ...(targetPath === undefined ? {} : { targetPath }),
            cwd: req.cwd,
            riskLevel,
            riskLabel,
            showRiskBadge: config.showRiskLevelBadge !== false,
            suggestedGrant: spec,
            allowSessionOption: config.enableSessionGrants !== false,
            allowAlwaysOption: config.enableAlwaysAllow !== false && allowAlways,
            allowDenyFeedback: config.enableDenyFeedback !== false,
          };

          const rawAnswer = await permCtx.ui.ask(
            req.sessionId,
            {
              kind: "input",
              title: serializePermissionEnvelope(envelope),
              placeholder: PERMISSION_PLACEHOLDER,
            },
            req.signal,
          );

          const response = parsePermissionResponse(rawAnswer);
          if (response.decision === "allow_once") {
            return { allowed: true };
          }
          if (response.decision === "allow_session") {
            if (config.enableSessionGrants !== false) {
              grants.recordSessionGrant(req.sessionId, req.session, spec);
            }
            return { allowed: true };
          }
          if (response.decision === "allow_always") {
            if (config.enableAlwaysAllow !== false && allowAlways) {
              grants.recordAlwaysRule(spec);
            }
            if (config.enableSessionGrants !== false) {
              grants.recordSessionGrant(req.sessionId, req.session, spec);
            }
            return { allowed: true };
          }

          const reason = response.feedback
            ? `${req.title} denied by user — User guidance: ${response.feedback}`
            : `${req.title} denied by user`;
          return { allowed: false, reason };
        }),
      `${name}: confirmHandler`,
    );
  });

  // 2. Register `request_permission` proactive tool for Agent mode transitions & pre-approvals
  if (config.enableRequestTool !== false) {
    const requestPermissionTool = createRequestPermissionTool(ctx, config, grants);
    ctx.effect(() => ctx.tools.register(requestPermissionTool), `${name}: tool request_permission`);
    ctx.effect(
      () =>
        ctx.systemPrompt.section(
          "permission-request-guidance",
          ({ tools }) => (tools.some((t) => t.name === "request_permission") ? PERMISSION_SYSTEM_PROMPT : undefined),
          { order: SectionOrder.guidelines + 23 },
        ),
      `${name}: system-prompt`,
    );
  }

  // 3. Slash commands `/permission` and `/permissions`
  const executePermissionCommand = async (
    rawArgs: string,
    env: { sessionId?: string },
  ): Promise<{ output: string; isError?: boolean }> => {
    const session = env.sessionId ? await ctx.sessions.get(env.sessionId) : undefined;
    const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
    const sub = (tokens[0] ?? "").toLowerCase();

    if (sub === "" || sub === "status" || sub === "list") {
      const modes = resolveSessionModes(ctx, session);
      const sGrants = env.sessionId ? grants.getSessionGrants(env.sessionId, session) : [];
      const alwaysRules = grants.getAlwaysRules();
      const lines = [
        "### 当前权限与授权状态",
        "",
        `- **工作模式 (Agent Mode)**：\`${modes.agentMode}\``,
        `- **配置权限 (Permission)**：\`${modes.permission}\``,
        `- **当前生效权限 (Effective)**：\`${modes.effective}\``,
        `- **本会话临时放行规则**：${sGrants.length} 条${sGrants.length > 0 ? `（${sGrants.map((g) => g.label).join("、")}）` : ""}`,
        `- **持久始终允许规则**：${alwaysRules.length} 条${alwaysRules.length > 0 ? `（${alwaysRules.map((g) => g.label).join("、")}）` : ""}`,
        "",
        "> 用法：`/permission <read-only|ask|workspace-write|full-access>` 切换权限，`/permission mode <agent|plan|ask>` 切换工作模式，`/permission clear` 清空本会话临时授权。",
      ];
      return { output: lines.join("\n") };
    }

    if (sub === "clear" || sub === "reset") {
      if (!env.sessionId || !session) {
        return { output: "当前尚未创建会话，无需清理会话级临时授权。" };
      }
      grants.clearSessionGrants(env.sessionId, session);
      return { output: "已清空当前会话的全部「本会话允许」临时授权记录。" };
    }

    if (sub === "mode") {
      const targetMode = (tokens[1] ?? "").toLowerCase() as AgentModeValue;
      if (!VALID_AGENT_MODES.includes(targetMode)) {
        return { output: "用法：`/permission mode <agent|plan|ask>`", isError: true };
      }
      if (!session) return { output: "请先发送一条消息创建会话后再切换模式。", isError: true };
      updateSessionModes(ctx, session, { agentMode: targetMode });
      return { output: `已将当前会话工作模式切换为 \`${targetMode}\`。` };
    }

    if (VALID_PERMISSIONS.includes(sub as PermissionModeValue)) {
      if (!session) return { output: "请先发送一条消息创建会话后再切换权限。", isError: true };
      updateSessionModes(ctx, session, { permission: sub as PermissionModeValue });
      return { output: `已将当前会话执行权限切换为 \`${sub}\`。` };
    }

    return {
      output:
        "未知子命令。可用：`/permission status`、`/permission <read-only|ask|workspace-write|full-access>`、`/permission mode <agent|plan|ask>`、`/permission clear`。",
      isError: true,
    };
  };

  for (const cmdName of ["permission", "permissions"] as const) {
    ctx.effect(
      () =>
        ctx.commands.register({
          name: cmdName,
          description: "查看或切换当前会话权限模式、工作模式与「本会话允许」临时白名单",
          argsHint: "[status | ask | workspace-write | full-access | read-only | mode <agent|plan|ask> | clear]",
          source: "plugin",
          execute: (rawArgs, env) => executePermissionCommand(rawArgs, env),
        }),
      `${name}: /${cmdName}`,
    );
  }

  // 4. JSON-RPC endpoints for Settings / UI inspection & revocation
  ctx.effect(
    () =>
      ctx.rpc.method("permissionPlugin.inspect", async (params): Promise<PermissionInspectResult> => {
        const p = isRecord(params) ? params : {};
        const sessionId =
          typeof p.sessionId === "string" && p.sessionId.trim() !== "" ? p.sessionId.trim() : undefined;
        const session = sessionId !== undefined ? await ctx.sessions.get(sessionId) : undefined;
        return {
          modes: resolveSessionModes(ctx, session),
          sessionGrants: sessionId !== undefined ? grants.getSessionGrants(sessionId, session) : [],
          alwaysRules: grants.getAlwaysRules(),
        };
      }),
    `${name}: permissionPlugin.inspect`,
  );

  ctx.effect(
    () =>
      ctx.rpc.method("permissionPlugin.revokeSessionGrant", async (params) => {
        const p = isRecord(params) ? params : {};
        if (typeof p.sessionId !== "string" || p.sessionId.trim() === "") {
          throw new RpcError(ErrorCode.InvalidParams, "sessionId must be a non-empty string");
        }
        const sessionId = p.sessionId.trim();
        const session = await ctx.sessions.get(sessionId);
        const grantId = typeof p.grantId === "string" && p.grantId.trim() !== "" ? p.grantId.trim() : undefined;

        if (grantId === undefined) {
          grants.clearSessionGrants(sessionId, session);
        } else {
          grants.revokeSessionGrant(sessionId, session, grantId);
        }
        return {
          sessionGrants: grants.getSessionGrants(sessionId, session),
        };
      }),
    `${name}: permissionPlugin.revokeSessionGrant`,
  );

  ctx.effect(
    () =>
      ctx.rpc.method("permissionPlugin.removeAlwaysRule", async (params) => {
        const p = isRecord(params) ? params : {};
        const ruleId = typeof p.ruleId === "string" && p.ruleId.trim() !== "" ? p.ruleId.trim() : undefined;
        return { alwaysRules: grants.removeAlwaysRule(ruleId) };
      }),
    `${name}: permissionPlugin.removeAlwaysRule`,
  );
}

export default {
  name,
  inject,
  apply,
};
