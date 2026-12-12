/**
 * Live plugin runtime state, Cordis fiber readiness snapshot projection,
 * fault attribution / circuit-breaking, and client-bundle target compilation.
 */
import { existsSync } from "node:fs";
import type { Context, Plugin } from "@deepseek-ai/cordis";
import { inspectCordisFiber, reverseTopologicalOrder } from "@qianji/kernel";
import {
  redactSensitiveText,
  type PluginClientBundleResult,
  type PluginClientError,
  type PluginInfo,
  type PluginStatus,
  type PluginTargetMode,
  type PluginTier,
} from "@qianji/protocol";
import type { BuiltinPluginDefinition } from "./agent-plugins.ts";
import { listConnectorsForPlugin } from "@qianji/bot";
import type { ClientBundleRegistry, ClientRouteTarget } from "./client-bundles.ts";
import type { ResolvedCandidate } from "./plugin-candidates.ts";
import { ObservedDependencies, resolvePluginDependencies } from "./plugin-dependencies.ts";
import { readPluginManifest } from "./plugin-manifest.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";
import { buildUntrustedWorkspaceOverlay, matchPluginIdFromErrorStack } from "./plugin-scopes.ts";
import { updatePluginsStore, workspacePluginKey } from "./plugin-store.ts";
import { errorDetailWithStack } from "./plugin-util.ts";

export interface MountedFiber {
  id: string;
  tier: PluginTier;
  workspaceKey?: string;
  sourceKey: string;
  signature: string;
  plugin?: Plugin;
  config: unknown;
  fiber?: { dispose(): unknown };
  ctx: Context;
  inject: string[];
  provides: string[];
}

export interface ResetPluginDiagnosticOptions {
  clearCircuitBreak?: boolean;
  clearError?: boolean;
  clearClientError?: boolean;
  clearEtag?: boolean;
}

export class PluginRuntimeState {
  hostVersion?: string;
  readonly dependencies = new ObservedDependencies();
  readonly mounted = new Map<string, MountedFiber>();
  readonly errors = new Map<string, string>();
  readonly circuitBroken = new Set<string>();
  readonly clientErrors = new Map<string, PluginClientError>();
  readonly loggedClientErrorKeys = new Set<string>();
  readonly clientEtags = new Map<string, string>();
  private readonly extraBundledDirs = new Set<string>();
  latestCandidates: ResolvedCandidate[] = [];
  latestSnapshot: PluginInfo[] = [];

  addBundledDir(dir: string): boolean {
    if (dir.trim() === "" || !existsSync(dir)) return false;
    const normalized = canonicalPath(dir);
    const key = pathComparisonKey(normalized);
    for (const existing of this.extraBundledDirs) {
      if (pathComparisonKey(existing) === key) return false;
    }
    this.extraBundledDirs.add(normalized);
    return true;
  }

  resolveBundledDirs(configured?: readonly string[] | (() => readonly string[])): string[] {
    const raw = typeof configured === "function" ? configured() : (configured ?? []);
    const seen = new Set<string>();
    const dirs: string[] = [];
    for (const entry of [...raw, ...this.extraBundledDirs]) {
      if (entry.trim() === "" || !existsSync(entry)) continue;
      const normalized = canonicalPath(entry);
      const key = pathComparisonKey(normalized);
      if (seen.has(key)) continue;
      seen.add(key);
      dirs.push(normalized);
    }
    return dirs;
  }

  clearLoggedClientErrorKeys(id?: string): void {
    if (id === undefined) {
      this.loggedClientErrorKeys.clear();
      return;
    }
    for (const key of [...this.loggedClientErrorKeys]) {
      if (key.startsWith(`${id}\0`)) this.loggedClientErrorKeys.delete(key);
    }
  }

  resetDiagnostics(id?: string, opts: ResetPluginDiagnosticOptions = {}): void {
    const clearCircuitBreak = opts.clearCircuitBreak ?? true;
    const clearError = opts.clearError ?? true;
    const clearClientError = opts.clearClientError ?? true;
    const clearEtag = opts.clearEtag ?? false;
    if (id === undefined) {
      if (clearCircuitBreak) this.circuitBroken.clear();
      if (clearError) this.errors.clear();
      if (clearClientError) {
        this.clientErrors.clear();
        this.clearLoggedClientErrorKeys();
      }
      if (clearEtag) this.clientEtags.clear();
      return;
    }
    if (clearCircuitBreak) this.circuitBroken.delete(id);
    if (clearError) this.errors.delete(id);
    if (clearClientError) {
      this.clientErrors.delete(id);
      this.clearLoggedClientErrorKeys(id);
    }
    if (clearEtag) this.clientEtags.delete(id);
  }

