/**
 * Frontend adapter for Harness Host JSON-RPC sessions (ADR 0014).
 * Manages the `HarnessRuntimes` session pool and delegates connection/backoff
 * transport (`harnessTransport.ts`), stream/replay dispatch
 * (`harnessSessionStream.ts`), and checkpoint rewinds (`harnessRewind.ts`).
 */
import type {
  CommandListResult,
  CommandRunResult,
  PersistedEvent,
  SessionGetResult,
  SessionInfo as HostSessionInfo,
  SessionListResult,
  SessionResult,
  SessionSubscribeResult,
} from "@qianji/protocol";
import type { ExtensionUIRequest, ForkPoint, ModelInfo, SessionStats, SlashCommand, UiMessage } from "../types";
import type { SessionTreeNode } from "./sessionTree";
import { connectHarness, harnessEndpoint, isRpcMethodNotFound, type HarnessConnection } from "./harnessClient";
import { fetchPendingUiEvents, routePendingUiEvents } from "./harnessPendingUi";
import { effortForLevel, forkPointsOf, sessionTreeOf } from "./hostSessions";
import { replaySessionToUi, seedTranslatorFromStatus } from "./harnessReplay";
import { TranscriptTranslator, type TranscriptEvent } from "./transcript";
import { thinkingLevelsFor } from "./harnessModels";
import { promptContent, type PromptInput } from "./harnessPayloads";
import {
  confirmAndRewindSession,
  executeSessionRewind,
  inspectSessionRewind,
  LocalQuestionRegistry,
  type RewindExecutionResult,
  type RewindInspection,
  type RewindMode,
} from "./harnessRewind";
import {
  createRuntimeSession,
  dispatchSessionNotification,
  fetchProviderModelCatalog,
  filterVisibleTreeEvents,
  projectRuntimeState,
  projectSessionStats,
  resumeSessionRuntimes,
  type HarnessRuntimeEntry,
  type RuntimeStateInfo,
} from "./harnessSessionStream";
import {
  HarnessRpcTransport,
  RECONNECT_DELAYS_MS,
  type HarnessConnectFn,
  type HostStatus,
} from "./harnessTransport";

export { isRpcMethodNotFound };
export { buildPromptPayload, parseLeadingSlashCommand, promptContent, uiRequestEvent, type PromptInput } from "./harnessPayloads";
export type { HostStatus, RewindExecutionResult, RewindInspection, RewindMode, RuntimeStateInfo };

export const HARNESS_RUNTIME_PREFIX = "harness:";
export const HARNESS_SESSION_PREFIX = "harness:";

export function isHarnessRuntime(runtimeId: string): boolean {
  return runtimeId.startsWith(HARNESS_RUNTIME_PREFIX);
}

export function isHarnessSessionFile(sessionFile: string | null | undefined): boolean {
  return typeof sessionFile === "string" && sessionFile.startsWith(HARNESS_SESSION_PREFIX);
}

type Listener = (runtimeId: string, event: TranscriptEvent) => void;

const MODEL_CATALOG_TTL_MS = 60_000;

export class HarnessRuntimes {
  private readonly transport: HarnessRpcTransport;
  private readonly runtimes = new Map<string, HarnessRuntimeEntry>();
  private readonly listeners = new Set<Listener>();
  private readonly localQuestions = new LocalQuestionRegistry();
  private readonly streamingListeners = new Set<() => void>();
  private streamingSnapshot: readonly string[] = [];
  private catalog: { at: number; models: Promise<ModelInfo[]> } | undefined;
  private nextRuntime = 0;
  private lastActive: string | undefined;

  constructor(
    connect: HarnessConnectFn = async () => connectHarness(await harnessEndpoint(), { name: "pi-desktop", version: "1" }),
    reconnectDelaysMs: readonly number[] = RECONNECT_DELAYS_MS,
    private readonly sessionPrefix: string = HARNESS_SESSION_PREFIX,
  ) {
    this.transport = new HarnessRpcTransport(connect, reconnectDelaysMs, {
      onNotify: (method, params) =>
        dispatchSessionNotification(method, params, {
          runtimes: this.runtimes,
          getLastActive: () => this.lastActive,
          runtimesOf: (sessionId) => this.runtimesOf(sessionId),
          setRuntimeStreaming: (runtime, streaming) => this.setRuntimeStreaming(runtime, streaming),
          emit: (runtimeId, events) => this.emit(runtimeId, events),
        }),
      onResume: (connection) =>
        resumeSessionRuntimes(connection, {
          runtimes: this.runtimes,
          setRuntimeStreaming: (runtime, streaming) => this.setRuntimeStreaming(runtime, streaming),
          emit: (runtimeId, events) => this.emit(runtimeId, events),
        }),
      onReconnected: (connection) => void this.syncPendingUi(undefined, connection).catch(() => undefined),
      onHostStatusChange: () => this.refreshStreamingSnapshot(),
    });
  }

