/**
 * Swarm worker child-session provisioning, role-tiered tool allowlists,
 * unattended UI marking, and isolated workspace write confinement (`@qianji/swarm`).
 */
import type { Context } from "@deepseek-ai/cordis";
import type { SwarmMemberRole } from "@qianji/protocol";
import type { Session } from "@qianji/session";
import {
  buildForkedContextSeed,
  confineSessionWritesToWorkspace,
  resolveSubagentAllowedTools,
  SHELL_VERIFICATION_TOOLS,
  type WorkspaceWriteGuardMessages,
} from "@qianji/subagents";

export const SWARM_TOOL_GROUP = "swarm";
export const SWARM_GROUP_DESCRIPTION =
  "Native multi-agent swarm coordination (swarm, read_board, post_message, swarm_wait)";

export const SWARM_TOOL_NAMES = [
  "swarm",
  "read_board",
  "post_message",
  "swarm_wait",
] as const;

const SWARM_WRITE_GUARD_MESSAGES: WorkspaceWriteGuardMessages = {
  missingPath: "Swarm worker write requires an explicit path inside its workspace.",
  outside: (target, workspace) => `Swarm worker write outside workspace (${workspace}) blocked: ${target}`,
};

export function resolveSwarmWorkerAllowedTools(ctx: Context, role: SwarmMemberRole): string[] {
  if (role === "worker") {
    const base = resolveSubagentAllowedTools(ctx, "workspace-write", true);
    return [...new Set([...base, ...SWARM_TOOL_NAMES])];
  }
  if (role === "verifier") {
    const base = resolveSubagentAllowedTools(ctx, "read-only", false);
    return [...new Set([...base, ...SHELL_VERIFICATION_TOOLS, ...SWARM_TOOL_NAMES])];
  }
  const base = resolveSubagentAllowedTools(ctx, "read-only", false);
  return [...new Set([...base, ...SWARM_TOOL_NAMES])];
}

export interface BoundWorkerSession {
  session: Session;
  dispose: () => void;
}

export function bindSwarmWorkerSession(
  ctx: Context,
  session: Session,
  role: SwarmMemberRole,
  workspaceCwd: string,
): BoundWorkerSession {
  const holdRelease = ctx.sessions.hold(session.id);
  const allowedTools = resolveSwarmWorkerAllowedTools(ctx, role);
  const unrestrict = ctx.tools.restrict(session.id, allowedTools);
  ctx.tools.activate(session.id, [SWARM_TOOL_GROUP, ...SWARM_TOOL_NAMES]);

  const permissions = ctx.get("permissions") as {
    set?(target: Session, change: { permission: string; agentMode: string }): number;
  } | undefined;
  const ui = ctx.get("ui") as { markUnattended?(sessionId: string): () => void } | undefined;

  const needsShellOrWrite = role === "worker" || role === "verifier";
  if (needsShellOrWrite) {
    permissions?.set?.(session, { permission: "full-access", agentMode: "agent" });
  } else {
    permissions?.set?.(session, { permission: "read-only", agentMode: "agent" });
  }

  const disposeConfinement = role === "worker"
    ? confineSessionWritesToWorkspace(ctx, session.id, workspaceCwd, SWARM_WRITE_GUARD_MESSAGES)
    : undefined;
  const disposeUnattended = ui?.markUnattended?.(session.id);

  let disposed = false;
  return {
    session,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      unrestrict();
      disposeConfinement?.();
      disposeUnattended?.();
      holdRelease();
    },
  };
}

export function createSwarmWorkerSession(options: {
  ctx: Context;
  coordinatorSessionId: string;
  forkSource?: Session;
  sessionCwd: string;
  provider: string;
  model: string;
  effort?: string;
  memberName: string;
  role: SwarmMemberRole;
}): BoundWorkerSession {
  const seed = options.forkSource !== undefined
    ? buildForkedContextSeed(options.forkSource)
    : { events: [] };
  const effort = options.effort !== undefined && options.effort.trim() !== "" ? options.effort.trim() : undefined;
  const session = options.ctx.sessions.create({
    cwd: options.sessionCwd,
    ...(options.coordinatorSessionId !== ""
      ? { parent: { sessionId: options.coordinatorSessionId, callId: `swarm:${options.memberName}` } }
      : {}),
    ...(seed.forkedFrom === undefined ? {} : { forkedFrom: seed.forkedFrom, events: seed.events }),
    model: { provider: options.provider, model: options.model },
    ...(effort === undefined ? {} : { effort }),
  });
  session.append("label", { title: `@${options.memberName} (${options.role})` });
  return bindSwarmWorkerSession(options.ctx, session, options.role, options.sessionCwd);
}