  recordClientError(ctx: Context, id: string, err: PluginClientError): void {
    const dedupeKey = `${id}\0${err.phase}\0${err.etag ?? ""}\0${err.message}`;
    if (!this.loggedClientErrorKeys.has(dedupeKey)) {
      if (this.loggedClientErrorKeys.size >= 500) {
        this.loggedClientErrorKeys.clear();
      }
      this.loggedClientErrorKeys.add(dedupeKey);
      const cleanMessage = redactSensitiveText(err.message);
      const cleanStack = err.stack !== undefined && err.stack.trim() !== ""
        ? `\n${redactSensitiveText(err.stack.trim())}`
        : "";
      ctx.logger("plugins").error("[client:%s] plugin=%s: %s%s", err.phase, id, cleanMessage, cleanStack);
    }
    this.clientErrors.set(id, err);
  }

  updateClientEtag(id: string, etag: string): void {
    if (this.clientEtags.get(id) !== etag) {
      this.clientErrors.delete(id);
      this.clearLoggedClientErrorKeys(id);
    }
    this.clientEtags.set(id, etag);
  }

  resolveClientTarget(pluginId: string, workspace?: string): ClientRouteTarget | undefined {
    const info = this.latestSnapshot.find((entry) =>
      entry.id === pluginId
      && entry.enabled
      && entry.status === "active"
      && entry.hasClient
      && entry.dir !== undefined
      && (workspace === undefined || entry.workspace === undefined || pathComparisonKey(entry.workspace) === pathComparisonKey(workspace)),
    );
    if (info === undefined || info.dir === undefined) return undefined;
    try {
      const manifest = readPluginManifest(info.dir, info.tier, info.workspace, this.hostVersion);
      if (manifest.clientEntry === undefined) return undefined;
      return {
        id: manifest.id,
        dir: manifest.dir,
        clientEntry: manifest.clientEntry,
        ...(manifest.assetsDir === undefined ? {} : { assetsDir: manifest.assetsDir }),
      };
    } catch {
      return undefined;
    }
  }

  async compileClientBundle(
    ctx: Context,
    bundles: ClientBundleRegistry,
    id: string,
    options: { workspace?: string; ifNoneMatch?: string } = {},
  ): Promise<PluginClientBundleResult> {
    const target = this.resolveClientTarget(id, options.workspace);
    if (target === undefined || target.clientEntry === undefined) {
      throw new Error(`No active client bundle for plugin "${id}"`);
    }
    let compiled: { etag: string; code: string };
    try {
      compiled = await bundles.compile(target.id, target.dir, target.clientEntry);
    } catch (error) {
      ctx.logger("plugins").error("plugin=%s client bundle compile failed: %s", target.id, errorDetailWithStack(error));
      throw error;
    }
    if (options.ifNoneMatch !== undefined && options.ifNoneMatch === compiled.etag) {
      return { notModified: true, etag: compiled.etag };
    }
    return { notModified: false, etag: compiled.etag, code: compiled.code };
  }

  attributeExternalError(
    ctx: Context,
    reason: unknown,
    hostMode?: PluginTargetMode,
  ): { pluginId: string; alreadyCircuitBroken: boolean } | undefined {
    if (this.latestCandidates.length === 0) return undefined;
    const pluginId = matchPluginIdFromErrorStack(reason, this.latestCandidates);
    if (pluginId === undefined) return undefined;
    if (this.circuitBroken.has(pluginId)) {
      return { pluginId, alreadyCircuitBroken: true };
    }
    this.errors.set(pluginId, `Unhandled async error: ${errorDetailWithStack(reason)}`);
    this.latestSnapshot = this.buildSnapshot(ctx, this.latestCandidates, hostMode);
    return { pluginId, alreadyCircuitBroken: false };
  }

  async teardownAndCircuitBreak(
    ctx: Context,
    dataDir: string,
    pluginId: string,
    reason: unknown,
    hostMode?: PluginTargetMode,
  ): Promise<void> {
    const mounted = this.mounted.get(pluginId);
    if (mounted !== undefined) {
      try {
        await mounted.fiber?.dispose();
      } catch {
        // Best-effort teardown of rogue plugin fiber.
      }
      this.mounted.delete(pluginId);
    }
    const candidate = this.latestCandidates.find((entry) => entry.id === pluginId);
    if (candidate !== undefined && candidate.canDisable) {
      candidate.enabled = false;
      if (candidate.tier === "workspace" && candidate.workspace !== undefined) {
        const wsKey = workspacePluginKey(candidate.workspace, pluginId);
        updatePluginsStore(dataDir, (draft) => {
          (draft.workspacePlugins[wsKey] ??= {}).enabled = false;
        });
      } else {
        updatePluginsStore(dataDir, (draft) => {
          (draft.plugins[pluginId] ??= {}).enabled = false;
        });
      }
    }
    this.errors.set(pluginId, `Circuit-broken after uncaught exception storm: ${errorDetailWithStack(reason)}`);
    this.latestSnapshot = this.buildSnapshot(ctx, this.latestCandidates, hostMode);
  }

  refreshReadinessSnapshot(ctx: Context, hostMode?: PluginTargetMode): string[] {
    if (this.latestCandidates.length === 0) return [];
    const prevById = new Map(
      this.latestSnapshot.map((item) => [item.id, `${item.status}:${(item.missingInject ?? []).join(",")}`]),
    );
    const nextSnapshot = this.buildSnapshot(ctx, this.latestCandidates, hostMode);
    const changedIds = nextSnapshot
      .filter((item) => prevById.get(item.id) !== `${item.status}:${(item.missingInject ?? []).join(",")}`)
      .map((item) => item.id);
    if (changedIds.length > 0) {
      this.latestSnapshot = nextSnapshot;
    }
    return changedIds;
  }

