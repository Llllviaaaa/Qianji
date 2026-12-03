import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { currentBranch, latestCustom, type Session } from "@qianji/session";
import {
  CORE_PERMISSIONS_NAMESPACE,
  LEGACY_PERMISSIONS_NAMESPACE,
  PERMISSION_GRANTS_NAMESPACE,
  isRecord,
  type AgentModeValue,
  type PermissionGrantRule,
  type PermissionGrantSpec,
  type PermissionModeValue,
} from "./shared.ts";

export const VALID_PERMISSIONS: readonly PermissionModeValue[] = [
  "read-only",
  "ask",
  "workspace-write",
  "full-access",
];

export const VALID_AGENT_MODES: readonly AgentModeValue[] = ["agent", "plan", "ask"];

function alwaysRulesFilePath(dataDir: string): string {
  return join(dataDir, "permission-plugin-rules.json");
}

function readAlwaysRules(dataDir: string): PermissionGrantRule[] {
  const file = alwaysRulesFilePath(dataDir);
  if (!existsSync(file)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(parsed) || !Array.isArray(parsed.rules)) return [];
    return parsed.rules.filter(
      (item): item is PermissionGrantRule =>
        isRecord(item) &&
        typeof item.id === "string" &&
        typeof item.toolPattern === "string" &&
        typeof item.label === "string",
    );
  } catch {
    return [];
  }
}

function writeAlwaysRules(dataDir: string, rules: readonly PermissionGrantRule[]): void {
  const file = alwaysRulesFilePath(dataDir);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ version: 1, rules }, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
}

export function deduplicateRuleList(rules: readonly PermissionGrantRule[]): PermissionGrantRule[] {
  const seen = new Set<string>();
  const out: PermissionGrantRule[] = [];
  for (const rule of rules) {
    const sig = `${rule.toolPattern}::${rule.commandPrefix ?? ""}::${rule.exactCommand ?? ""}::${rule.pathPrefix ?? ""}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(rule);
  }
  return out;
}

export function reconstructSessionGrants(session: Session): PermissionGrantRule[] {
  const list: PermissionGrantRule[] = [];
  for (const event of currentBranch(session.events)) {
    if (event.type !== "custom" || event.data.ns !== PERMISSION_GRANTS_NAMESPACE) continue;
    const payload = event.data.data;
    if (!isRecord(payload)) continue;
    if (payload.action === "clear") {
      list.length = 0;
      continue;
    }
    if (payload.action === "revoke" && typeof payload.grantId === "string") {
      const idx = list.findIndex((item) => item.id === payload.grantId);
      if (idx >= 0) list.splice(idx, 1);
      continue;
    }
    if (payload.action === "grant" && isRecord(payload.rule)) {
      const rule = payload.rule as unknown as PermissionGrantRule;
      if (typeof rule.id === "string" && typeof rule.toolPattern === "string") {
        list.push(rule);
      }
    }
  }
  return deduplicateRuleList(list);
}

export function resolveSessionModes(
  ctx: Context,
  session: Session | undefined,
): { permission: PermissionModeValue; agentMode: AgentModeValue; effective: PermissionModeValue } {
  const perms = ctx.get("permissions");
  if (perms !== undefined) {
    return session !== undefined ? perms.modes(session) : perms.defaultModes();
  }
  if (session === undefined) {
    return { permission: "ask", agentMode: "agent", effective: "ask" };
  }
  const stored = latestCustom<{ permission?: string; agentMode?: string }>(session.events, [
    CORE_PERMISSIONS_NAMESPACE,
    LEGACY_PERMISSIONS_NAMESPACE,
  ]);
  const permission: PermissionModeValue = VALID_PERMISSIONS.includes(stored?.permission as PermissionModeValue)
    ? (stored?.permission as PermissionModeValue)
    : "ask";
  const agentMode: AgentModeValue = VALID_AGENT_MODES.includes(stored?.agentMode as AgentModeValue)
    ? (stored?.agentMode as AgentModeValue)
    : "agent";
  const effective: PermissionModeValue = agentMode === "agent" ? permission : "read-only";
  return { permission, agentMode, effective };
}

export function updateSessionModes(
  ctx: Context,
  session: Session,
  change: { permission?: PermissionModeValue; agentMode?: AgentModeValue },
): void {
  const perms = ctx.get("permissions");
  if (perms !== undefined) {
    perms.set(session, change);
    return;
  }
  const current = resolveSessionModes(ctx, session);
  session.append("custom", {
    ns: CORE_PERMISSIONS_NAMESPACE,
    data: {
      permission: change.permission ?? current.permission,
      agentMode: change.agentMode ?? current.agentMode,
    },
  });
}

function makeGrantRule(spec: PermissionGrantSpec): PermissionGrantRule {
  return {
    ...spec,
    id: `pgrant_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
  };
}

