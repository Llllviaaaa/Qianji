/**
 * The permissions service contract (`ctx.permissions`, ADR 0009, ADR 0026):
 * each session's permission and agent modes, and the confirmation hook the
 * tool guard asks through. `@qianji/permissions` is the implementation;
 * features read and set modes through this interface without depending on it.
 */
import type { Context } from "@deepseek-ai/cordis";
import type { AgentModeName, PermissionModeName } from "@qianji/protocol";
import type { Session } from "@qianji/session";

declare module "@deepseek-ai/cordis" {
  interface Context {
    permissions: PermissionsService;
  }
}

export interface SessionModes {
  permission: PermissionModeName;
  agentMode: AgentModeName;
  /** What tool calls are judged by: read-only unless the agent mode is `agent`. */
  effective: PermissionModeName;
}

export interface SessionModesChange {
  permission?: PermissionModeName;
  agentMode?: AgentModeName;
}

export interface PermissionConfirmContext {
  sessionId: string;
  session?: Session;
  cwd: string;
  mode: PermissionModeName;
  toolName: string;
  args: Record<string, unknown>;
  title: string;
  message: string;
  signal: AbortSignal;
}

export type PermissionConfirmOutcome =
  | boolean
  | { allowed: true }
  | { allowed: false; reason?: string };

export type PermissionConfirmHandler = (
  request: PermissionConfirmContext,
) => Promise<PermissionConfirmOutcome | undefined> | PermissionConfirmOutcome | undefined;

export interface PermissionsService {
  /** Workspace-level guard switches from settings. */
  readonly rules: { readonly blockWriteOutsideWorkspace: boolean };
  /** The modes a session without its own choice gets. */
  defaultModes(): SessionModes;
  modes(session: Session): SessionModes;
  /** Record a mode change on the session's branch; returns the appended event's seq. */
  set(session: Session, change: SessionModesChange): number;
  /** Ask `handler` before the built-in confirmation prompt; returns its disposer. */
  registerConfirmHandler(handler: PermissionConfirmHandler): () => void;
}

/**
 * The effective permission mode of a tool call's session: `"ask"` when the
 * session or the permissions service is missing.
 */
export async function sessionEffectiveMode(ctx: Context, sessionId: string): Promise<PermissionModeName> {
  const permissions = ctx.get("permissions");
  const session = await ctx.sessions.get(sessionId);
  return session === undefined || permissions === undefined ? "ask" : permissions.modes(session).effective;
}
