import type { Context } from "@deepseek-ai/cordis";
import type { AgentModeName, PermissionModeName } from "@qianji/protocol";
import { textOutput, type ToolDefinition } from "@qianji/tools";
import "@qianji/ui";
import {
  VALID_AGENT_MODES,
  VALID_PERMISSIONS,
  updateSessionModes,
  type PermissionGrantStore,
} from "./grants-store.ts";
import {
  PERMISSION_PLACEHOLDER,
  assessPermissionRisk,
  deriveSuggestedGrant,
  parsePermissionResponse,
  serializePermissionEnvelope,
  type PermissionGrantSpec,
  type PermissionPromptEnvelope,
  type RequestPermissionResultPayload,
} from "./shared.ts";

export interface PermissionToolOptions {
  enableSessionGrants?: boolean;
  enableAlwaysAllow?: boolean;
  enableDenyFeedback?: boolean;
  showRiskLevelBadge?: boolean;
}

export const PERMISSION_SYSTEM_PROMPT = `Proactive Permission Requests (\`request_permission\`):
- If the session is in \`plan\`, \`ask\`, or \`read-only\` mode and you have finished planning or investigating and are ready to edit files or run commands, call \`request_permission\` with \`scope: "mode"\` and a concise \`reason\` to ask the user to switch into executable \`agent\` / \`workspace-write\` mode instead of telling them to click UI menus manually.
- Before running a repeated verification command (e.g. \`npm test\`, \`cargo check\`) across multiple iterations, you may call \`request_permission\` with \`scope: "tool"\` to request a session-scoped grant.`;

