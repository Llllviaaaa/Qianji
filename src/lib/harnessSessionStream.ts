/**
 * Per-session event/delta stream multiplexer, reconnect replay handler, and
 * Host state/stats/catalog projections for `HarnessRuntimes`
 * (`src/lib/harnessSessionStream.ts`).
 */
import type {
  ModelListResult,
  PersistedEvent,
  ProviderListResult,
  SessionDeltaNotification,
  SessionEventNotification,
  SessionGetResult,
  SessionResult,
  SessionSubscribeResult,
  UiRequestNotification,
} from "@qianji/protocol";
import type { ModelInfo, SessionStats } from "../types";
import { isRpcMethodNotFound, type HarnessConnection } from "./harnessClient";
import { effortForLevel } from "./hostSessions";
import { toModelInfo } from "./harnessModels";
import { uiRequestEvent } from "./harnessPayloads";
import { buildResumeEvents } from "./harnessReplay";
import { TranscriptTranslator, type TranscriptEvent } from "./transcript";

export interface HarnessRuntimeEntry {
  id: string;
  cwd: string;
  sessionId?: string;
  /** Model, effort and permission modes picked before the session exists, applied when it is created. */
  pendingModel?: { provider: string; model: string };
  pendingLevel?: string;
  pendingPermission?: string;
  pendingAgentMode?: string;
  lastSeq: number;
  lastLiveSeq: number;
  translator: TranscriptTranslator;
  model?: { provider: string; model: string };
  title?: string;
  streaming: boolean;
  /** A side chat's own fork, deleted when the runtime stops. */
  side?: boolean;
}

/** What `state` reports about a runtime. */
export interface RuntimeStateInfo {
  sessionFile?: string;
  sessionId?: string;
  sessionName?: string;
  isStreaming: boolean;
  isCompacting: boolean;
  thinkingLevel?: string;
  model?: ModelInfo;
}

export interface StreamDispatchContext {
  runtimes: ReadonlyMap<string, HarnessRuntimeEntry>;
  getLastActive: () => string | undefined;
  runtimesOf: (sessionId: string | undefined) => HarnessRuntimeEntry[];
  setRuntimeStreaming: (runtime: HarnessRuntimeEntry, streaming: boolean) => void;
  emit: (runtimeId: string, events: TranscriptEvent[]) => void;
}

/** A logged event of the runtime's session, unless it has seen it already. */
export function deliverPersistedEvent(
  runtime: HarnessRuntimeEntry,
  event: PersistedEvent,
  emit: (runtimeId: string, events: TranscriptEvent[]) => void,
): void {
  if (event.seq <= runtime.lastSeq) return;
  runtime.lastSeq = event.seq;
  if (event.type === "model") runtime.model = event.data as { provider: string; model: string };
  emit(runtime.id, runtime.translator.event(event));
}

export function dispatchSessionNotification(
  method: string,
  params: unknown,
  ctx: StreamDispatchContext,
): void {
  if (method === "session/event") {
    const { sessionId, event } = params as SessionEventNotification;
    for (const runtime of ctx.runtimesOf(sessionId)) {
      deliverPersistedEvent(runtime, event as PersistedEvent, ctx.emit);
    }
  } else if (method === "session/delta") {
    const { sessionId, liveSeq, delta } = params as SessionDeltaNotification;
    for (const runtime of ctx.runtimesOf(sessionId)) {
      if (typeof liveSeq === "number") {
        if (liveSeq <= runtime.lastLiveSeq) continue;
        runtime.lastLiveSeq = liveSeq;
      }
      if (delta.type === "agent-start") ctx.setRuntimeStreaming(runtime, true);
      if (delta.type === "agent-end") ctx.setRuntimeStreaming(runtime, false);
      ctx.emit(runtime.id, runtime.translator.delta(delta));
    }
  } else if (method === "ui/request") {
    const request = params as UiRequestNotification;
    const event = uiRequestEvent(request);
    if (event === undefined) return;
    // A subagent's session has no runtime here: its question goes to the task in front.
    const targets = ctx.runtimesOf(request.sessionId);
    const lastActive = ctx.getLastActive();
    const fallback = lastActive !== undefined && ctx.runtimes.has(lastActive) ? [lastActive] : [];
    for (const runtimeId of targets.length > 0 ? targets.map((runtime) => runtime.id) : fallback) {
      ctx.emit(runtimeId, [{ type: "ui-request", request: event }]);
    }
  } else if (method === "ui/cancel") {
    const requestId = typeof (params as { requestId?: unknown } | undefined)?.requestId === "string"
      ? (params as { requestId: string }).requestId
      : "";
    if (requestId) {
      for (const runtime of ctx.runtimes.values()) {
        ctx.emit(runtime.id, [{ type: "ui-cancel", requestId }]);
      }
    }
  }
}

/**
 * Subscribe each runtime again from its last event, replaying what its
 * session logged while disconnected. A turn the Host no longer runs ended
 * unseen: it ends here, and a reply still streaming is marked interrupted.
 */
