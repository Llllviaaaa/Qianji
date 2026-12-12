/**
 * Coordinates built-in, user (`<dataDir>/plugins`), and trusted-workspace plugins
 * with topological mount/teardown, Cordis readiness reporting, and HMR rollback (ADR 0016).
 */
import { existsSync } from "node:fs";
import type { Context } from "@deepseek-ai/cordis";
import { WorkspacePluginScope, getCurrentMountingPluginId, onCordisFiberStatusChange } from "@qianji/kernel";
import type {
  PluginChangedNotification, PluginClientBundleResult, PluginClientError, PluginInfo, PluginInstallParams, PluginSwitchParams,
  PluginMarketInstallParams, PluginMutationResult, PluginTargetMode, WorkspaceTrustChangedNotification, WorkspaceTrustListResult,
} from "@qianji/protocol";
import "@qianji/ui";
import type { BuiltinPluginDefinition } from "./agent-plugins.ts";
import { ClientBundleRegistry, registerPluginsHttpRoute } from "./client-bundles.ts";
import { collectActivePluginSkillRoots, type ActivePluginSkillRoot, type ResolvedCandidate } from "./plugin-candidates.ts";
import { HostConnectorsService } from "@qianji/bot";
import { installPlugin, removeUserPluginFiles, updateInstalledPlugin } from "./plugin-installer.ts";
import { assertCatalogActivation, type PluginActivation } from "./plugin-transaction.ts";
import { installMarketPlugin } from "./plugin-market.ts";
import { type MarketOptions, readMarketCatalog } from "./plugin-market-catalog.ts";
import { installRemotePlugin, previewMarketUpdate } from "./plugin-market-install.ts";
import { preflightTheme, recoverTheme } from "./plugin-market-themes.ts";
import { scanPluginsDirectory } from "./plugin-manifest.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";
import { reconcilePluginFibers } from "./plugin-reconciler.ts";
import { PluginRuntimeState, type ResetPluginDiagnosticOptions } from "./plugin-runtime-state.ts";
import { validateAndWritePluginScopePatch, writePluginConfigPatch, writePluginEnabledPatch } from "./plugin-scopes.ts";
import { inspectWorkspaceTrust, isWorkspaceTrusted, readPluginsStore, resolveWorkspacePluginsDir, setWorkspaceTrust } from "./plugin-store.ts";
import { PluginWatcherController } from "./plugin-watchers.ts";
import { PluginSwitches } from "./plugin-switches.ts";

type SyncParams = { workspace?: string; reason?: PluginChangedNotification["reason"]; forceIds?: ReadonlySet<string> };

export interface PluginManagerOptions {
  dataDir: string;
  version: string;
  builtins?: (activeTrustedWorkspace?: string) => readonly BuiltinPluginDefinition[];
  bundledPluginsDirs?: readonly string[] | (() => readonly string[]);
  extraUserPluginsDirs?: readonly string[];
  hostMode?: PluginTargetMode;
  watchDebounceMs?: number;
  settledHmrGraceMs?: number;
  onChanged?: (notification: PluginChangedNotification) => void;
  onCatalogMutation?: (change: SyncParams) => Promise<unknown>;
  onTrustChanged?: (notification: WorkspaceTrustChangedNotification) => void;
}

