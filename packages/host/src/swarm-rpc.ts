/**
 * JSON-RPC 2.0 gateway bindings for `@qianji/swarm` (`swarm.*` methods and
 * `swarm/*` push notifications, with 150ms per-member `swarm/memberDelta`
 * coalescing so streaming tool/token updates never flood WebSocket clients).
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  ErrorCode,
  SWARM_RPC_METHODS,
  SWARM_RPC_NOTIFICATIONS,
  type SwarmBoardPostResult,
  type SwarmBoardReadResult,
  type SwarmConfigGetResult,
  type SwarmConfigUpdateResult,
  type SwarmCreateResult,
  type SwarmGetResult,
  type SwarmListResult,
  type SwarmMemberControlAction,
  type SwarmMemberControlResult,
  type SwarmMemberDeltaNotification,
  type SwarmMemberRole,
  type SwarmModelSettings,
  type SwarmRoleModelConfig,
  type SwarmRunControlAction,
  type SwarmRunControlResult,
  type SwarmTaskMutateAction,
  type SwarmTaskStatus,
  type SwarmTasksMutateResult,
  type SwarmWorktreeDiffResult,
} from "@qianji/protocol";
import "@qianji/swarm";
import { asObject, optBool, optNumber, optString, reqString, type RpcParams } from "./rpc-params.ts";
import { RpcError } from "./rpc.ts";

export const name = "qianji-swarm-rpc";
export const inject = ["rpc", "swarm"];
export const MEMBER_DELTA_THROTTLE_MS = 150;

const VALID_TASK_ACTIONS = new Set<SwarmTaskMutateAction>(["create", "claim", "start", "verify", "complete", "block", "fail", "update", "delete"]);
const VALID_TASK_STATUSES = new Set<SwarmTaskStatus>(["pending", "claimed", "in_progress", "verifying", "completed", "blocked", "failed"]);
const VALID_MEMBER_ACTIONS = new Set<SwarmMemberControlAction>(["nudge", "switchModel", "abort", "kill", "mergeWorktree", "revive"]);
const VALID_RUN_ACTIONS = new Set<SwarmRunControlAction>(["pause", "resume", "stop", "complete", "setTitle", "dismissAlert"]);
const VALID_ROLES = new Set<SwarmMemberRole>(["coordinator", "planner", "explorer", "worker", "verifier", "monitor"]);

function optionalStringArray(p: RpcParams, key: string): string[] | undefined {
  const raw = p[key];
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string")) throw new RpcError(ErrorCode.InvalidParams, `${key} must be an array of strings`);
  return raw.map((item) => item.trim()).filter((item) => item !== "");
}

function optionalSeqArray(p: RpcParams, key: string): number[] | undefined {
  const raw = p[key];
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "number" && Number.isInteger(item) && item >= 0)) {
    throw new RpcError(ErrorCode.InvalidParams, `${key} must be an array of non-negative integers`);
  }
  return raw as number[];
}

function optionalRoleModelEntry(raw: unknown, label: string): SwarmRoleModelConfig | null | undefined {
  if (raw === undefined || raw === null) return raw;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new RpcError(ErrorCode.InvalidParams, `${label} must be an object`);
  const rec = raw as RpcParams;
  if (rec.provider !== undefined && typeof rec.provider !== "string") throw new RpcError(ErrorCode.InvalidParams, `${label}.provider must be a string`);
  if (rec.model !== undefined && typeof rec.model !== "string") throw new RpcError(ErrorCode.InvalidParams, `${label}.model must be a string`);
  if (rec.effort !== undefined && rec.effort !== null && typeof rec.effort !== "string") {
    throw new RpcError(ErrorCode.InvalidParams, `${label}.effort must be a string`);
  }
  const model = typeof rec.model === "string" ? rec.model.trim() : "";
  if (model === "") return undefined;
  const provider = typeof rec.provider === "string" ? rec.provider.trim() : "";
  const effort = typeof rec.effort === "string" && rec.effort.trim() !== "" ? rec.effort.trim() : undefined;
  return { provider, model, ...(effort === undefined ? {} : { effort }) };
}

function optionalRoleModels(p: RpcParams, key: string): Partial<Record<SwarmMemberRole, SwarmRoleModelConfig>> | undefined {
  const raw = p[key];
  if (raw === undefined) return undefined;
  if (raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new RpcError(ErrorCode.InvalidParams, `${key} must be an object`);
  const out: Partial<Record<SwarmMemberRole, SwarmRoleModelConfig>> = {};
  for (const [role, val] of Object.entries(raw as RpcParams)) {
    if (!VALID_ROLES.has(role as SwarmMemberRole)) throw new RpcError(ErrorCode.InvalidParams, `Invalid swarm role: ${role}`);
    const parsed = optionalRoleModelEntry(val, `${key}.${role}`);
    if (parsed !== undefined && parsed !== null) out[role as SwarmMemberRole] = parsed;
  }
  return out;
}

function optionalGlobalConfig(p: RpcParams, key: string): SwarmModelSettings | undefined {
  const raw = p[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new RpcError(ErrorCode.InvalidParams, `${key} must be an object`);
  const rec = raw as RpcParams;
  const defaultWorkerModel = optionalRoleModelEntry(rec.defaultWorkerModel, `${key}.defaultWorkerModel`);
  const roleModels = optionalRoleModels(rec, "roleModels") ?? {};
  return {
    ...(defaultWorkerModel === undefined ? {} : { defaultWorkerModel }),
    roleModels,
  };
}

async function withSwarmErrors<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof RpcError) throw error;
    if (error instanceof Error) {
      const code = /\b(?:no session|session\b.*not found)\b/i.test(error.message) ? ErrorCode.SessionNotFound : ErrorCode.InvalidParams;
      throw new RpcError(code, error.message);
    }
    throw error;
  }
}

export function apply(ctx: Context): void {
  const lastMemberDeltaAt = new Map<string, number>();
  const pendingMemberDeltas = new Map<string, { payload: SwarmMemberDeltaNotification; timer: ReturnType<typeof setTimeout> }>();

  const flushMemberDelta = (key: string, payload: SwarmMemberDeltaNotification): void => {
    const existing = pendingMemberDeltas.get(key);
    if (existing !== undefined) {
      clearTimeout(existing.timer);
      pendingMemberDeltas.delete(key);
    }
    lastMemberDeltaAt.set(key, Date.now());
    ctx.rpc.broadcast(SWARM_RPC_NOTIFICATIONS.memberDelta, payload);
  };

  ctx.on("swarm/updated", (payload) => ctx.rpc.broadcast(SWARM_RPC_NOTIFICATIONS.updated, payload));
  ctx.on("swarm/board", (payload) => ctx.rpc.broadcast(SWARM_RPC_NOTIFICATIONS.board, payload));
  ctx.on("swarm/alert", (payload) => ctx.rpc.broadcast(SWARM_RPC_NOTIFICATIONS.alert, payload));
  ctx.on("swarm/open", (payload) => ctx.rpc.broadcast(SWARM_RPC_NOTIFICATIONS.open, payload));
  ctx.on("swarm/configUpdated", (payload) => ctx.rpc.broadcast(SWARM_RPC_NOTIFICATIONS.configUpdated, payload));
  ctx.on("swarm/memberDelta", (payload) => {
    const key = `${payload.swarmId}\0${payload.member.name}`;
    if (payload.member.state !== "working") {
      flushMemberDelta(key, payload);
      return;
    }
    const elapsed = Date.now() - (lastMemberDeltaAt.get(key) ?? 0);
    const existing = pendingMemberDeltas.get(key);
    if (elapsed >= MEMBER_DELTA_THROTTLE_MS && existing === undefined) {
      flushMemberDelta(key, payload);
      return;
    }
    if (existing !== undefined) {
      existing.payload = payload;
      return;
    }
    const timer = setTimeout(() => {
      const queued = pendingMemberDeltas.get(key);
      pendingMemberDeltas.delete(key);
      if (queued !== undefined) {
        lastMemberDeltaAt.set(key, Date.now());
        ctx.rpc.broadcast(SWARM_RPC_NOTIFICATIONS.memberDelta, queued.payload);
      }
    }, Math.max(1, MEMBER_DELTA_THROTTLE_MS - elapsed));
    pendingMemberDeltas.set(key, { payload, timer });
  });

  ctx.effect(() => () => {
    for (const entry of pendingMemberDeltas.values()) clearTimeout(entry.timer);
    pendingMemberDeltas.clear();
    lastMemberDeltaAt.clear();
  }, `${name}: memberDelta throttle cleanup`);

  const methods: Record<string, (p: RpcParams) => unknown> = {
    [SWARM_RPC_METHODS.list]: (p): Promise<SwarmListResult> =>
      withSwarmErrors(() => {
        const cwd = optString(p, "cwd");
        const sessionId = optString(p, "sessionId");
        const includeStopped = optBool(p, "includeStopped") ?? optBool(p, "includeCompleted");
        return ctx.swarm.listSwarms({
          ...(cwd === undefined ? {} : { cwd }),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(includeStopped === undefined ? {} : { includeStopped }),
        });
      }),

    [SWARM_RPC_METHODS.get]: (p): Promise<SwarmGetResult> =>
      withSwarmErrors(() => ctx.swarm.getSnapshot(reqString(p, "swarmId"))),

    [SWARM_RPC_METHODS.create]: (p): Promise<SwarmCreateResult> =>
      withSwarmErrors(() => {
        const goal = reqString(p, "goal", { trim: false });
        const title = optString(p, "title");
        const cwd = optString(p, "cwd");
        const coordinatorSessionId = optString(p, "coordinatorSessionId");
        const stallTimeoutMs = optNumber(p, "stallTimeoutMs", { integer: true, min: 1 });
        const roleModels = optionalRoleModels(p, "roleModels");
        return ctx.swarm.createSwarm({
          goal,
          ...(title === undefined ? {} : { title }),
          ...(cwd === undefined ? {} : { cwd }),
          ...(coordinatorSessionId === undefined ? {} : { coordinatorSessionId }),
          ...(stallTimeoutMs === undefined ? {} : { stallTimeoutMs }),
          ...(roleModels === undefined ? {} : { roleModels }),
        });
      }),

    [SWARM_RPC_METHODS.boardRead]: (p): Promise<SwarmBoardReadResult> =>
      withSwarmErrors(() => {
        const swarmId = reqString(p, "swarmId");
        const channel = optString(p, "channel");
        const since = optNumber(p, "since", { integer: true, min: 0 });
        const seqs = optionalSeqArray(p, "seqs");
        const limit = optNumber(p, "limit", { integer: true, min: 1 });
        const readerName = optString(p, "readerName");
        return ctx.swarm.readBoard({
          swarmId,
          ...(channel === undefined ? {} : { channel }),
          ...(since === undefined ? {} : { since }),
          ...(seqs === undefined ? {} : { seqs }),
          ...(limit === undefined ? {} : { limit }),
          ...(readerName === undefined ? {} : { readerName }),
        });
      }),

    [SWARM_RPC_METHODS.boardPost]: (p): Promise<SwarmBoardPostResult> =>
      withSwarmErrors(() => {
        const swarmId = reqString(p, "swarmId");
        const text = reqString(p, "text", { trim: false });
        const channel = optString(p, "channel");
        const sender = optString(p, "sender");
        const replyToSeq = optNumber(p, "replyToSeq", { integer: true, min: 0 });
        return ctx.swarm.postBoardMessage({
          swarmId,
          text,
          ...(channel === undefined ? {} : { channel }),
          ...(sender === undefined ? {} : { sender }),
          ...(replyToSeq === undefined ? {} : { replyToSeq }),
        });
      }),

    [SWARM_RPC_METHODS.tasksMutate]: (p): Promise<SwarmTasksMutateResult> =>
      withSwarmErrors(() => {
        const swarmId = reqString(p, "swarmId");
        const actionRaw = reqString(p, "action") as SwarmTaskMutateAction;
        if (!VALID_TASK_ACTIONS.has(actionRaw)) throw new RpcError(ErrorCode.InvalidParams, `Invalid task action: ${actionRaw}`);
        const statusRaw = optString(p, "status") as SwarmTaskStatus | undefined;
        if (statusRaw !== undefined && !VALID_TASK_STATUSES.has(statusRaw)) throw new RpcError(ErrorCode.InvalidParams, `Invalid task status: ${statusRaw}`);
        const taskId = optString(p, "taskId");
        const title = optString(p, "title");
        const description = optString(p, "description", { trim: false });
        const assignee = optString(p, "assignee");
        const dependsOn = optionalStringArray(p, "dependsOn");
        const ownedFiles = optionalStringArray(p, "ownedFiles");
        const verificationNotes = optString(p, "verificationNotes", { trim: false });
        const expectedRevision = optNumber(p, "expectedRevision", { integer: true, min: 0 });
        const actor = optString(p, "actor");
        return ctx.swarm.mutateTask({
          swarmId,
          action: actionRaw,
          ...(taskId === undefined ? {} : { taskId }),
          ...(title === undefined ? {} : { title }),
          ...(description === undefined ? {} : { description }),
          ...(statusRaw === undefined ? {} : { status: statusRaw }),
          ...(assignee === undefined ? {} : { assignee }),
          ...(dependsOn === undefined ? {} : { dependsOn }),
          ...(ownedFiles === undefined ? {} : { ownedFiles }),
          ...(verificationNotes === undefined ? {} : { verificationNotes }),
          ...(expectedRevision === undefined ? {} : { expectedRevision }),
          ...(actor === undefined ? {} : { actor }),
        });
      }),

    [SWARM_RPC_METHODS.memberControl]: (p): Promise<SwarmMemberControlResult> =>
      withSwarmErrors(() => {
        const swarmId = reqString(p, "swarmId");
        const memberName = reqString(p, "name");
        const actionRaw = reqString(p, "action") as SwarmMemberControlAction;
        if (!VALID_MEMBER_ACTIONS.has(actionRaw)) throw new RpcError(ErrorCode.InvalidParams, `Invalid member action: ${actionRaw}`);
        const message = optString(p, "message", { trim: false });
        const interrupt = optBool(p, "interrupt");
        const provider = optString(p, "provider");
        const model = optString(p, "model");
        const reason = optString(p, "reason", { trim: false });
        const applyChanges = optBool(p, "applyChanges");
        const forceKillUnmerged = optBool(p, "forceKillUnmerged");
        return ctx.swarm.controlMember({
          swarmId,
          name: memberName,
          action: actionRaw,
          ...(message === undefined ? {} : { message }),
          ...(interrupt === undefined ? {} : { interrupt }),
          ...(provider === undefined ? {} : { provider }),
          ...(model === undefined ? {} : { model }),
          ...(reason === undefined ? {} : { reason }),
          ...(applyChanges === undefined ? {} : { applyChanges }),
          ...(forceKillUnmerged === undefined ? {} : { forceKillUnmerged }),
        });
      }),

    [SWARM_RPC_METHODS.runControl]: (p): Promise<SwarmRunControlResult> =>
      withSwarmErrors(() => {
        const swarmId = reqString(p, "swarmId");
        const actionRaw = reqString(p, "action") as SwarmRunControlAction;
        if (!VALID_RUN_ACTIONS.has(actionRaw)) throw new RpcError(ErrorCode.InvalidParams, `Invalid run action: ${actionRaw}`);
        const title = optString(p, "title");
        const alertId = optString(p, "alertId");
        const forceStopUnmerged = optBool(p, "forceStopUnmerged");
        return ctx.swarm.controlRun({
          swarmId,
          action: actionRaw,
          ...(title === undefined ? {} : { title }),
          ...(alertId === undefined ? {} : { alertId }),
          ...(forceStopUnmerged === undefined ? {} : { forceStopUnmerged }),
        });
      }),

    [SWARM_RPC_METHODS.worktreeDiff]: (p): Promise<SwarmWorktreeDiffResult> =>
      withSwarmErrors(() => {
        const swarmId = reqString(p, "swarmId");
        const memberName = optString(p, "name") ?? reqString(p, "memberName");
        return ctx.swarm.getWorktreeDiff(swarmId, memberName);
      }),

    [SWARM_RPC_METHODS.configGet]: (p): Promise<SwarmConfigGetResult> =>
      withSwarmErrors(() => {
        const swarmId = optString(p, "swarmId");
        return ctx.swarm.getConfig(swarmId === undefined ? {} : { swarmId });
      }),

    [SWARM_RPC_METHODS.configUpdate]: (p): Promise<SwarmConfigUpdateResult> =>
      withSwarmErrors(() => {
        const globalConfig = optionalGlobalConfig(p, "globalConfig");
        const swarmId = optString(p, "swarmId");
        const sessionOverrides = optionalRoleModels(p, "sessionOverrides");
        const applyToWaitingMembers = optBool(p, "applyToWaitingMembers");
        return ctx.swarm.updateConfig({
          ...(globalConfig === undefined ? {} : { globalConfig }),
          ...(swarmId === undefined ? {} : { swarmId }),
          ...(sessionOverrides === undefined ? {} : { sessionOverrides }),
          ...(applyToWaitingMembers === undefined ? {} : { applyToWaitingMembers }),
        });
      }),
  };

  for (const [method, handler] of Object.entries(methods)) {
    ctx.effect(() => ctx.rpc.method(method, (raw) => handler(asObject(raw))), `${name}: ${method}`);
  }
}
