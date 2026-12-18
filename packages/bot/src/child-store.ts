/**
 * The store of a Bot the user added. It keeps its own chats, persona, memory,
 * goals, approvals and workspace under `<dataDir>/bots/<id>/`, and shares with
 * the first Bot what belongs to this computer or to the user's accounts:
 * connectors and their credentials, the inbox they fill, and the computer.
 */
import { join, resolve } from "node:path";
import type { BotProactivePatch, BotServerActionKind, BotServerActionResult, BotSnapshotResult, BotVirtualServerPatch } from "@qianji/protocol";
import type { Sessions } from "@qianji/session";
import { writeJsonAtomic } from "@qianji/kernel";
import { outsideBotScope, runAsBot } from "./bot-scope.ts";
import type { PersistedBotState } from "./defaults.ts";
import { BotStateStore, type BotStoreConfig } from "./store.ts";

/** Kept once, in the first Bot's `state.json`. */
const SHARED_KEYS = [
  "connectorConfigs", "connectors", "awareness", "inboxEnabled", "inboxAddress", "inboxItems",
  "virtualServer", "executionNode", "localToolPermission", "localSandboxMode", "boxHandoff",
] as const satisfies readonly (keyof PersistedBotState)[];

export function childStoreConfig(config: BotStoreConfig): BotStoreConfig {
  // The name, avatar, workspace and server settings in the host's config describe the first Bot.
  const { dataDir, managedFeatures, defaultModel, computerHelperPath, fetchFn, browserFactory, processProbe, pluginManager, asPrimaryAgent } = config;
  return {
    dataDir, managedFeatures, defaultModel, computerHelperPath, fetchFn, browserFactory, processProbe, pluginManager, asPrimaryAgent,
    onMcpServersChanged: (servers) => outsideBotScope(() => config.onMcpServersChanged?.(servers)),
  };
}

export class ChildBotStore extends BotStateStore {
  declare protected readonly parent: BotStateStore;
  private closed = false;

  constructor(sessions: Sessions, config: BotStoreConfig, botId: string, parent: BotStateStore) {
    super(sessions, childStoreConfig(config), undefined, botId, parent);
  }

  override get botStorageDir(): string {
    return this.parent.botStorageDir;
  }
  override get botWorkspaceDir(): string {
    const custom = this.state?.customWorkspaceDir?.trim() ?? "";
    return custom === "" ? join(this.botDir, "workspace") : resolve(custom);
  }
  override get isRemoteBoxEnabled(): boolean {
    return this.parent.isRemoteBoxEnabled;
  }

  override serverDeps(): ReturnType<BotStateStore["serverDeps"]> {
    return this.parent.serverDeps();
  }
  override isAppPolicyConnectedSync(connectorId: string, pluginId?: string): boolean {
    return this.parent.isAppPolicyConnectedSync(connectorId, pluginId);
  }

  protected override async loadState(): Promise<PersistedBotState> {
    if (this.closed) throw new Error("这个 Bot 已删除");
    // In its own scope, or the sessions it creates would be registered as this Bot's.
    await runAsBot(this.parent, () => this.parent.ensureLoaded());
    return super.loadState();
  }

  protected override adoptState(state: PersistedBotState): PersistedBotState {
    let shared = this.parent.loadedState;
    const source = (): PersistedBotState => {
      // Resetting the first Bot unloads its state for a moment.
      shared = this.parent.loadedState ?? shared;
      if (shared === undefined) throw new Error("主 Bot 的数据尚未载入");
      return shared;
    };
    for (const key of SHARED_KEYS) {
      Object.defineProperty(state, key, {
        configurable: true,
        enumerable: true,
        get: () => source()[key],
        set: (value: never) => { (source() as Record<typeof key, unknown>)[key] = value; },
      });
    }
    return state;
  }

  protected override persistState(): void {
    if (this.state === undefined || this.closed) return;
    const own: Partial<PersistedBotState> = { ...this.state };
    for (const key of SHARED_KEYS) delete own[key];
    writeJsonAtomic(this.stateFile, own);
    this.parent.persist();
  }

  override async snapshot(): Promise<BotSnapshotResult> {
    const result = await super.snapshot();
    // Connector changes are read once for the whole computer, so only the first Bot patrols them.
    return { ...result, botId: this.botId, ...(result.features ? { features: { ...result.features, patrol: false } } : {}) };
  }

  override configureProactive(patch: BotProactivePatch, caller?: AbortSignal): Promise<BotSnapshotResult> {
    if (patch.pacing !== undefined) throw new Error("主动巡检由主 Bot 负责");
    return super.configureProactive(patch, caller);
  }
  override configureVirtualServer(patch: BotVirtualServerPatch): Promise<BotSnapshotResult["virtualServer"]> {
    return runAsBot(this.parent, () => this.parent.configureVirtualServer(patch));
  }
  override performServerAction(action: BotServerActionKind): Promise<BotServerActionResult> {
    return runAsBot(this.parent, () => this.parent.performServerAction(action));
  }

  /** Stop writing: a turn still winding down must not bring a deleted Bot's files back. */
  close(): void {
    this.closed = true;
    this.state = undefined;
  }
}