  onNotification(method: string, listener: (params: unknown) => void, options?: { eagerConnect?: boolean }): () => void {
    return this.transport.onNotification(method, listener, options);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Subscribe to changes in the set of actively streaming runtime IDs (`useSyncExternalStore`-compatible). */
  readonly subscribeStreaming = (listener: () => void): (() => void) => {
    this.streamingListeners.add(listener);
    return () => {
      this.streamingListeners.delete(listener);
    };
  };

  /** Referentially stable snapshot of streaming runtime IDs for `useSyncExternalStore`. */
  readonly getStreamingRuntimeIdsSnapshot = (): readonly string[] => this.streamingSnapshot;

  onHostStatus(listener: (status: HostStatus) => void): () => void {
    return this.transport.onHostStatus(listener);
  }

  reconnectNow(): void {
    this.transport.reconnectNow();
  }

  close(): void {
    this.localQuestions.cancel();
    for (const runtime of this.runtimes.values()) {
      runtime.streaming = false;
    }
    this.transport.close();
    this.refreshStreamingSnapshot();
  }

  async start(cwd: string, sessionFile?: string, side = false): Promise<{ runtimeId: string; sessionLoaded: boolean; sessionForked: boolean }> {
    this.nextRuntime += 1;
    const id = `${HARNESS_RUNTIME_PREFIX}${Date.now().toString(36)}-${this.nextRuntime}`;
    const runtime: HarnessRuntimeEntry = { id, cwd, lastSeq: 0, lastLiveSeq: 0, streaming: false, translator: new TranscriptTranslator() };
    const matchedPrefix = sessionFile?.startsWith(this.sessionPrefix)
      ? this.sessionPrefix
      : isHarnessSessionFile(sessionFile)
        ? HARNESS_SESSION_PREFIX
        : undefined;
    if (matchedPrefix !== undefined && sessionFile !== undefined) {
      runtime.sessionId = sessionFile.slice(matchedPrefix.length);
      if (side) {
        const forked = await this.call<SessionResult>("session.fork", { sessionId: runtime.sessionId, side: true });
        runtime.sessionId = forked.session.id;
        runtime.side = true;
      }
    } else {
      runtime.pendingLevel = "medium";
    }
    this.runtimes.set(id, runtime);
    if (runtime.sessionId !== undefined) await this.attach(runtime);
    return { runtimeId: id, sessionLoaded: true, sessionForked: runtime.side === true };
  }

  async stop(runtimeId: string): Promise<void> {
    const runtime = this.runtimes.get(runtimeId);
    this.runtimes.delete(runtimeId);
    this.localQuestions.cancel(runtimeId);
    if (runtime?.streaming) this.refreshStreamingSnapshot();
    const activeConn = this.transport.getActiveConnection();
    if (runtime?.sessionId === undefined || activeConn === undefined) return;
    if (this.runtimesOf(runtime.sessionId).length > 0) return;
    const rpc = await activeConn;
    await rpc.call("session.unsubscribe", { sessionId: runtime.sessionId }).catch(() => undefined);
    if (runtime.side === true) {
      await rpc.call("session.abort", { sessionId: runtime.sessionId }).catch(() => undefined);
      await rpc.call("session.delete", { sessionId: runtime.sessionId }).catch(() => undefined);
    }
  }

  isRunning(runtimeId: string): boolean {
    return this.runtimes.has(runtimeId);
  }

  streamingRuntimeIds(): readonly string[] {
    return this.streamingSnapshot;
  }

  streamingCount(): number {
    return this.streamingSnapshot.length;
  }

  sessionFileOf(runtimeId: string): string | undefined {
    const sessionId = this.runtimes.get(runtimeId)?.sessionId;
    return sessionId === undefined ? undefined : `${this.sessionPrefix}${sessionId}`;
  }

  async respond(request: ExtensionUIRequest, response: { value?: string; confirmed?: boolean; cancelled?: true }): Promise<void> {
    if (this.localQuestions.tryResolve(request.id, response.confirmed === true)) return;
    const value = response.cancelled ? null : response.confirmed ?? response.value ?? null;
    await this.call("ui.respond", { requestId: request.id, value });
  }
  async syncPendingUi(targetRuntimeId?: string, connection?: HarnessConnection): Promise<void> {
    const entries = await fetchPendingUiEvents((m, p) => (connection ? connection.call(m, p) : this.call(m, p)));
    routePendingUiEvents(entries, { targetRuntimeId, runtimesOf: (sid) => this.runtimesOf(sid), getFallbackRuntime: () => (this.lastActive !== undefined ? this.runtimes.get(this.lastActive) : undefined), emit: (rid, evs) => this.emit(rid, evs) });
  }

  call<T>(method: string, params?: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<T> {
    return this.transport.call<T>(method, params, options);
  }

  async listSessions(): Promise<HostSessionInfo[]> {
    const { sessions } = await this.call<SessionListResult>("session.list");
    return sessions.filter((session) => session.parent === undefined && session.side !== true);
  }

  async readEvents(sessionId: string): Promise<PersistedEvent[]> {
    const { events } = await this.call<SessionSubscribeResult>("session.subscribe", { sessionId, afterSeq: 0 });
    if (this.runtimesOf(sessionId).length === 0) await this.call("session.unsubscribe", { sessionId }).catch(() => undefined);
    return events;
  }

  private runtime(runtimeId: string): HarnessRuntimeEntry {
    const runtime = this.runtimes.get(runtimeId);
    if (runtime === undefined) throw new Error("Harness 任务已结束");
    this.lastActive = runtimeId;
    return runtime;
  }

  async prompt(runtimeId: string, input: PromptInput): Promise<void> {
    const runtime = this.runtime(runtimeId);
    await this.ensureSession(runtime);
    await this.call("session.prompt", { sessionId: runtime.sessionId, content: promptContent(input) });
  }

  async queue(runtimeId: string, behavior: "steer" | "followUp", input: PromptInput): Promise<void> {
    const runtime = this.runtime(runtimeId);
    await this.ensureSession(runtime);
    await this.call(behavior === "steer" ? "session.steer" : "session.followUp", { sessionId: runtime.sessionId, content: promptContent(input) });
  }

  async abort(runtimeId: string): Promise<void> {
    const runtime = this.runtime(runtimeId);
    this.localQuestions.cancel(runtimeId);
    if (runtime.sessionId !== undefined) await this.call("session.abort", { sessionId: runtime.sessionId });
  }

  async setPermission(runtimeId: string, change: { permission?: string; agentMode?: string }): Promise<void> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) {
      if (change.permission !== undefined) runtime.pendingPermission = change.permission;
      if (change.agentMode !== undefined) runtime.pendingAgentMode = change.agentMode;
      return;
    }
    try {
      await this.call("permission.set", { sessionId: runtime.sessionId, ...change });
    } catch (error) {
      if (!isRpcMethodNotFound(error)) throw error;
    }
  }

