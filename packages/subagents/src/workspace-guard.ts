/**
 * Write confinement for delegated child sessions (subagents and swarm
 * workers): one `tools/pre-execute` hook per Host root denies `write`, `edit`,
 * and `apply_patch` calls whose target paths leave the session's workspace.
 *
 * It holds even when the child runs with `full-access` permissions, unless the
 * user turned off Settings → "block writes outside workspace". Each confined
 * session keeps the deny wording of the feature that confined it.
 */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";

/** Deny reasons a confining feature shows to the model. */
export interface WorkspaceWriteGuardMessages {
  /** The write call named no target path. */
  missingPath: string;
  /** A target resolved outside `workspace`. */
  outside(target: string, workspace: string): string;
}

export const SUBAGENT_WRITE_GUARD_MESSAGES: WorkspaceWriteGuardMessages = {
  missingPath: "Subagent write requires an explicit path inside the workspace",
  outside: (target) => `Write outside workspace blocked by rule: ${target}`,
};

const CONFINED_WRITE_TOOLS = new Set(["write", "edit", "apply_patch"]);
const SINGLE_TARGET_KEYS = ["path", "file", "filePath", "target"] as const;
const MULTI_TARGET_KEYS = ["paths", "files", "targets"] as const;

interface ConfinedSession {
  readonly workspace: string;
  readonly messages: WorkspaceWriteGuardMessages;
}

const confinedSessionsByRoot = new WeakMap<object, Map<string, ConfinedSession>>();

/** Resolve symlinks of the deepest existing ancestor, keeping any missing tail segments. */
function realOrResolved(targetPath: string): string {
  const abs = resolve(targetPath);
  let cur = abs;
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const parentDir = dirname(cur);
    if (parentDir === cur) break;
    tail.unshift(basename(cur));
    cur = parentDir;
  }
  try {
    const realBase = realpathSync(cur);
    return tail.length > 0 ? join(realBase, ...tail) : realBase;
  } catch {
    return abs;
  }
}

function normalizeSlash(pathValue: string): string {
  return pathValue.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Whether `candidatePath` (absolute, or relative to `workspaceRoot`) stays inside `workspaceRoot`. */
export function isInsideWorkspace(candidatePath: string, workspaceRoot: string): boolean {
  const realRoot = normalizeSlash(realOrResolved(workspaceRoot));
  if (realRoot === "") return false;
  const resolvedCandidate = normalizeSlash(realOrResolved(resolve(workspaceRoot, candidatePath)));
  return resolvedCandidate === realRoot || resolvedCandidate.startsWith(`${realRoot}/`);
}

/** Every non-blank path a write-like tool call names (`path`, `files[]`, ...). */
export function extractWriteTargets(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const key of SINGLE_TARGET_KEYS) {
    const val = args[key];
    if (typeof val === "string" && val.trim() !== "") out.push(val.trim());
  }
  for (const key of MULTI_TARGET_KEYS) {
    const arr = args[key];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (typeof item === "string" && item.trim() !== "") out.push(item.trim());
    }
  }
  return out;
}

/**
 * Confine `sessionId`'s writes to `workspaceCwd` until the returned disposer
 * runs. The first call per Host root installs the shared pre-execute hook.
 */
export function confineSessionWritesToWorkspace(
  ctx: Context,
  sessionId: string,
  workspaceCwd: string,
  messages: WorkspaceWriteGuardMessages = SUBAGENT_WRITE_GUARD_MESSAGES,
): () => void {
  const root = ctx.root ?? ctx;
  const rootKey = root as object;
  let sessions = confinedSessionsByRoot.get(rootKey);
  if (sessions === undefined) {
    const created = new Map<string, ConfinedSession>();
    confinedSessionsByRoot.set(rootKey, created);
    sessions = created;
    root.on("tools/pre-execute", (call, env) => {
      const confined = created.get(env.sessionId);
      if (confined === undefined) return undefined;
      if (!CONFINED_WRITE_TOOLS.has(call.name.toLowerCase())) return undefined;
      const permissions = ctx.get("permissions") as { rules?: { blockWriteOutsideWorkspace?: boolean } } | undefined;
      if (permissions?.rules?.blockWriteOutsideWorkspace === false) return undefined;
      const targets = extractWriteTargets(call.args);
      if (targets.length === 0) return { deny: true, reason: confined.messages.missingPath };
      const outside = targets.find((candidate) => !isInsideWorkspace(candidate, confined.workspace));
      return outside === undefined
        ? undefined
        : { deny: true, reason: confined.messages.outside(outside, confined.workspace) };
    }, true);
  }
  sessions.set(sessionId, { workspace: workspaceCwd, messages });
  const owned = sessions;
  return () => {
    owned.delete(sessionId);
  };
}