export async function resumeSessionRuntimes(
  connection: HarnessConnection,
  ctx: Pick<StreamDispatchContext, "runtimes" | "setRuntimeStreaming" | "emit">,
): Promise<void> {
  for (const runtime of ctx.runtimes.values()) {
    if (runtime.sessionId === undefined) continue;
    try {
      const replay = await connection.call<SessionSubscribeResult>("session.subscribe", {
        sessionId: runtime.sessionId,
        afterSeq: runtime.lastSeq,
      });
      runtime.lastLiveSeq = replay.liveSeq ?? 0;
      for (const event of replay.events) {
        deliverPersistedEvent(runtime, event, ctx.emit);
      }
      const wasStreaming = runtime.streaming;
      ctx.setRuntimeStreaming(runtime, replay.status.running);
      if (replay.status.running) {
        runtime.translator = new TranscriptTranslator();
        const events = buildResumeEvents(replay.status, runtime.translator);
        if (!wasStreaming) events.unshift({ type: "turn-start" });
        if (events.length > 0) ctx.emit(runtime.id, events);
      } else if (wasStreaming) {
        runtime.translator = new TranscriptTranslator();
        ctx.emit(runtime.id, [{ type: "turn-interrupted" }, { type: "turn-end" }]);
      }
    } catch {
      // A session deleted meanwhile: its runtime reports that on its next call.
    }
  }
}

export function filterVisibleTreeEvents(events: readonly PersistedEvent[]): PersistedEvent[] {
  return events.flatMap((ev) => {
    if (ev.type !== "user" || !Array.isArray((ev.data as { content?: unknown }).content)) return [ev];
    const filtered = ((ev.data as { content: Array<{ meta?: boolean }> }).content).filter((b) => b?.meta !== true);
    return filtered.length > 0 ? [{ ...ev, data: { ...(ev.data as object), content: filtered } }] : [];
  });
}

export function projectSessionStats(got: SessionGetResult, sessionPrefix: string): SessionStats {
  const usage = got.session.usage;
  return {
    sessionFile: `${sessionPrefix}${got.session.id}`,
    sessionId: got.session.id,
    userMessages: 0,
    assistantMessages: 0,
    toolCalls: 0,
    toolResults: 0,
    totalMessages: got.session.messageCount,
    tokens: {
      input: usage.inputTokens,
      output: usage.outputTokens,
      ...(usage.reasoningTokens === undefined ? {} : { reasoning: usage.reasoningTokens }),
      cacheRead: usage.cacheReadTokens,
      cacheWrite: usage.cacheWriteTokens,
      total: usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
    },
    cost: got.session.estimatedCostUsd ?? 0,
  };
}

/** Query every model the Host's providers offer; an unreachable provider is skipped. */
export async function fetchProviderModelCatalog(rpc: HarnessConnection): Promise<ModelInfo[]> {
  const { providers } = await rpc.call<ProviderListResult>("provider.list");
  const lists = await Promise.all(providers.map(async (provider) => {
    try {
      const { models: found } = await rpc.call<ModelListResult>("model.list", { provider: provider.id });
      return found.map((model) => toModelInfo(provider, model));
    } catch {
      return [];
    }
  }));
  return lists.flat();
}

export async function createRuntimeSession(
  rpc: HarnessConnection,
  runtime: HarnessRuntimeEntry,
  attach: (runtime: HarnessRuntimeEntry) => Promise<void>,
): Promise<void> {
  if (runtime.sessionId !== undefined) return;
  const model = runtime.pendingModel ?? runtime.model;
  const created = await rpc.call<SessionResult>("session.create", {
    cwd: runtime.cwd,
    ...(model === undefined ? {} : { model }),
    ...(runtime.pendingLevel === undefined ? {} : { effort: effortForLevel(runtime.pendingLevel) }),
  });
  runtime.sessionId = created.session.id;
  const { pendingPermission, pendingAgentMode } = runtime;
  runtime.pendingModel = undefined;
  runtime.pendingLevel = undefined;
  runtime.pendingPermission = undefined;
  runtime.pendingAgentMode = undefined;
  await attach(runtime);
  if (pendingPermission !== undefined || pendingAgentMode !== undefined) {
    try {
      await rpc.call("permission.set", {
        sessionId: runtime.sessionId,
        ...(pendingPermission === undefined ? {} : { permission: pendingPermission }),
        ...(pendingAgentMode === undefined ? {} : { agentMode: pendingAgentMode }),
      });
    } catch (error) {
      if (!isRpcMethodNotFound(error)) throw error;
    }
  }
}

export async function projectRuntimeState(
  got: SessionGetResult,
  sessionPrefix: string,
  resolveModel: (model: { provider: string; model: string }) => Promise<ModelInfo>,
): Promise<RuntimeStateInfo> {
  return {
    sessionFile: `${sessionPrefix}${got.session.id}`,
    sessionId: got.session.id,
    ...(got.session.title === undefined ? {} : { sessionName: got.session.title }),
    isStreaming: got.status.running,
    isCompacting: false,
    ...(got.effort === undefined ? {} : { thinkingLevel: got.effort }),
    ...(got.model === undefined ? {} : { model: await resolveModel(got.model) }),
  };
}