  async messages(runtimeId: string): Promise<UiMessage[]> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) return [];
    const replay = await this.call<SessionSubscribeResult>("session.subscribe", { sessionId: runtime.sessionId, afterSeq: 0 });
    this.applyReplayWatermark(runtime, replay);
    const { messages, translator, queueEvent } = replaySessionToUi(replay);
    runtime.translator = translator;
    if (queueEvent !== undefined) this.emit(runtime.id, [queueEvent]);
    return messages;
  }

  thinkingLevels(model?: ModelInfo | null): string[] {
    return thinkingLevelsFor(model);
  }

  async commands(cwd?: string): Promise<SlashCommand[]> {
    const { commands } = await this.call<CommandListResult>("command.list", cwd ? { cwd } : {});
    return commands.map((item): SlashCommand => ({
      name: item.name,
      description: item.description,
      ...(item.argsHint === undefined ? {} : { argsHint: item.argsHint }),
      source: item.source,
    }));
  }

  async runCommand(runtimeId: string, name: string, args: string, options?: { ensureSession?: boolean }): Promise<CommandRunResult> {
    const runtime = this.runtime(runtimeId);
    if (options?.ensureSession === true) await this.ensureSession(runtime);
    return this.call<CommandRunResult>("command.run", {
      name,
      args,
      cwd: runtime.cwd,
      ...(runtime.sessionId === undefined ? {} : { sessionId: runtime.sessionId }),
    });
  }

  async forkPoints(runtimeId: string): Promise<ForkPoint[]> {
    const runtime = this.runtime(runtimeId);
    return runtime.sessionId === undefined ? [] : forkPointsOf(await this.readEvents(runtime.sessionId));
  }

  async tree(runtimeId: string): Promise<{ tree: SessionTreeNode[]; leafId: string | null }> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) return { tree: [], leafId: null };
    return sessionTreeOf(filterVisibleTreeEvents(await this.readEvents(runtime.sessionId)));
  }

  async fork(runtimeId: string, entryId: string): Promise<void> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) throw new Error("任务尚未开始");
    const seq = Number(entryId);
    const entry = (await this.readEvents(runtime.sessionId)).find((event) => event.seq === seq);
    if (entry === undefined) throw new Error("找不到要分叉的消息");
    await this.switchTo(runtime, await this.call<SessionResult>("session.fork", { sessionId: runtime.sessionId, seq: entry.type === "user" ? seq - 1 : seq }));
  }

  async clone(runtimeId: string): Promise<void> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) throw new Error("任务尚未开始");
    await this.switchTo(runtime, await this.call<SessionResult>("session.fork", { sessionId: runtime.sessionId }));
  }

  newSession(runtimeId: string): void {
    const runtime = this.runtime(runtimeId);
    const previous = runtime.sessionId;
    this.localQuestions.cancel(runtimeId);
    runtime.sessionId = undefined;
    runtime.pendingLevel ??= "medium";
    runtime.pendingPermission = undefined;
    runtime.pendingAgentMode = undefined;
    runtime.lastSeq = 0;
    runtime.lastLiveSeq = 0;
    runtime.title = undefined;
    runtime.translator = new TranscriptTranslator();
    this.setRuntimeStreaming(runtime, false);
    const activeConn = this.transport.getActiveConnection();
    if (previous !== undefined && activeConn !== undefined && this.runtimesOf(previous).length === 0) {
      void activeConn.then((rpc) => rpc.call("session.unsubscribe", { sessionId: previous })).catch(() => undefined);
    }
  }

  async setModel(runtimeId: string, provider: string, modelId: string): Promise<ModelInfo> {
    const runtime = this.runtime(runtimeId);
    const model = { provider, model: modelId };
    if (runtime.sessionId === undefined) runtime.pendingModel = model;
    else await this.call("model.set", { sessionId: runtime.sessionId, ...model });
    runtime.model = model;
    return this.modelInfo(model);
  }

  async setThinkingLevel(runtimeId: string, level: string): Promise<void> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) runtime.pendingLevel = level;
    else await this.call("model.setEffort", { sessionId: runtime.sessionId, effort: effortForLevel(level) });
  }

  async rename(runtimeId: string, name: string): Promise<void> {
    const runtime = this.runtime(runtimeId);
    await this.ensureSession(runtime);
    await this.call("session.rename", { sessionId: runtime.sessionId, title: name });
    runtime.title = name;
  }

  async compact(runtimeId: string): Promise<void> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId !== undefined) {
      await this.call("session.compact", { sessionId: runtime.sessionId }, { timeoutMs: 300_000 });
    }
  }

  async inspectRewind(runtimeId: string, entryId: string): Promise<RewindInspection> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) throw new Error("任务尚未开始");
    return inspectSessionRewind(await this.transport.rpc(), runtime.sessionId, entryId);
  }

  async executeRewind(runtimeId: string, entryId: string, mode: RewindMode = "both"): Promise<RewindExecutionResult> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) throw new Error("任务尚未开始");
    return executeSessionRewind(await this.transport.rpc(), runtime.sessionId, entryId, mode);
  }

  async rewind(runtimeId: string, entryId: string): Promise<boolean> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) throw new Error("任务尚未开始");
    return confirmAndRewindSession(
      await this.transport.rpc(),
      runtime.sessionId,
      entryId,
      (title, message) => this.localQuestions.ask(runtimeId, title, message, (id, evs) => this.emit(id, evs)),
    );
  }

  async state(runtimeId: string): Promise<RuntimeStateInfo> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) {
      const model = runtime.model ?? runtime.pendingModel;
      return {
        isStreaming: false,
        isCompacting: false,
        ...(runtime.pendingLevel === undefined ? {} : { thinkingLevel: runtime.pendingLevel }),
        ...(model === undefined ? {} : { model: await this.modelInfo(model) }),
      };
    }
    const got = await this.call<SessionGetResult>("session.get", { sessionId: runtime.sessionId });
    if (got.model !== undefined) runtime.model = got.model;
    this.setRuntimeStreaming(runtime, got.status.running);
    return projectRuntimeState(got, this.sessionPrefix, (m) => this.modelInfo(m));
  }

  async stats(runtimeId: string): Promise<SessionStats> {
    const runtime = this.runtime(runtimeId);
    if (runtime.sessionId === undefined) throw new Error("任务尚未开始");
    const got = await this.call<SessionGetResult>("session.get", { sessionId: runtime.sessionId });
    return projectSessionStats(got, this.sessionPrefix);
  }

  models(force = false): Promise<ModelInfo[]> {
    if (!force && this.catalog !== undefined && Date.now() - this.catalog.at < MODEL_CATALOG_TTL_MS) return this.catalog.models;
    const models = this.transport.rpc().then(fetchProviderModelCatalog);
    this.catalog = { at: Date.now(), models };
    models.catch(() => {
      if (this.catalog?.models === models) this.catalog = undefined;
    });
    return models;
  }

  private async modelInfo(model: { provider: string; model: string }): Promise<ModelInfo> {
    const known = (await this.models().catch(() => [] as ModelInfo[])).find((item) => item.provider === model.provider && item.id === model.model);
    return known ?? { id: model.model, name: model.model, provider: model.provider };
  }

  private async switchTo(runtime: HarnessRuntimeEntry, created: SessionResult): Promise<void> {
    const previous = runtime.sessionId;
    runtime.sessionId = created.session.id;
    runtime.lastSeq = 0;
    runtime.lastLiveSeq = 0;
    runtime.title = created.session.title;
    await this.attach(runtime);
    if (previous !== undefined && this.runtimesOf(previous).length === 0) await this.call("session.unsubscribe", { sessionId: previous }).catch(() => undefined);
  }

  private async ensureSession(runtime: HarnessRuntimeEntry): Promise<void> {
    if (runtime.sessionId !== undefined) return;
    await createRuntimeSession(await this.transport.rpc(), runtime, (entry) => this.attach(entry));
  }

  private async attach(runtime: HarnessRuntimeEntry): Promise<void> {
    const replay = await this.call<SessionSubscribeResult>("session.subscribe", { sessionId: runtime.sessionId, afterSeq: runtime.lastSeq });
    this.applyReplayWatermark(runtime, replay);
    runtime.translator = seedTranslatorFromStatus(replay.status);
  }

  private applyReplayWatermark(runtime: HarnessRuntimeEntry, replay: SessionSubscribeResult): void {
    runtime.lastSeq = Math.max(runtime.lastSeq, replay.events.at(-1)?.seq ?? 0);
    runtime.lastLiveSeq = Math.max(runtime.lastLiveSeq, replay.liveSeq ?? 0);
    this.setRuntimeStreaming(runtime, replay.status.running);
  }

  private setRuntimeStreaming(runtime: HarnessRuntimeEntry, streaming: boolean): void {
    if (runtime.streaming === streaming) return;
    runtime.streaming = streaming;
    this.refreshStreamingSnapshot();
  }

  private refreshStreamingSnapshot(): void {
    const next: string[] = [];
    if (!this.transport.isClosed() && this.transport.getHostStatus() !== "failed") {
      for (const runtime of this.runtimes.values()) {
        if (runtime.streaming) next.push(runtime.id);
      }
    }
    if (next.length === this.streamingSnapshot.length && next.every((id, idx) => id === this.streamingSnapshot[idx])) return;
    this.streamingSnapshot = next;
    for (const listener of [...this.streamingListeners]) {
      try { listener(); } catch (error) { console.error("[harnessRuntime] streaming listener error:", error); }
    }
  }

  private emit(runtimeId: string, events: TranscriptEvent[]): void {
    for (const event of events) {
      for (const listener of [...this.listeners]) {
        try { listener(runtimeId, event); } catch (error) { console.error("[harnessRuntime] runtime listener error:", error); }
      }
    }
  }

  private runtimesOf(sessionId: string | undefined): HarnessRuntimeEntry[] {
    return [...this.runtimes.values()].filter((runtime) => runtime.sessionId !== undefined && runtime.sessionId === sessionId);
  }
}

/** The app's one adapter. */
export const harnessRuntimes = new HarnessRuntimes();
