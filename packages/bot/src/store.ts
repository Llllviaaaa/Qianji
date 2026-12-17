/**
 * Atomic `<dataDir>/bot/` state store, WSL2/SSH VM orchestration & session coordinator.
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { pluginBinding } from "./connectors/plugin-identity.ts";
import { writeFileAtomic, writeJsonAtomic } from "@qianji/kernel";
import type { Credentials } from "@qianji/llm";
import { PRIMARY_BOT_ID } from "@qianji/protocol";
import type {
  BotActivityEntry, BotProactivePatch, BotVirtualServerPatch, BotActivityGetTraceParams, BotActivityGetTraceResult, BotConnectorTestKind,
  BotFeedCreateParams, BotFeedGenerateEditionParams, BotFeedItem, BotFeedToggleLikeParams,
  BotGoalCreateParams, BotGoalItem, BotGoalUpdateParams, BotGoalViewPrefs, BotHandoffCompleteParams,
  BotIdeaItem, BotIdeaSentiment, BotProfile, BotServerActionKind, BotServerActionResult,
  BotSideChatUpdateParams, BotSideThreadInfo, BotSnapshotResult, BotSpaceSummary,
  PendingBotApproval, ResolvedBotApproval,
} from "@qianji/protocol";
import type { Schedule, ScheduledRun } from "@qianji/schedule";
import type { ModelRef, Session, Sessions } from "@qianji/session";
import type { ToolCall, ToolEnv, ToolOutput } from "@qianji/tools";
import type { ConnectorHub, ConnectorDelta, ConnectorSecrets } from "./connectors/connector-hub.ts";
import { createConnectorHub } from "./connector-plugins.ts";
import { bindConnectorSource, executeConnectorApproval } from "./approval-binding.ts";
import { syncGoogleAccount, testBotConnector, toggleBotConnector } from "./store-connectors.ts";
import { VirtualComputerManager } from "./computer/manager.ts";
import { buildDefaultAwareness, normalizeAvatarPreset, type PersistedBotState } from "./defaults.ts";
import { generateFeedEditionForState } from "./harness/bot-feed-edition.ts";
import type { BotLiveViewController } from "./live-view.ts";
import { resolveBotStorageDir, resolveBotWorkspaceDir, syncBotRuntimePaths } from "./storage-paths.ts";
import {
  appendActivityRecord, buildBotSnapshotResult, completeBotHandoffRecord, createSideChatRecord,
  createSpaceRecord, deleteSideChatRecord, deleteSpaceRecord, ensureBotFullAccessPermission,
  loadOrCreatePersistedBotState, syncBotSessionsModel,
} from "./store-actions.ts";
import {
  approvePendingSessionApprovals, clearBotApprovalHistoryRecord, enqueueBotApprovalRecord,
  resolveBotApprovalRecord, retireBotApprovalsRecord, type LocalApprovalContinuation,
} from "./store-approvals.ts";
import {
  createRichFeedRecord, createRichGoalRecord, deleteFeedRecord, saveFeedInstructionsRecord,
  saveGoalViewPrefsRecord, toggleFeedLikeRecord, updateGoalRecord,
} from "./store-discovery.ts";
import {
  applyIdeaFeedbackRecord, launchIdeaRecord, refreshPersonalizedIdeas, restoreDismissedIdeaRecord,
  upsertPersonalizedIdeas, type IdeaLaunchOutcome, type PersonalizedIdeaDraft,
} from "./store-ideas.ts";
import {
  applyBotProactivePatch, applyConnectorSecretPatch, BotSecretVault, EMAIL_SECRET_ID, updateSecretFlags, type CredentialSource,
  readConnectorSecrets, readPersistedAppPolicySync, seedPersistedBotSessionIds,
} from "./store-proactive.ts";
import {
  bridgeScheduledRunToBotState, buildBotActivityTrace, isUntitledSideChatTitle, normalizeBotPath,
  recordSettledBotTurn, recordTurnProgressInState, updateSideChatRecord, type TurnRecordOptions,
} from "./store-threads.ts";
import { applyVirtualServerPatch, refreshLiveLocalMetrics, runVirtualServerAction, type ServerRuntimeDeps } from "./virtual-server.ts";
import { readBotMemoryFile, readBotSoulFile, readFileMtimeShortDate, writeBotSoulFile, type BotStoreConfig } from "./workspace-scanner.ts";
import { currentBot } from "./bot-scope.ts";
import { BotFeatures, isFileTransferApproval, untilUnmount, type BotFeature } from "./bot-features.ts";
export type { BotStoreConfig };
const REMOTE_SECRET_ID = "bot/remote-ssh-password";
interface BotStoreListeners {
  approval?: (reason: string, extra?: Record<string, unknown>) => void;
  continuation?: (cont: LocalApprovalContinuation) => void;
}
export class BotStateStore {
  readonly features: BotFeatures;
  readonly botDir: string;
  readonly stateFile: string;
  readonly soulFile: string;
  readonly memoryFile: string;
  liveView?: BotLiveViewController;
  get browserFactory() { return this.config.browserFactory; }
  readonly computer: VirtualComputerManager;
  readonly connectorsHub: ConnectorHub;
  readonly vault: BotSecretVault;
  protected state: PersistedBotState | undefined;
  private readonly botSessionIds = new Set<string>();
  private readonly pendingCommands = new Map<string, string>();
  /** Shared by all Bots of this computer, as is the set of their stores. */
  private readonly listeners: BotStoreListeners;
  readonly family: Set<BotStateStore>;
  constructor(
    private readonly sessions: Sessions,
    private config: BotStoreConfig,
    credentials?: Credentials,
    readonly botId: string = PRIMARY_BOT_ID,
    /** The first Bot, for the Bots added later (`ChildBotStore`). */
    protected readonly parent?: BotStateStore,
  ) {
    this.features = parent?.features ?? new BotFeatures(config.managedFeatures);
    this.listeners = parent?.listeners ?? {};
    this.family = parent?.family ?? new Set();
    this.family.add(this);
    this.botDir = parent ? join(config.dataDir, "bots", botId) : join(config.dataDir, "bot");
    this.stateFile = join(this.botDir, "state.json");
    this.soulFile = join(this.botDir, "SOUL.md");
    this.memoryFile = parent ? join(this.botDir, "MEMORY.md") : join(config.dataDir, "memory.md");
    mkdirSync(this.botDir, { recursive: true });
    mkdirSync(this.botStorageDir, { recursive: true });
    mkdirSync(this.botWorkspaceDir, { recursive: true });
    seedPersistedBotSessionIds(this.stateFile, this.botSessionIds);
    this.vault = parent?.vault ?? new BotSecretVault(credentials);
    this.connectorsHub = parent?.connectorsHub ?? createConnectorHub(config.processProbe, this.features.managed);
    // One computer serves every Bot, each with its own workspace and approvals.
    const active = () => currentBot() ?? this;
    this.computer = parent?.computer ?? new VirtualComputerManager({
      dataDir: config.dataDir, managedLiveView: this.features.managed,
      ensureLoaded: () => active().ensureLoaded(),
      persist: () => active().persistState(),
      getBotWorkspaceDir: () => active().botWorkspaceDir,
      getComputerHelperPath: () => this.config.computerHelperPath,
      vault: this.vault,
      approvalBridge: {
        enqueueApproval: (entry, rawCommand, ttlMs) => active().enqueueApproval(entry, rawCommand, ttlMs),
        retireApprovals: async (ids, reason) => {
          for (const store of this.family) if (store === this || store.state) await store.retireApprovals(ids, reason);
        },
      },
      fetchFn: config.fetchFn,
    });
  }

  get dataDir(): string { return this.config.dataDir; }
  get botStorageDir(): string { return resolveBotStorageDir(this.config.dataDir, this.state?.virtualServer.local.customStorageDir ?? this.config.storageDir); }
  get botWorkspaceDir(): string {
    return resolveBotWorkspaceDir(this.config.dataDir, this.state?.customWorkspaceDir ?? this.config.workspaceDir, this.state?.virtualServer.local.customStorageDir ?? this.config.storageDir);
  }
  serverDeps(): ServerRuntimeDeps {
    return {
      botDir: this.botDir, botStorageDir: this.botStorageDir, botWorkspaceDir: this.botWorkspaceDir,
      customStorageDir: this.state?.virtualServer.local.customStorageDir ?? this.config.storageDir ?? "",
      computer: this.computer,
    };
  }

  setRemotePassword(pw: string | undefined): Promise<void> { return this.vault.set(REMOTE_SECRET_ID, pw); }
  getRemotePassword(): Promise<string | undefined> { return this.vault.get(REMOTE_SECRET_ID); }
  hasRemotePassword(): Promise<boolean> { return this.vault.has(REMOTE_SECRET_ID); }
  getConnectorSecrets(source: CredentialSource): Promise<ConnectorSecrets> { return readConnectorSecrets(this.vault, this.connectorsHub.native, source); }
  persist(): void { this.persistState(); }
  get isPrimaryAgentHost(): boolean { return this.config.asPrimaryAgent === true; }
  get isRemoteBoxEnabled(): boolean { return this.state?.executionNode?.enabled === true; }
  isBotSession(sessionId: string): boolean { return this.botSessionIds.has(sessionId); }
  registerBotSession(sessionId: string): void { if (sessionId) this.botSessionIds.add(sessionId); }
  matchesBotWorkspace(cwd?: string): boolean { return Boolean(cwd && normalizeBotPath(cwd) === normalizeBotPath(this.botWorkspaceDir)); }
  readSoul(): string { return this.features.active("soul") ? readBotSoulFile(this.soulFile) : ""; }
  readMemory(): string { return this.features.active("memory") ? readBotMemoryFile(this.memoryFile) : ""; }
  saveMemory(content: string): { content: string; updatedAt: string } {
    this.features.require("memory");
    if (Buffer.byteLength(content, "utf8") > 256 * 1024) throw new Error("MEMORY.md cannot exceed 256 KB");
    writeFileAtomic(this.memoryFile, content, { mode: 0o600 });
    return { content, updatedAt: readFileMtimeShortDate(this.memoryFile) };
  }
  resolvePrimaryModel(st: PersistedBotState): ModelRef | undefined {
    const chosen = st.modelConfig?.primary ?? this.config.defaultModel?.();
    return chosen?.provider && chosen?.model ? { provider: chosen.provider, model: chosen.model } : undefined;
  }

  /** The state as last read, without loading it. */
  get loadedState(): PersistedBotState | undefined { return this.state; }
  sessionIds(): string[] { return [...this.botSessionIds]; }
  /** Run for the Bot that owns a session, or for a named one (nothing happens if it is gone). The roster's router switches Bots here. */
  enterSession<T>(_sessionId: string, _cwd: string | undefined, fn: () => T): T { return fn(); }
  enterBot<T>(_botId: string | undefined, fn: () => T): T | undefined { return fn(); }

  private async syncRuntimePaths(st: PersistedBotState, prevWs: string, prevStorage: string, migrateFiles = true): Promise<void> {
    await syncBotRuntimePaths({
      sessions: this.sessions, st, prevWorkspaceDir: prevWs, nextWorkspaceDir: this.botWorkspaceDir,
      prevStorageDir: prevStorage, nextStorageDir: this.botStorageDir, migrateFiles,
      botSessionIds: this.botSessionIds,
      resolveModel: () => st.modelConfig?.primary ?? this.config.defaultModel?.(),
      ensureFullAccess: ensureBotFullAccessPermission,
      setLiveViewPaths: async (n) => this.liveView?.setPaths(n),
    });
  }

  saveSoul(content: string): { content: string; updatedAt: string } {
    this.features.require("soul");
    const res = writeBotSoulFile(this.soulFile, content);
    if (this.state !== undefined) {
      this.state.soulUpdatedAt = res.updatedAt;
      this.persistState();
    }
    return res;
  }

  isAppPolicyConnectedSync(connectorId: string, pluginId?: string): boolean {
    const policy = this.state ? this.state.connectorConfigs?.appPolicies?.[connectorId] : readPersistedAppPolicySync(this.stateFile, connectorId);
    if (!policy?.connected) return false;
    if (policy.authKind !== "plugin") return this.connectorsHub.native.allowsAccount(connectorId, pluginId);
    if (this.connectorsHub.native.ownsAccount(connectorId)) return false;
    return !!pluginId && policy.pluginBinding === pluginBinding(pluginId, this.config.pluginManager?.()?.getCandidate(pluginId)?.publicConfig);
  }

  protected adoptState(state: PersistedBotState): PersistedBotState { return state; }
  protected persistState(): void {
    if (this.state !== undefined) writeJsonAtomic(this.stateFile, this.state);
  }

  private loading?: Promise<PersistedBotState>;
  ensureLoaded(): Promise<PersistedBotState> {
    // Install the shared promise before session creation can trigger another reader.
    return this.loading ??= Promise.resolve().then(() => this.loadState()).finally(() => { this.loading = undefined; });
  }
  protected async loadState(): Promise<PersistedBotState> {
    const current = this.state, mainId = current?.mainSessionId;
    const loaded = await loadOrCreatePersistedBotState({
      current, stateFile: this.stateFile, sessions: this.sessions, botWorkspaceDir: this.botWorkspaceDir,
      botSessionIds: this.botSessionIds, config: this.config, adopt: (state) => this.adoptState(state),
    });
    if (current !== this.state) throw new Error("分身数据已重置，请重试");
    if (current) {
      if (mainId !== loaded.mainSessionId) this.persistState();
      return loaded;
    }
    this.state = loaded;
    try {
      await this.syncRuntimePaths(loaded, this.botWorkspaceDir, this.botStorageDir, false);
      this.persistState();
      return loaded;
    } catch (error) { this.state = undefined; throw error; }
  }

  async snapshot(): Promise<BotSnapshotResult> {
    const st = await this.ensureLoaded();
    await refreshLiveLocalMetrics(st, this.serverDeps());
    const computerStudio = this.computer.buildEmbeddedSnapshot(st);
    this.connectorsHub.ensureConfig(st);
    if (!st.awareness) st.awareness = buildDefaultAwareness();
    const snapshot = buildBotSnapshotResult({
      includeFiles: this.features.active("files"),
      st, botWorkspaceDir: this.botWorkspaceDir, memoryFile: this.features.active("memory") ? this.memoryFile : undefined,
      soulContent: this.readSoul(), memoryUpdatedAt: this.features.active("memory") ? readFileMtimeShortDate(this.memoryFile) : "",
      defaultModel: this.config.defaultModel?.(),
      computerStudio,
    });
    return this.features.snapshot(this.connectorsHub.native.snapshot(snapshot));
  }

  async configureProactive(patch: BotProactivePatch, caller?: AbortSignal): Promise<BotSnapshotResult> {
    const owner = this.connectorsHub.native.guardPatch(patch, caller, this.state?.connectorConfigs);
    const patrol = patch.pacing || patch.processSensor ? this.features.require("patrol") : undefined;
    const st = await this.ensureLoaded();
    const prevWs = this.botWorkspaceDir, prevStorage = this.botStorageDir;
    const lifetime = patrol ? AbortSignal.any([owner, patrol]) : owner;
    lifetime.throwIfAborted();
    await applyConnectorSecretPatch(this.vault, patch, st.connectorConfigs, lifetime);
    lifetime.throwIfAborted();
    if (typeof patch.workspaceDir === "string" && patch.workspaceDir.trim() === "") {
      this.config = { ...this.config, workspaceDir: undefined };
    }
    applyBotProactivePatch(st, patch);
    updateSecretFlags(st.connectorConfigs, patch);
    await this.syncRuntimePaths(st, prevWs, prevStorage);
    await syncBotSessionsModel(this.sessions, st, this.resolvePrimaryModel(st), patch.modelConfig !== undefined);
    this.persistState();
    if (patch.mcpServers !== undefined) {
      await this.config.onMcpServersChanged?.(st.connectorConfigs?.mcpServers ?? []);
    }
    return this.snapshot();
  }

  testConnector(kind: BotConnectorTestKind | "gmail" | "google_calendar", signal?: AbortSignal) {
    return testBotConnector(this, kind, signal);
  }

  async collectConnectorDelta(nowMs = Date.now(), owner?: AbortSignal, only?: BotConnectorTestKind): Promise<ConnectorDelta> {
    const patrol = this.features.require("patrol");
    const signal = owner && owner !== patrol ? AbortSignal.any([owner, patrol]) : patrol;
    const st = await this.ensureLoaded();
    const mailbox = this.vault.lease(EMAIL_SECRET_ID);
    const delta = await untilUnmount(signal, this.connectorsHub.collectDelta(st, (source) => this.getConnectorSecrets(source), nowMs, signal, only));
    if (delta.newEmails.length) (delta.owners ??= []).push(mailbox);
    return delta;
  }

  syncConnectedAccount(id: "gmail" | "calendar"): Promise<void> { return syncGoogleAccount(this, id); }

  async executeToolInVm(call: ToolCall, env: ToolEnv): Promise<ToolOutput | undefined> {
    if (!this.isBotSession(env.sessionId)) return undefined;
    const st = await this.ensureLoaded();
    return this.computer.executeBotTool(call, env, st);
  }

  async recordTurnProgress(session: Session, options?: TurnRecordOptions): Promise<BotActivityEntry | undefined> {
    const entry = recordTurnProgressInState(await this.ensureLoaded(), session, options);
    this.persistState(); return entry;
  }
  async recordSettledTurn(session: Session, options?: TurnRecordOptions): Promise<BotActivityEntry | undefined> {
    const entry = recordSettledBotTurn(await this.ensureLoaded(), session, options);
    this.persistState(); return entry;
  }
  async updateProfile(patch: Partial<BotProfile>): Promise<BotProfile> {
    const st = await this.ensureLoaded();
    if (typeof patch.displayName === "string" && patch.displayName.trim() !== "") st.profile.displayName = patch.displayName.trim();
    if (patch.avatarPreset !== undefined) st.profile.avatarPreset = normalizeAvatarPreset(patch.avatarPreset);
    if (patch.customAvatarDataUrl !== undefined) st.profile.customAvatarDataUrl = patch.customAvatarDataUrl;
    this.persistState(); return st.profile;
  }
  async createSideChat(title?: string, kind?: "channel" | "session"): Promise<BotSideThreadInfo> {
    const st = await this.ensureLoaded();
    const info = createSideChatRecord({
      sessions: this.sessions, st, botWorkspaceDir: this.botWorkspaceDir, botSessionIds: this.botSessionIds,
      defaultModel: st.modelConfig?.primary ?? this.config.defaultModel?.(), title, kind,
    });
    if (title !== undefined && title.trim() !== "" && !isUntitledSideChatTitle(title)) info.userRenamed = true;
    this.persistState(); return info;
  }
  async updateSideChat(params: BotSideChatUpdateParams): Promise<BotSideThreadInfo | null> {
    const updated = await updateSideChatRecord(this.sessions, await this.ensureLoaded(), params);
    if (updated !== null) this.persistState();
    return updated;
  }
  async deleteSideChat(id: string): Promise<void> {
    await deleteSideChatRecord(this.sessions, await this.ensureLoaded(), this.botSessionIds, id); this.persistState();
  }
  async editState<T>(edit: (st: PersistedBotState) => T): Promise<T> {
    const result = edit(await this.ensureLoaded()); this.persistState(); return result;
  }
  async getActivityTrace(params: BotActivityGetTraceParams): Promise<BotActivityGetTraceResult> {
    return buildBotActivityTrace({ sessions: this.sessions, st: await this.ensureLoaded(), botWorkspaceDir: this.botWorkspaceDir, activityId: params.activityId, sessionId: params.sessionId });
  }
  async recordScheduledRun(run: ScheduledRun, taskCwd?: string, taskScope?: string): Promise<boolean> {
    const bridged = await bridgeScheduledRunToBotState({ sessions: this.sessions, features: this.features, st: await this.featureState("schedule"), botSessionIds: this.botSessionIds, botWorkspaceDir: this.botWorkspaceDir, run, taskCwd, taskScope, allowAllScopes: this.isPrimaryAgentHost });
    if (bridged) this.persistState();
    return bridged;
  }

  setApprovalListener(fn: ((reason: string, extra?: Record<string, unknown>) => void) | undefined): void { this.listeners.approval = fn; }
  setLocalContinuationListener(fn: ((cont: LocalApprovalContinuation) => void) | undefined): void { this.listeners.continuation = fn; }
  async enqueueApproval(
    entry: Omit<PendingBotApproval, "id" | "createdAt" | "expiresAt">,
    rawCommand?: string,
    ttlMs = 86_400_000 * 3,
    signal?: AbortSignal,
  ): Promise<PendingBotApproval> {
    const state = await this.ensureLoaded();
    signal?.throwIfAborted();
    if (isFileTransferApproval(entry.commandSignature)) this.features.require("files");
    const bound = await bindConnectorSource(this, state, entry, signal);
    signal?.throwIfAborted();
    const created = enqueueBotApprovalRecord(state, this.pendingCommands, bound.entry, rawCommand, ttlMs, bound.sign);
    this.persistState();
    this.listeners.approval?.("approval-queued", { approvalId: created.id });
    return created;
  }
  async retireApprovals(ids: readonly string[], reason: string): Promise<void> {
    if (retireBotApprovalsRecord(await this.ensureLoaded(), ids, reason, this.pendingCommands)) {
      this.persistState();
      this.listeners.approval?.("approval-retired");
    }
  }
  async approvePendingForSession(sessionId: string): Promise<ResolvedBotApproval[]> {
    const resolved = approvePendingSessionApprovals(await this.ensureLoaded(), sessionId, this.pendingCommands, this.computer,
      (item) => this.features.active("files") || !isFileTransferApproval(item.commandSignature));
    if (resolved.length > 0) {
      this.persistState();
      this.listeners.approval?.("approval-resolved");
    }
    return resolved;
  }
  async resolveApproval(id: string, decision: "approved" | "denied"): Promise<ResolvedBotApproval> {
    const st = await this.ensureLoaded();
    if (decision === "approved" && isFileTransferApproval(st.pendingApprovals.find((item) => item.id === id)?.commandSignature)) this.features.require("files");
    const { resolved, continuation } = await resolveBotApprovalRecord({
      st, id, decision, rawCmd: this.pendingCommands.get(id), botWorkspaceDir: this.botWorkspaceDir,
      pendingCommands: this.pendingCommands, computer: this.computer,
      executeOutbound: (approval) => executeConnectorApproval(this, st, approval),
    });
    this.pendingCommands.delete(id);
    this.persistState();
    this.listeners.approval?.("approval-resolved", { approvalId: id, decision });
    if (continuation !== undefined) this.listeners.continuation?.(continuation);
    return resolved;
  }
  async clearApprovalHistory(): Promise<number> {
    const count = clearBotApprovalHistoryRecord(await this.ensureLoaded()); this.persistState(); return count;
  }
  async featureState(key: BotFeature): Promise<PersistedBotState> {
    const signal = this.features.require(key);
    const state = await this.ensureLoaded();
    signal.throwIfAborted();
    return state;
  }
  async createSpace(title: string, description?: string): Promise<BotSpaceSummary> {
    const created = createSpaceRecord(await this.featureState("spaces"), this.botWorkspaceDir, title, description); this.persistState(); return created;
  }
  async deleteSpace(id: string): Promise<void> { deleteSpaceRecord(await this.featureState("spaces"), this.botWorkspaceDir, id); this.persistState(); }
  async createGoal(titleOrParams: string | BotGoalCreateParams, category = "通用", options?: { recordActivity?: boolean }): Promise<BotGoalItem> {
    const created = createRichGoalRecord(await this.featureState("goals"), this.botWorkspaceDir, typeof titleOrParams === "string" ? { title: titleOrParams, category } : titleOrParams, options);
    this.persistState(); return created;
  }
  async updateGoal(params: BotGoalUpdateParams): Promise<BotGoalItem | null> {
    const updated = updateGoalRecord(await this.featureState("goals"), params); if (updated !== null) this.persistState(); return updated;
  }
  async deleteGoal(id: string): Promise<void> { const st = await this.featureState("goals"); st.goals = st.goals.filter((g) => g.id !== id); this.persistState(); }
  async saveGoalPrefs(patch: Partial<BotGoalViewPrefs>): Promise<BotGoalViewPrefs> {
    const prefs = saveGoalViewPrefsRecord(await this.featureState("goals"), patch); this.persistState(); return prefs;
  }
  async createFeedItem(titleOrParams: string | BotFeedCreateParams, body = "", seedPrompt?: string, signal?: AbortSignal): Promise<BotFeedItem> {
    const state = await this.featureState("feed");
    signal?.throwIfAborted();
    const item = createRichFeedRecord(state, typeof titleOrParams === "string" ? { title: titleOrParams, body, seedPrompt } : titleOrParams);
    this.persistState(); return item;
  }
  async generateFeedEdition(params?: BotFeedGenerateEditionParams & { ctx?: Context; fetchFn?: typeof fetch; nowMs?: number }): Promise<BotFeedItem[]> {
    const st = await this.featureState("feed");
    const items = await generateFeedEditionForState({
      st, ctx: params?.ctx, sessions: this.sessions, memoryMarkdown: this.readMemory(), features: this.features,
      connectors: this.connectorsHub.native,
      model: st.modelConfig?.patrol ?? st.modelConfig?.primary ?? this.config.defaultModel?.(),
      editionKind: params?.editionKind, force: params?.force, fetchFn: params?.fetchFn, nowMs: params?.nowMs,
    });
    if (items.length > 0) this.persistState(); return items;
  }
  async toggleFeedLike(params: BotFeedToggleLikeParams): Promise<BotFeedItem | null> {
    const memory = this.features.capture();
    const item = toggleFeedLikeRecord(await this.featureState("feed"), memory("memory") ? this.memoryFile : undefined, params);
    if (item !== null) this.persistState(); return item;
  }
  async deleteFeedItem(id: string): Promise<boolean> {
    const removed = deleteFeedRecord(await this.featureState("feed"), id); if (removed) this.persistState(); return removed;
  }
  async saveFeedInstructions(instructions: string): Promise<string> {
    const saved = saveFeedInstructionsRecord(await this.featureState("feed"), instructions); this.persistState(); return saved;
  }
  async proposeIdeas(drafts: readonly PersonalizedIdeaDraft[]): Promise<BotIdeaItem[]> {
    const added = upsertPersonalizedIdeas(await this.featureState("ideas"), drafts); if (added.length > 0) this.persistState(); return added;
  }
  async feedbackIdea(id: string, sentiment: BotIdeaSentiment, ctx?: Context, model?: ModelRef): Promise<{ generated: BotIdeaItem[] }> {
    const st = await this.featureState("ideas");
    const res = await applyIdeaFeedbackRecord({ ctx, st, features: this.features, memoryFile: this.memoryFile, model: model ?? st.modelConfig?.patrol ?? st.modelConfig?.primary, id, sentiment });
    this.persistState(); return res;
  }
  async restoreIdea(id: string): Promise<boolean> {
    const restored = restoreDismissedIdeaRecord(await this.featureState("ideas"), id); if (restored) this.persistState(); return restored;
  }
  async launchIdea(id: string, scheduleSvc?: Schedule): Promise<IdeaLaunchOutcome> {
    const out = launchIdeaRecord({ features: this.features, st: await this.featureState("ideas"), botWorkspaceDir: this.botWorkspaceDir, id, scheduleSvc, botId: this.botId });
    if (out.idea !== null) this.persistState(); return out;
  }
  async refreshIdeas(ctx?: Context, model?: ModelRef): Promise<BotIdeaItem[]> {
    const st = await this.featureState("ideas");
    const added = await refreshPersonalizedIdeas({
      ctx, st, features: this.features, connectors: this.connectorsHub.native, sessions: this.sessions,
      model: model ?? st.modelConfig?.patrol ?? st.modelConfig?.primary,
    });
    if (added.length > 0) this.persistState(); return added;
  }
  async enableInbox(): Promise<{ inboxEnabled: boolean; inboxAddress: string }> {
    const st = await this.featureState("inbox"); st.inboxEnabled = true;
    appendActivityRecord(st, { title: "启用专属收件箱", description: st.inboxAddress });
    this.persistState(); return { inboxEnabled: true, inboxAddress: st.inboxAddress };
  }
  toggleConnector(id: string): Promise<void> { return toggleBotConnector(this, id); }
  async configureVirtualServer(patch: BotVirtualServerPatch): Promise<BotSnapshotResult["virtualServer"]> {
    const st = await this.ensureLoaded();
    const prevWs = this.botWorkspaceDir, prevStorage = this.botStorageDir;
    if (typeof patch.storageDir === "string" && patch.storageDir.trim() === "") this.config = { ...this.config, storageDir: undefined };
    applyVirtualServerPatch(st, patch, this.botWorkspaceDir);
    await this.syncRuntimePaths(st, prevWs, prevStorage);
    await refreshLiveLocalMetrics(st, this.serverDeps(), true);
    st.virtualServer.computerStudio = this.computer.buildEmbeddedSnapshot(st);
    this.persistState();
    return st.virtualServer;
  }
  async performServerAction(action: BotServerActionKind): Promise<BotServerActionResult> {
    const st = await this.ensureLoaded();
    const res = await runVirtualServerAction(st, action, this.serverDeps(), (act) => appendActivityRecord(st, act));
    st.virtualServer.computerStudio = this.computer.buildEmbeddedSnapshot(st);
    this.persistState();
    return res;
  }
  clearLiveView(): void {
    this.liveView = undefined;
    if (this.state) {
      this.state.boxHandoff = { status: "idle" };
      this.state.virtualServer.takeoverRequired = false;
      this.state.virtualServer.computerStudio = this.computer.buildEmbeddedSnapshot(this.state);
      this.persistState();
    }
  }
  async resetAllBotData(): Promise<BotSnapshotResult> {
    const prev = await this.ensureLoaded();
    if (!this.parent) this.computer.reset();
    await this.sessions.delete(prev.mainSessionId).catch(() => false);
    for (const side of prev.sideThreads) await this.sessions.delete(side.sessionId).catch(() => false);
    this.botSessionIds.clear();
    this.state = undefined;
    try { rmSync(this.stateFile, { force: true }); } catch { /* Ignore */ }
    return this.snapshot();
  }
  async completeHandoff(params: BotHandoffCompleteParams): Promise<BotActivityEntry> {
    const activity = await completeBotHandoffRecord(this.sessions, await this.ensureLoaded(), params);
    this.persistState();
    return activity;
  }
}