export interface PermissionGrantStore {
  getAlwaysRules(): PermissionGrantRule[];
  getSessionGrants(sessionId: string, session?: Session): PermissionGrantRule[];
  recordSessionGrant(sessionId: string, session: Session | undefined, spec: PermissionGrantSpec): PermissionGrantRule;
  recordAlwaysRule(spec: PermissionGrantSpec): PermissionGrantRule;
  clearSessionGrants(sessionId: string, session?: Session): void;
  revokeSessionGrant(sessionId: string, session: Session | undefined, grantId: string): void;
  removeAlwaysRule(ruleId?: string): PermissionGrantRule[];
}

export function createPermissionGrantStore(ctx: Context, pluginName: string): PermissionGrantStore {
  const dataDir = ctx.hostInfo.dataDir;
  let alwaysRules: PermissionGrantRule[] = readAlwaysRules(dataDir);
  const ephemeralGrants = new Map<string, PermissionGrantRule[]>();

  ctx.effect(() => ctx.on("session/deleted", (id) => void ephemeralGrants.delete(id)), `${pluginName}: cleanup deleted`);
  ctx.effect(() => ctx.on("session/unloaded", (id) => void ephemeralGrants.delete(id)), `${pluginName}: cleanup unloaded`);

  const getSessionGrants = (sessionId: string, session?: Session): PermissionGrantRule[] => {
    const persisted = session !== undefined ? reconstructSessionGrants(session) : [];
    const transient = ephemeralGrants.get(sessionId) ?? [];
    return deduplicateRuleList([...persisted, ...transient]);
  };

  return {
    getAlwaysRules: () => [...alwaysRules],
    getSessionGrants,
    recordSessionGrant(sessionId, session, spec) {
      const rule = makeGrantRule(spec);
      if (session !== undefined) {
        session.append("custom", {
          ns: PERMISSION_GRANTS_NAMESPACE,
          data: { action: "grant", rule },
        });
      } else {
        const existing = ephemeralGrants.get(sessionId) ?? [];
        ephemeralGrants.set(sessionId, deduplicateRuleList([...existing, rule]));
      }
      return rule;
    },
    recordAlwaysRule(spec) {
      const rule = makeGrantRule(spec);
      alwaysRules = deduplicateRuleList([...alwaysRules, rule]);
      writeAlwaysRules(dataDir, alwaysRules);
      return rule;
    },
    clearSessionGrants(sessionId, session) {
      ephemeralGrants.delete(sessionId);
      session?.append("custom", { ns: PERMISSION_GRANTS_NAMESPACE, data: { action: "clear" } });
    },
    revokeSessionGrant(sessionId, session, grantId) {
      const prev = ephemeralGrants.get(sessionId);
      if (prev !== undefined) {
        ephemeralGrants.set(
          sessionId,
          prev.filter((item) => item.id !== grantId),
        );
      }
      session?.append("custom", {
        ns: PERMISSION_GRANTS_NAMESPACE,
        data: { action: "revoke", grantId },
      });
    },
    removeAlwaysRule(ruleId) {
      alwaysRules = ruleId === undefined ? [] : alwaysRules.filter((item) => item.id !== ruleId);
      writeAlwaysRules(dataDir, alwaysRules);
      return [...alwaysRules];
    },
  };
}