export class PluginManager {
  readonly bundles = new ClientBundleRegistry();
  private readonly state = new PluginRuntimeState();
  private readonly switches = new PluginSwitches();
  private readonly watcherController: PluginWatcherController;
  private readonly workspaceScope: WorkspacePluginScope;
  private readonly httpRouteFiber: { dispose(): unknown };
  private readonly offStatusListener: () => void;
  private activeWorkspace?: string;
  private importCounter = 0;
  private syncing = false;
  private statusRefreshTimer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly ctx: Context,
    private readonly options: PluginManagerOptions,
  ) {
    this.state.hostVersion = options.version;
    if (!ctx.get("connectors")) ctx.plugin(HostConnectorsService);
    ctx.get("tools")?.setPluginIdResolver(getCurrentMountingPluginId);
    ctx.inject(["tools"], (tCtx) => {
      tCtx.tools.setPluginIdResolver(getCurrentMountingPluginId);
    });
    this.watcherController = new PluginWatcherController({
      ctx,
      watchDebounceMs: options.watchDebounceMs,
      settledHmrGraceMs: options.settledHmrGraceMs,
      invalidateDir: (dir) => this.bundles.invalidateDir(dir),
      triggerHmrSync: (forceIds) => this.sync({ reason: "hmr", forceIds }),
    });
    this.workspaceScope = new WorkspacePluginScope(ctx);
    this.httpRouteFiber = registerPluginsHttpRoute(
      ctx,
      this.bundles,
      (pluginId, workspace) => this.state.resolveClientTarget(pluginId, workspace),
    );
    this.offStatusListener = onCordisFiberStatusChange(ctx, () => {
      if (this.disposed || this.syncing) return;
      if (this.statusRefreshTimer !== undefined) clearTimeout(this.statusRefreshTimer);
      this.statusRefreshTimer = setTimeout(() => {
        this.statusRefreshTimer = undefined;
        if (this.disposed || this.syncing) return;
        const changedIds = this.state.refreshReadinessSnapshot(this.ctx, this.options.hostMode);
        if (changedIds.length > 0) this.emitChanged("reloaded", changedIds);
      }, 0);
    });
  }

  /** Return the currently active workspace path (if any). */
  get currentWorkspace(): string | undefined {
    return this.activeWorkspace;
  }

  /** Return the currently active workspace path only when it exists and is trusted. */
  get currentTrustedWorkspace(): string | undefined {
    if (this.activeWorkspace === undefined || !existsSync(this.activeWorkspace)) return undefined;
    return isWorkspaceTrusted(this.options.dataDir, this.activeWorkspace) ? this.activeWorkspace : undefined;
  }

  activeSkillRoots(cwd?: string, mode?: PluginTargetMode): ActivePluginSkillRoot[] {
    return collectActivePluginSkillRoots(this.state.latestCandidates, this.state.errors, cwd, this.currentTrustedWorkspace, mode);
  }

  getCandidate(id: string): ResolvedCandidate | undefined {
    return this.state.latestCandidates.find((c) => c.id === id);
  }

  isPluginEnabledForMode(id: string, mode: PluginTargetMode): boolean {
    const cand = this.state.latestCandidates.find((c) => c.id === id);
    if (cand === undefined) return true;
    return cand.enabled && cand.scopes[mode];
  }

  /** Register an additional read-only `bundled-plugins` directory at runtime (e.g. from desktop handshake). */
  addBundledPluginsDir(dir: string): boolean {
    return this.state.addBundledDir(dir);
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private notifyUserWarning(message: string): void {
    this.ctx.get("ui")?.notify(undefined, message, "warning");
  }

  private publicSnapshot(workspace = this.activeWorkspace): PluginInfo[] {
    return workspace !== undefined
      ? this.state.withUntrustedOverlay(this.options.dataDir, this.options.builtins?.(undefined) ?? [], workspace)
      : [...this.state.latestSnapshot];
  }

  private emitChanged(reason: PluginChangedNotification["reason"], changedIds: string[]): void {
    this.options.onChanged?.({ reason, changedIds, plugins: this.publicSnapshot() });
  }

  private async buildMutationResult(id?: string, workspace?: string): Promise<PluginMutationResult> {
    const plugins = await this.list(workspace);
    const plugin = id === undefined ? undefined : plugins.find((entry) => entry.id === id);
    return { ...(plugin === undefined ? {} : { plugin }), plugins };
  }

  private requireTrustedWorkspace(workspace: string): string {
    const ws = canonicalPath(workspace);
    if (!isWorkspaceTrusted(this.options.dataDir, ws)) {
      throw new Error(`Workspace is not trusted: ${ws}`);
    }
    this.activeWorkspace = ws;
    return ws;
  }

  private isProtectedBuiltin(id: string): boolean {
    return (this.options.builtins?.(this.currentTrustedWorkspace) ?? []).some((e) => e.id === id && e.canDisable === false);
  }

  private isPinnedGateway(id: string): boolean {
    return (this.options.builtins?.(this.currentTrustedWorkspace) ?? []).some((e) => e.id === id && e.canDisable === false && e.canOverride !== true);
  }

  private resetForMutation(id?: string, opts?: ResetPluginDiagnosticOptions): void {
    this.watcherController.clearPending(id);
    this.state.resetDiagnostics(id, opts);
  }

  /** Attribute uncaught failures to mounted disk-backed plugins. */
  attributeExternalPluginError(
    reason: unknown,
  ): { pluginId: string; alreadyCircuitBroken: boolean } | undefined {
    if (this.disposed) return undefined;
    const attributed = this.state.attributeExternalError(this.ctx, reason, this.options.hostMode);
    if (attributed === undefined || attributed.alreadyCircuitBroken) return attributed;
    const snapshot = this.publicSnapshot();
    setImmediate(() => {
      if (this.disposed) return;
      this.options.onChanged?.({ reason: "clientError", changedIds: [attributed.pluginId], plugins: snapshot });
    });
    return attributed;
  }

  /** Circuit-break a rogue plugin that triggered an uncaught exception storm without killing the Host. */
  circuitBreakPlugin(pluginId: string, reason: unknown): void {
    if (this.disposed) return;
    this.state.circuitBroken.add(pluginId);
    this.watcherController.clearPending(pluginId);
    void this.enqueue(async () => {
      if (this.disposed) return;
      await this.state.teardownAndCircuitBreak(this.ctx, this.options.dataDir, pluginId, reason, this.options.hostMode);
      this.notifyUserWarning(`插件 ${pluginId} 因高频未捕获异常已被自动熔断隔离`);
      this.emitChanged("toggled", [pluginId]);
    });
  }

  async reportClientError(id: string, err: PluginClientError, workspace?: string): Promise<PluginMutationResult> {
    await this.enqueue(async () => {
      if (this.state.latestCandidates.length === 0 && !this.disposed) {
        await this.syncNow(workspace === undefined ? {} : { workspace });
      }
      const current = this.state.clientEtags.get(id);
      if (err.etag && current && err.etag !== current) return;
      this.state.recordClientError(this.ctx, id, err);
      if (recoverTheme(this.options.dataDir, id)) await this.syncNow({ reason: "toggled", workspace });
      if (this.state.latestCandidates.length > 0) {
        this.state.latestSnapshot = this.state.buildSnapshot(this.ctx, this.state.latestCandidates, this.options.hostMode);
        this.emitChanged("clientError", [id]);
      }
    });
    return this.buildMutationResult(id, workspace);
  }

  async clearClientError(id: string, workspace?: string): Promise<PluginMutationResult> {
    await this.enqueue(async () => {
      this.state.clearLoggedClientErrorKeys(id);
      const removed = this.state.clientErrors.delete(id);
      if (removed && this.state.latestCandidates.length > 0) {
        this.state.latestSnapshot = this.state.buildSnapshot(this.ctx, this.state.latestCandidates, this.options.hostMode);
        this.emitChanged("clientError", [id]);
      }
    });
    return this.buildMutationResult(id, workspace);
  }

  /** Synchronize mounted plugins with disk manifests, `plugins.json`, and `harness.json`. */
  sync(params: SyncParams = {}): Promise<string[]> {
    return this.enqueue(() => this.syncNow(params));
  }

  async list(workspace?: string): Promise<PluginInfo[]> {
    if (workspace !== undefined) {
      if (workspace.trim() === "") {
        if (this.activeWorkspace !== undefined || (this.state.latestSnapshot.length === 0 && !this.disposed)) {
          await this.sync({ workspace: "" });
        }
        return [...this.state.latestSnapshot];
      }
      const normalized = canonicalPath(workspace);
      if (this.activeWorkspace === undefined || pathComparisonKey(this.activeWorkspace) !== pathComparisonKey(normalized)) {
        await this.sync({ workspace: normalized });
      } else {
        return this.enqueue(async () => this.publicSnapshot(normalized));
      }
      return this.publicSnapshot(normalized);
    }
    if (this.state.latestSnapshot.length === 0 && !this.disposed) {
      await this.sync();
    }
    return this.publicSnapshot();
  }

  private switchView() {
    if (this.disposed) throw new Error("插件管理器已关闭");
    return { ctx: this.ctx, options: this.options, state: this.state,
      workspace: this.activeWorkspace, trusted: this.currentTrustedWorkspace };
  }

  planSwitch(params: PluginSwitchParams) {
    return this.enqueue(async () => this.switches.plan(this.switchView(), params));
  }

  async applySwitch(params: PluginSwitchParams & { key: string }): Promise<PluginMutationResult> {
    await this.enqueue(() => this.switches.apply(() => this.switchView(), params, ids => {
      for (const id of ids) this.resetForMutation(id);
      return this.syncNow({ reason: "toggled", forceIds: ids });
    }));
    return this.buildMutationResult(params.changes[0]?.id);
  }

  async setEnabled(id: string, enabled: boolean, options: { workspace?: string; watch?: boolean } = {}): Promise<PluginMutationResult> {
    await this.enqueue(async () => {
      const ws = options.workspace?.trim() ? this.requireTrustedWorkspace(options.workspace) : undefined;
      if (!enabled && this.isProtectedBuiltin(id)) {
        throw new Error(`Plugin "${id}" is required by the host and cannot be disabled`);
      }
      if (!ws && enabled) await preflightTheme(this.options.dataDir, id, this.options.version);
      writePluginEnabledPatch({
        dataDir: this.options.dataDir, id, enabled, workspace: ws, watch: options.watch, hostMode: this.options.hostMode,
      });
      this.resetForMutation(id, { clearError: !enabled, clearClientError: !enabled });
      await this.syncNow({ reason: "toggled", forceIds: new Set([id]), ...(options.workspace === undefined ? {} : { workspace: options.workspace }) });
    });
    return this.buildMutationResult(id, options.workspace);
  }

  async setScope(id: string, mode: PluginTargetMode, modeEnabled: boolean, workspace?: string): Promise<PluginMutationResult> {
    await this.enqueue(async () => {
      if (this.state.latestCandidates.length === 0 && !this.disposed) {
        await this.syncNow(workspace === undefined ? {} : { workspace });
      }
      const normWs = workspace?.trim() ? this.requireTrustedWorkspace(workspace) : undefined;
      if (!normWs && modeEnabled) await preflightTheme(this.options.dataDir, id, this.options.version);
      validateAndWritePluginScopePatch({
        dataDir: this.options.dataDir, id, mode, modeEnabled, workspace: normWs, candidate: this.getCandidate(id),
      });
      this.state.circuitBroken.delete(id);
      await this.syncNow({ reason: "toggled", forceIds: new Set([id]), ...(workspace === undefined ? {} : { workspace }) });
    });
    return this.buildMutationResult(id, workspace);
  }

  async configure(id: string, config: Record<string, unknown>, options: { workspace?: string; watch?: boolean } = {}): Promise<PluginMutationResult> {
    await this.enqueue(async () => {
      const ws = options.workspace?.trim() ? this.requireTrustedWorkspace(options.workspace) : undefined;
      if (ws === undefined && this.isPinnedGateway(id)) {
        throw new Error(`Plugin "${id}" is an essential host transport gateway and cannot be reconfigured`);
      }
      writePluginConfigPatch({
        dataDir: this.options.dataDir, id, config, workspace: ws, watch: options.watch,
      });
      this.resetForMutation(id, { clearCircuitBreak: false, clearError: false, clearClientError: true });
      await this.syncNow({ reason: "configured", forceIds: new Set([id]), ...(options.workspace === undefined ? {} : { workspace: options.workspace }) });
    });
    return this.buildMutationResult(id, options.workspace);
  }

  async reload(id?: string, workspace?: string): Promise<PluginMutationResult> {
    await this.enqueue(async () => {
      if (id !== undefined) {
        const existing = this.state.latestSnapshot.find((entry) => entry.id === id);
        if (existing?.dir !== undefined) this.bundles.invalidateDir(existing.dir);
        this.resetForMutation(id);
        const forceIds = this.isPinnedGateway(id) ? undefined : new Set([id]);
        await this.syncNow({
          reason: "reloaded",
          ...(forceIds === undefined ? {} : { forceIds }),
          ...(workspace === undefined ? {} : { workspace }),
        });
      } else {
        this.bundles.clear();
        this.resetForMutation();
        const reloadableIds = new Set(
          this.state.latestSnapshot.filter((entry) => !this.isPinnedGateway(entry.id)).map((entry) => entry.id),
        );
        await this.syncNow({ reason: "reloaded", forceIds: reloadableIds, ...(workspace === undefined ? {} : { workspace }) });
      }
    });
    return this.buildMutationResult(id, workspace);
  }

  async marketList(workspace?: string) {
    return (await this.marketCatalog({ workspace, cacheOnly: true })).items;
  }

  async marketCatalog(options: MarketOptions = {}) {
    return readMarketCatalog(this.options.dataDir, this.options.version, await this.list(options.workspace), options);
  }
  marketUpdatePreview(params: PluginMarketInstallParams) {
    return previewMarketUpdate(this.options.dataDir, this.options.version, this.publicSnapshot(params.workspace), params);
  }

  private activation(workspace?: string): PluginActivation {
    return async (id, dir, reason) => {
      const forceIds = new Set([id]);
      this.bundles.invalidateDir(dir);
      this.resetForMutation(id, { clearEtag: reason === "removed" || !reason });
      await this.syncNow({ reason: reason ?? "reloaded", forceIds, workspace });
      if (!reason) await this.options.onCatalogMutation?.({ reason: "reloaded", forceIds });
      return this.state.latestSnapshot.find(plugin => plugin.id === id);
    };
  }

  async install(params: PluginInstallParams | PluginMarketInstallParams): Promise<PluginMutationResult> {
    const workspace = "channel" in params ? undefined : params.workspace;
    let installedId = "";
    await this.enqueue(async () => {
      const issue = readPluginsStore(this.options.dataDir).readError;
      if (issue) throw new Error(issue);
      const activate = this.activation(workspace);
      if (!("channel" in params) && (params.sourceId !== undefined || params.revision !== undefined)) {
        installedId = params.id;
        await installRemotePlugin(this.options.dataDir, this.options.version, this.publicSnapshot(workspace), params, activate);
        return;
      }
      const installed = "channel" in params
        ? await installPlugin(this.options.dataDir, params, this.options.version, activate)
        : await installMarketPlugin(this.options.dataDir, params.id, params.version, this.publicSnapshot(workspace), params.updateKey, activate);
      installedId = installed.manifest.id;
    });
    return this.buildMutationResult(installedId, workspace);
  }

  async update(id?: string): Promise<PluginMutationResult> {
    let targetId: string | undefined = id;
    await this.enqueue(async () => {
      const store = readPluginsStore(this.options.dataDir);
      if (store.readError) throw new Error(store.readError);
      const ids = id !== undefined
        ? [id]
        : Object.entries(store.plugins).filter(([, patch]) => patch.origin && patch.origin.channel !== "market").map(([pluginId]) => pluginId);
      // Commit each update independently so a later failure never leaves old code running over new files.
      for (const pluginId of ids) {
        await updateInstalledPlugin(this.options.dataDir, pluginId, this.options.version, this.activation());
        targetId ??= pluginId;
      }
    });
    return this.buildMutationResult(targetId);
  }

  async remove(id: string, workspace?: string): Promise<PluginMutationResult> {
    await this.enqueue(async () => {
      const current = this.state.latestCandidates.find((entry) => entry.id === id) ?? this.state.latestSnapshot.find((entry) => entry.id === id);
      if (current?.tier === "user" && !current.removable) throw new Error("请从安装此插件的主机卸载");
      if (current?.tier === "workspace") throw new Error("工作区插件由项目目录管理");
      await removeUserPluginFiles(this.options.dataDir, id, current?.tier === "user" ? current.dir : undefined, this.activation(workspace));
    });
    return this.buildMutationResult(id, workspace);
  }

  async clientBundle(id: string, options: { workspace?: string; ifNoneMatch?: string } = {}): Promise<PluginClientBundleResult> {
    if (this.state.latestSnapshot.length === 0 && !this.disposed) {
      await this.sync(options.workspace === undefined ? {} : { workspace: options.workspace });
    }
    return this.state.compileClientBundle(this.ctx, this.bundles, id, options);
  }

  workspaceTrustList(workspace?: string): WorkspaceTrustListResult {
    return inspectWorkspaceTrust(this.options.dataDir, workspace);
  }

  async workspaceTrustSet(workspace: string, trusted: boolean): Promise<WorkspaceTrustListResult> {
    const normalized = canonicalPath(workspace);
    await this.enqueue(async () => {
      const trustedList = setWorkspaceTrust(this.options.dataDir, normalized, trusted);
      this.activeWorkspace = normalized;
      this.options.onTrustChanged?.({ workspace: normalized, trusted, trustedList });
      const scanned = scanPluginsDirectory(resolveWorkspacePluginsDir(normalized), "workspace", normalized);
      await this.syncNow({ workspace: normalized, reason: "trust", forceIds: new Set(scanned.manifests.map((item) => item.id)) });
    });
    return inspectWorkspaceTrust(this.options.dataDir, normalized);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.offStatusListener();
    if (this.statusRefreshTimer !== undefined) {
      clearTimeout(this.statusRefreshTimer);
      this.statusRefreshTimer = undefined;
    }
    this.watcherController.dispose();
    await this.enqueue(async () => {
      await this.state.disposeAllFibers();
      await this.workspaceScope.dispose();
      await this.httpRouteFiber.dispose();
      this.bundles.clear();
    });
  }

  private async syncNow(params: SyncParams): Promise<string[]> {
    if (this.disposed) return [];
    this.syncing = true;
    try {
      if (params.workspace !== undefined) {
        this.activeWorkspace = params.workspace.trim() === "" ? undefined : canonicalPath(params.workspace);
      }
      const activeTrustedWs = this.currentTrustedWorkspace;
      const { candidates, changed } = await reconcilePluginFibers({
        ctx: this.ctx,
        dataDir: this.options.dataDir,
        version: this.options.version,
        builtins: this.options.builtins?.(activeTrustedWs) ?? [],
        bundledPluginsDirs: this.state.resolveBundledDirs(this.options.bundledPluginsDirs),
        ...(this.options.extraUserPluginsDirs === undefined ? {} : { extraUserPluginsDirs: this.options.extraUserPluginsDirs }),
        ...(this.options.hostMode === undefined ? {} : { hostMode: this.options.hostMode }),
        ...(activeTrustedWs === undefined ? {} : { trustedWorkspace: activeTrustedWs }),
        ...(params.forceIds === undefined ? {} : { forceIds: params.forceIds }),
        bundles: this.bundles,
        workspaceScope: this.workspaceScope,
        state: this.state,
        nextImportTag: () => `${Date.now()}-${++this.importCounter}`,
        notifyUserWarning: (msg) => this.notifyUserWarning(msg),
      });

      this.state.latestCandidates = candidates;
      this.state.latestSnapshot = this.state.buildSnapshot(this.ctx, candidates, this.options.hostMode);
      this.watcherController.reconcile(candidates);
      if (params.reason === "installed" || params.reason === "updated") assertCatalogActivation(this.state.latestSnapshot, params.forceIds);
      if (params.reason === "installed" || params.reason === "updated" || params.reason === "removed")
        await this.options.onCatalogMutation?.({ reason: params.reason, forceIds: params.forceIds });
      if (params.reason !== undefined && (changed.length > 0 || params.reason === "trust" || params.reason === "toggled" || params.reason === "configured")) {
        this.emitChanged(params.reason, changed.length > 0 ? changed : [...(params.forceIds ?? [])]);
      }
      if (params.reason !== undefined && (changed.length > 0 || params.reason === "trust" || params.reason === "toggled" || params.reason === "reloaded")) {
        this.ctx.get("commands")?.notifyChanged("plugins-skills");
      }
      return changed;
    } finally {
      this.syncing = false;
    }
  }
}