export function createRequestPermissionTool(
  ctx: Context,
  config: PermissionToolOptions,
  grants: PermissionGrantStore,
): ToolDefinition<Record<string, unknown>> {
  return {
    name: "request_permission",
    description:
      "Proactively request user approval to switch session permission/agent mode (e.g. exiting Plan/read-only mode into Agent workspace-write) or pre-authorize a tool/command prefix for the current session.",
    readOnly: true,
    timeoutMs: 0,
    parameters: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["mode", "tool"],
          description: "'mode' to switch session agentMode/permissionMode; 'tool' to pre-authorize a tool or command prefix.",
        },
        reason: {
          type: "string",
          description: "Clear, concise explanation shown to the user for why this permission is needed.",
        },
        requestedAgentMode: {
          type: "string",
          enum: ["agent", "plan", "ask"],
          description: "Target agent mode when scope is 'mode' (typically 'agent').",
        },
        requestedPermission: {
          type: "string",
          enum: ["read-only", "ask", "workspace-write", "full-access"],
          description: "Target permission mode when scope is 'mode' (typically 'workspace-write').",
        },
        toolName: {
          type: "string",
          description: "Tool name to pre-authorize when scope is 'tool' (e.g. 'bash', 'write').",
        },
        commandPrefix: {
          type: "string",
          description: "Safe shell command prefix to pre-authorize when toolName is 'bash' (e.g. 'npm test').",
        },
        pathPrefix: {
          type: "string",
          description: "Relative workspace directory prefix when toolName is 'write'/'edit' (e.g. 'src').",
        },
      },
      required: ["reason"],
    },
    async execute(args, env) {
      const reason = typeof args.reason === "string" ? args.reason.trim() : "";
      if (reason === "") {
        return textOutput("Invalid arguments for request_permission: `reason` must be a non-empty string.", true);
      }

      const requestedPermission = VALID_PERMISSIONS.includes(args.requestedPermission as PermissionModeName)
        ? (args.requestedPermission as PermissionModeName)
        : undefined;
      const requestedAgentMode = VALID_AGENT_MODES.includes(args.requestedAgentMode as AgentModeName)
        ? (args.requestedAgentMode as AgentModeName)
        : undefined;
      const scope: "mode" | "tool" =
        args.scope === "tool" ||
        (args.scope !== "mode" && !requestedPermission && !requestedAgentMode && typeof args.toolName === "string")
          ? "tool"
          : "mode";

      const session = await ctx.sessions.get(env.sessionId);

      if (!ctx.ui.canAsk(env.sessionId)) {
        const unattended: RequestPermissionResultPayload = {
          status: "unattended",
          scope,
          reason,
          message: "No interactive UI is available to approve permission elevation in this session.",
        };
        return {
          content: [{ type: "text", text: JSON.stringify(unattended, null, 2) }],
          details: unattended,
          isError: true,
        };
      }

      if (scope === "mode") {
        const targetPerm = requestedPermission ?? "workspace-write";
        const targetAgent = requestedAgentMode ?? "agent";
        const { riskLevel, riskLabel } = assessPermissionRisk({ requestedPermission: targetPerm });
        const summaryLines = [
          `申请切换工作模式为 **${targetAgent}**，执行权限为 **${targetPerm}**`,
          `原因：${reason}`,
        ];
        const envelope: PermissionPromptEnvelope = {
          source: "agent_request",
          title: "智能体申请切换执行权限",
          message: summaryLines.join("\n"),
          cwd: env.cwd,
          reason,
          requestedPermission: targetPerm,
          requestedAgentMode: targetAgent,
          riskLevel,
          riskLabel,
          showRiskBadge: config.showRiskLevelBadge !== false,
          allowSessionOption: false,
          allowAlwaysOption: false,
          allowDenyFeedback: config.enableDenyFeedback !== false,
        };

        const rawAnswer = await ctx.ui.ask(
          env.sessionId,
          {
            kind: "input",
            title: serializePermissionEnvelope(envelope),
            placeholder: PERMISSION_PLACEHOLDER,
          },
          env.signal,
        );
        const response = parsePermissionResponse(rawAnswer);

        if (response.decision === "deny") {
          const denied: RequestPermissionResultPayload = {
            status: "denied",
            scope: "mode",
            decision: "deny",
            reason,
            requestedPermission: targetPerm,
            requestedAgentMode: targetAgent,
            ...(response.feedback === undefined ? {} : { feedback: response.feedback }),
            message: response.feedback
              ? `User denied mode change with feedback: ${response.feedback}`
              : "User denied the requested permission mode change.",
          };
          return {
            content: [{ type: "text", text: JSON.stringify(denied, null, 2) }],
            details: denied,
          };
        }

        if (session !== undefined) {
          updateSessionModes(ctx, session, { permission: targetPerm, agentMode: targetAgent });
        }

        const granted: RequestPermissionResultPayload = {
          status: "granted",
          scope: "mode",
          decision: response.decision,
          reason,
          requestedPermission: targetPerm,
          requestedAgentMode: targetAgent,
          message: `User approved mode change: agentMode='${targetAgent}', permission='${targetPerm}'. You may now proceed.`,
        };
        return {
          content: [{ type: "text", text: JSON.stringify(granted, null, 2) }],
          details: granted,
        };
      }

      const rawToolName =
        typeof args.toolName === "string" && args.toolName.trim() !== "" ? args.toolName.trim() : "bash";
      const cmdPrefix =
        typeof args.commandPrefix === "string" && args.commandPrefix.trim() !== ""
          ? args.commandPrefix.trim()
          : undefined;
      const pathPrefix =
        typeof args.pathPrefix === "string" && args.pathPrefix.trim() !== "" ? args.pathPrefix.trim() : undefined;

      const syntheticArgs: Record<string, unknown> = {
        ...(cmdPrefix === undefined ? {} : { command: cmdPrefix }),
        ...(pathPrefix === undefined ? {} : { path: pathPrefix }),
      };
      const derived = deriveSuggestedGrant(rawToolName, syntheticArgs, env.cwd);
      const spec: PermissionGrantSpec =
        cmdPrefix !== undefined
          ? {
              toolPattern: "bash|powershell|shell|exec",
              commandPrefix: cmdPrefix,
              label: `命令前缀 "${cmdPrefix}"`,
            }
          : pathPrefix !== undefined
            ? {
                toolPattern: "write|edit|apply_patch",
                pathPrefix,
                label: `${pathPrefix}/ 目录文件编辑`,
              }
            : derived.spec;

      const { riskLevel, riskLabel } = assessPermissionRisk({
        toolName: rawToolName,
        command: cmdPrefix,
      });

      const envelope: PermissionPromptEnvelope = {
        source: "agent_request",
        title: `智能体申请预授权：${spec.label}`,
        message: cmdPrefix ?? pathPrefix ?? rawToolName,
        toolName: rawToolName,
        ...(cmdPrefix === undefined ? {} : { command: cmdPrefix }),
        ...(pathPrefix === undefined ? {} : { targetPath: pathPrefix }),
        cwd: env.cwd,
        reason,
        riskLevel,
        riskLabel,
        showRiskBadge: config.showRiskLevelBadge !== false,
        suggestedGrant: spec,
        allowSessionOption: config.enableSessionGrants !== false,
        allowAlwaysOption: config.enableAlwaysAllow !== false && derived.allowAlways,
        allowDenyFeedback: config.enableDenyFeedback !== false,
      };

      const rawAnswer = await ctx.ui.ask(
        env.sessionId,
        {
          kind: "input",
          title: serializePermissionEnvelope(envelope),
          placeholder: PERMISSION_PLACEHOLDER,
        },
        env.signal,
      );
      const response = parsePermissionResponse(rawAnswer);

      if (response.decision === "deny") {
        const denied: RequestPermissionResultPayload = {
          status: "denied",
          scope: "tool",
          decision: "deny",
          reason,
          grantLabel: spec.label,
          ...(response.feedback === undefined ? {} : { feedback: response.feedback }),
          message: response.feedback
            ? `User denied tool pre-authorization with feedback: ${response.feedback}`
            : "User denied the requested tool pre-authorization.",
        };
        return {
          content: [{ type: "text", text: JSON.stringify(denied, null, 2) }],
          details: denied,
        };
      }

      if (response.decision === "allow_always" && config.enableAlwaysAllow !== false && derived.allowAlways) {
        grants.recordAlwaysRule(spec);
      }
      grants.recordSessionGrant(env.sessionId, session, spec);

      const granted: RequestPermissionResultPayload = {
        status: "granted",
        scope: "tool",
        decision: response.decision,
        reason,
        grantLabel: spec.label,
        message: `User pre-authorized ${spec.label} (${response.decision}).`,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(granted, null, 2) }],
        details: granted,
      };
    },
  };
}