  withUntrustedOverlay(
    dataDir: string,
    baseBuiltins: readonly BuiltinPluginDefinition[],
    workspacePath: string,
  ): PluginInfo[] {
    const builtins = new Set([
      ...baseBuiltins.map((item) => item.id),
      ...this.latestCandidates.filter((item) => item.tier === "builtin").map((item) => item.id),
    ]);
    return buildUntrustedWorkspaceOverlay(this.latestSnapshot, workspacePath, dataDir, builtins);
  }

  buildSnapshot(
    ctx: Context,
    candidates: readonly ResolvedCandidate[],
    hostMode?: PluginTargetMode,
  ): PluginInfo[] {
    const connectorsSvc = ctx.get("connectors");
    const clientRoutePrefix = hostMode === "bot" ? "/bot-plugins" : "/plugins";
    const plugins = candidates.map((candidate): PluginInfo => {
      const err = this.errors.get(candidate.id);
      const clientErr = candidate.enabled ? this.clientErrors.get(candidate.id) : undefined;
      const mounted = this.mounted.get(candidate.id);
      const mergedConnectors = listConnectorsForPlugin(
        candidate.id,
        candidate.name,
        candidate.connectors,
        connectorsSvc,
      );
      let status: PluginStatus;
      let missingInject: string[] | undefined;

      if (!candidate.enabled) {
        status = "disabled";
      } else if (mounted === undefined || err?.startsWith("Unhandled async error:")) {
        status = "errored";
      } else if (!candidate.hasHost || mounted.fiber === undefined) {
        status = "active";
      } else {
        const readiness = inspectCordisFiber(mounted.ctx, mounted.fiber, mounted.inject);
        if (readiness.status === "active") {
          status = "active";
        } else if (readiness.status === "pending") {
          status = "pending";
          if (readiness.missingInject.length > 0) {
            missingInject = readiness.missingInject;
          }
        } else {
          status = "errored";
        }
      }

      const clientEtag = this.clientEtags.get(candidate.id);
      const clientPath = candidate.hasClient && candidate.clientEntry !== undefined
        ? `${clientRoutePrefix}/${encodeURIComponent(candidate.id)}/client.js`
        : undefined;
      return {
        id: candidate.id,
        name: candidate.name,
        version: candidate.version,
        ...(candidate.description === undefined ? {} : { description: candidate.description }),
        tier: mounted?.tier ?? candidate.tier,
        status,
        enabled: candidate.enabled,
        ...(candidate.canDisable ? {} : { canDisable: false }),
        overridesBuiltin: mounted !== undefined ? (mounted.tier !== "builtin" && candidate.overridesBuiltin) : candidate.overridesBuiltin,
        removable: candidate.removable,
        hasHost: candidate.hasHost,
        hasClient: candidate.hasClient,
        ...(candidate.hasSkills ? { hasSkills: true } : {}),
        ...(clientPath === undefined ? {} : { clientPath }),
        ...(clientEtag === undefined ? {} : { clientEtag }),
        ...(candidate.dir === undefined ? {} : { dir: candidate.dir }),
        ...(candidate.workspace === undefined ? {} : { workspace: candidate.workspace }),
        watch: candidate.watch,
        ...(candidate.origin === undefined ? {} : { origin: candidate.origin }),
        ...(candidate.tier === "builtin" && candidate.bundledListing ? { bundledListing: candidate.bundledListing } : {}),
        ...(candidate.publicConfig === undefined ? {} : { config: candidate.publicConfig }),
        ...(candidate.configSchema === undefined ? {} : { configSchema: candidate.configSchema }),
        ...(candidate.inject.length > 0 ? { inject: [...candidate.inject] } : {}),
        ...(candidate.provides.length > 0 ? { provides: [...candidate.provides] } : {}),
        ...(missingInject === undefined ? {} : { missingInject }),
        ...(err === undefined ? {} : { error: err }),
        ...(clientErr === undefined ? {} : { clientError: clientErr }),
        targets: [...candidate.targets],
        scopes: { ...candidate.scopes },
        ...(mergedConnectors.length > 0 ? { connectors: mergedConnectors } : {}),
      };
    });
    this.dependencies.observe(candidates, this.mounted, this.errors);
    this.dependencies.restore(plugins, candidates);
    resolvePluginDependencies(ctx, plugins, hostMode ?? "agent", candidates);
    return plugins;
  }

  async disposeAllFibers(): Promise<void> {
    for (const mounted of reverseTopologicalOrder([...this.mounted.values()])) {
      await mounted.fiber?.dispose();
    }
    this.mounted.clear();
    this.clientErrors.clear();
    this.clearLoggedClientErrorKeys();
    this.latestCandidates = [];
    this.latestSnapshot = [];
  }
}
