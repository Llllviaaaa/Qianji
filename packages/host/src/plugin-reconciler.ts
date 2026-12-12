/**
 * Multi-phase Cordis fiber reconciliation and HMR rollback engine for
 * built-in, user, and trusted-workspace plugins (ADR 0016).
 */
import type { Context, Plugin } from "@deepseek-ai/cordis";
import {
  type WorkspacePluginScope,
  extractPluginDependencyMeta,
  reverseTopologicalOrder,
  topologicalSortPlugins,
} from "@qianji/kernel";
import { errorMessage, redactSensitiveText, type PluginTargetMode } from "@qianji/protocol";
import type { BuiltinPluginDefinition } from "./agent-plugins.ts";
import type { ClientBundleRegistry } from "./client-bundles.ts";
import { connectorProcessPlugin } from "./connector-process.ts";
import { importExternalModule, installHostModuleBridge } from "./plugin-bridge.ts";
import { resolveCandidates, type ResolvedCandidate } from "./plugin-candidates.ts";
import { pathComparisonKey } from "./plugin-paths.ts";
import type { MountedFiber, PluginRuntimeState } from "./plugin-runtime-state.ts";
import { runWithPluginId } from "@qianji/kernel";
import { errorDetailWithStack, flushImmediate, resolveCordisPluginExport, signatureOf } from "./plugin-util.ts";

function missingCard(): never { throw new Error("连接器进程缺少声明"); }

interface PreparedCandidate {
  candidate: ResolvedCandidate;
  sourceKey: string;
  signature: string;
  needsMount: boolean;
  skippedDueToError: boolean;
  pluginToMount?: Plugin;
  clientEtag?: string;
}

export interface ReconcilePluginsInput {
  ctx: Context;
  dataDir: string;
  version: string;
  builtins: readonly BuiltinPluginDefinition[];
  bundledPluginsDirs: readonly string[];
  extraUserPluginsDirs?: readonly string[];
  hostMode?: PluginTargetMode;
  trustedWorkspace?: string;
  forceIds?: ReadonlySet<string>;
  bundles: ClientBundleRegistry;
  workspaceScope: WorkspacePluginScope;
  state: PluginRuntimeState;
  nextImportTag: () => string;
  notifyUserWarning: (message: string) => void;
}

function resolveRollbackFiber(
  ctx: Context,
  candidate: ResolvedCandidate,
  previous: MountedFiber | undefined,
  replacedMounted: ReadonlyMap<string, MountedFiber>,
): MountedFiber | undefined {
  const existing = previous ?? replacedMounted.get(candidate.id);
  if (existing?.plugin !== undefined) return existing;
  const fb = candidate.fallbackBuiltin;
  if (fb === undefined) return undefined;
  return {
    id: candidate.id,
    tier: "builtin",
    sourceKey: "builtin:builtin:::",
    signature: signatureOf(fb.config),
    plugin: fb.plugin,
    config: fb.config,
    ctx,
    inject: fb.inject,
    provides: fb.provides,
  };
}

async function tryRestoreRollback(
  input: Pick<ReconcilePluginsInput, "ctx" | "state" | "notifyUserWarning">,
  candidate: ResolvedCandidate,
  rollback: MountedFiber | undefined,
  detail: string,
  msg: string,
  changed: string[],
): Promise<boolean> {
  if (candidate.tier === "builtin" || rollback?.plugin === undefined) return false;
  try {
    const restored = rollback.ctx.plugin(rollback.plugin, rollback.config);
    await restored;
    input.state.mounted.set(candidate.id, { ...rollback, fiber: restored });
    input.state.errors.set(candidate.id, `HMR reload failed (rolled back): ${detail}`);
    input.ctx.logger("plugins").error("plugin=%s failed, restored previous fiber: %s", candidate.id, detail);
    input.notifyUserWarning(`插件 ${candidate.name} 热重载失败（已回滚旧版本）：${msg}`);
    if (!changed.includes(candidate.id)) changed.push(candidate.id);
    return true;
  } catch (restoreError) {
    input.ctx.logger("plugins").error("plugin=%s rollback failed: %s", candidate.id, errorDetailWithStack(restoreError));
    return false;
  }
}

async function unmountStaleFibers(
  input: Pick<ReconcilePluginsInput, "state" | "workspaceScope">,
  candidates: readonly ResolvedCandidate[],
  activeWsKey: string | undefined,
  changed: string[],
): Promise<Map<string, MountedFiber>> {
  const candidateById = new Map(candidates.map((c) => [c.id, c]));
  const toUnmount: MountedFiber[] = [];
  const replacedMounted = new Map<string, MountedFiber>();

  for (const mounted of input.state.mounted.values()) {
    const target = candidateById.get(mounted.id);
    const stillWanted = target !== undefined
      && target.enabled
      && target.manifestError === undefined
      && target.tier === mounted.tier
      && (mounted.tier !== "workspace" || mounted.workspaceKey === activeWsKey);
    if (!stillWanted) {
      toUnmount.push(mounted);
      if (target !== undefined && target.enabled && target.tier !== mounted.tier) {
        replacedMounted.set(mounted.id, mounted);
      }
    }
  }

  for (const mounted of reverseTopologicalOrder(toUnmount)) {
    await mounted.fiber?.dispose();
    input.state.mounted.delete(mounted.id);
    input.state.clientEtags.delete(mounted.id);
    input.state.clientErrors.delete(mounted.id);
    changed.push(mounted.id);
  }

  const currentScopeWs = input.workspaceScope.activeWorkspacePath;
  if (currentScopeWs !== undefined && (activeWsKey === undefined || pathComparisonKey(currentScopeWs) !== activeWsKey)) {
    await input.workspaceScope.dispose();
  }

  return replacedMounted;
}

async function prepareCandidate(
  input: ReconcilePluginsInput,
  candidate: ResolvedCandidate,
  replacedMounted: ReadonlyMap<string, MountedFiber>,
  changed: string[],
): Promise<PreparedCandidate | undefined> {
  if (candidate.versionError && candidate.enabled) {
    // The old host Fiber may keep serving after a failed HMR, but never publish
    // client code from the incompatible directory, even for a protected override.
    candidate.hasClient = false;
    input.state.clientEtags.delete(candidate.id);
    const current = input.state.mounted.get(candidate.id);
    if (current) {
      candidate.inject = current.inject;
      candidate.provides = current.provides;
      input.state.errors.set(candidate.id, candidate.versionError + " 已保留原有 Host 服务。");
    } else candidate.manifestError = candidate.versionError;
    if (!changed.includes(candidate.id)) changed.push(candidate.id);
    if (current) return undefined;
  }
  if (candidate.manifestError !== undefined) {
    const rollback = !candidate.canDisable ? resolveRollbackFiber(input.ctx, candidate, undefined, replacedMounted) : undefined;
    const restored = await tryRestoreRollback(
      input,
      candidate,
      rollback,
      candidate.manifestError,
      redactSensitiveText(candidate.manifestError),
      changed,
    );
    if (!restored) input.state.errors.set(candidate.id, candidate.manifestError);
    return undefined;
  }
  if (!candidate.enabled) return undefined;

  const sourceKey = `${candidate.tier}:${candidate.dir ?? "builtin"}:${candidate.hostEntry ?? ""}:${candidate.clientEntry ?? ""}:${candidate.skillsDir ?? ""}`;
  const sig = signatureOf(candidate.connectorProcess ? [candidate.connectorProcess, candidate.connectors, candidate.version, candidate.effectiveConfig] : candidate.effectiveConfig);
  const pinnedGateway = candidate.tier === "builtin" && !candidate.canDisable && !candidate.canOverride;
  const recovered = input.state.latestCandidates.some(item => item.id === candidate.id && item.versionError);
  const force = !pinnedGateway && (input.forceIds?.has(candidate.id) === true || recovered);
  if (input.state.circuitBroken.has(candidate.id) && !force) return undefined;
  if (force) input.state.circuitBroken.delete(candidate.id);
  const current = input.state.mounted.get(candidate.id);

  if (current !== undefined && (pinnedGateway || (!force && current.sourceKey === sourceKey && current.signature === sig))) {
    candidate.inject = current.inject;
    candidate.provides = current.provides;
    return { candidate, sourceKey, signature: sig, needsMount: false, skippedDueToError: false };
  }

  if (candidate.builtinPlugin !== undefined || (candidate.tier === "builtin" && candidate.dir === undefined)) {
    return {
      candidate,
      sourceKey,
      signature: sig,
      needsMount: true,
      skippedDueToError: false,
      ...(candidate.builtinPlugin === undefined ? {} : { pluginToMount: candidate.builtinPlugin }),
    };
  }

  let clientEtag: string | undefined;
  if (candidate.clientEntry !== undefined && candidate.dir !== undefined) {
    try {
      clientEtag = (await input.bundles.compile(candidate.id, candidate.dir, candidate.clientEntry)).etag;
    } catch (error) {
      const msg = redactSensitiveText(errorMessage(error));
      const detail = errorDetailWithStack(error);
      if (current !== undefined && force) {
        input.state.errors.set(candidate.id, `Client bundle error (kept previous state): ${detail}`);
        input.ctx.logger("plugins").error("plugin=%s client bundle compile failed (kept previous state): %s", candidate.id, detail);
        input.notifyUserWarning(`插件 ${candidate.name} 前端热更新失败：${msg}`);
        changed.push(candidate.id);
        candidate.inject = current.inject;
        candidate.provides = current.provides;
        return { candidate, sourceKey, signature: sig, needsMount: false, skippedDueToError: true };
      }
      if (current !== undefined) {
        await current.fiber?.dispose();
        input.state.mounted.delete(candidate.id);
      }
      const rollback = resolveRollbackFiber(input.ctx, candidate, undefined, replacedMounted);
      if (!(await tryRestoreRollback(input, candidate, rollback, detail, msg, changed))) {
        input.state.errors.set(candidate.id, detail);
        input.ctx.logger("plugins").error("plugin=%s client bundle compile failed: %s", candidate.id, detail);
        input.notifyUserWarning(`插件 ${candidate.name} 前端编译失败：${msg}`);
        changed.push(candidate.id);
      }
      return { candidate, sourceKey, signature: sig, needsMount: false, skippedDueToError: true };
    }
  }

  if (!candidate.hasHost || candidate.hostEntry === undefined) {
    return {
      candidate,
      sourceKey,
      signature: sig,
      needsMount: true,
      skippedDueToError: false,
      ...(clientEtag === undefined ? {} : { clientEtag }),
    };
  }

  let nextPlugin: Plugin;
  try {
    const mod = candidate.connectorProcess
      ? connectorProcessPlugin(candidate.id, candidate.hostEntry, candidate.connectorProcess, candidate.connectors?.[0] ?? missingCard())
      : await importExternalModule(candidate.hostEntry, input.nextImportTag(), candidate.dir);
    nextPlugin = resolveCordisPluginExport(mod, candidate.id, candidate.inject);
    const depMeta = extractPluginDependencyMeta(mod, { inject: candidate.inject, provides: candidate.provides });
    candidate.inject = depMeta.inject;
    candidate.provides = depMeta.provides;
  } catch (error) {
    const msg = redactSensitiveText(errorMessage(error));
    const detail = errorDetailWithStack(error);
    if (current !== undefined && current.plugin !== undefined) {
      input.state.errors.set(candidate.id, `HMR reload failed (rolled back): ${detail}`);
      input.ctx.logger("plugins").error("plugin=%s reload import failed, keeping previous fiber: %s", candidate.id, detail);
      input.notifyUserWarning(`插件 ${candidate.name} 热重载失败（已回滚旧版本）：${msg}`);
      changed.push(candidate.id);
      candidate.inject = current.inject;
      candidate.provides = current.provides;
      return { candidate, sourceKey, signature: sig, needsMount: false, skippedDueToError: true };
    }
    if (current !== undefined) {
      await current.fiber?.dispose();
      input.state.mounted.delete(candidate.id);
    }
    const rollback = resolveRollbackFiber(input.ctx, candidate, undefined, replacedMounted);
    if (!(await tryRestoreRollback(input, candidate, rollback, detail, msg, changed))) {
      input.state.errors.set(candidate.id, detail);
      input.ctx.logger("plugins").error("plugin=%s import failed: %s", candidate.id, detail);
      input.notifyUserWarning(`插件 ${candidate.name} 加载失败：${msg}`);
      changed.push(candidate.id);
    }
    return { candidate, sourceKey, signature: sig, needsMount: false, skippedDueToError: true };
  }

  return {
    candidate,
    sourceKey,
    signature: sig,
    needsMount: true,
    skippedDueToError: false,
    pluginToMount: nextPlugin,
    ...(clientEtag === undefined ? {} : { clientEtag }),
  };
}

async function mountPreparedFibers(
  input: ReconcilePluginsInput,
  preparedList: readonly PreparedCandidate[],
  replacedMounted: ReadonlyMap<string, MountedFiber>,
  changed: string[],
): Promise<void> {
  const preparedById = new Map(preparedList.map((item) => [item.candidate.id, item]));
  const { ordered, cycles } = topologicalSortPlugins(preparedList.map((item) => item.candidate));
  for (const cycle of cycles) {
    input.ctx.logger("plugins").warn("plugin dependency cycle detected: %s", cycle.join(" -> "));
  }

  for (const orderedCandidate of ordered) {
    const prepared = preparedById.get(orderedCandidate.id);
    if (prepared === undefined || !prepared.needsMount || prepared.skippedDueToError) continue;

    const { candidate, sourceKey, signature: sig, pluginToMount, clientEtag } = prepared;
    const previous = input.state.mounted.get(candidate.id);
    const targetCtx = candidate.tier === "workspace" && candidate.workspace !== undefined && candidate.workspaceKey !== undefined
      ? await input.workspaceScope.ensure(candidate.workspaceKey, candidate.workspace)
      : input.ctx;

    if (!candidate.hasHost || pluginToMount === undefined) {
      if (previous !== undefined) await previous.fiber?.dispose();
      input.state.mounted.set(candidate.id, {
        id: candidate.id,
        tier: candidate.tier,
        ...(candidate.workspaceKey === undefined ? {} : { workspaceKey: candidate.workspaceKey }),
        sourceKey,
        signature: sig,
        config: candidate.effectiveConfig,
        ctx: targetCtx,
        inject: candidate.inject,
        provides: candidate.provides,
      });
      if (clientEtag !== undefined) input.state.updateClientEtag(candidate.id, clientEtag);
      input.state.errors.delete(candidate.id);
      if (!changed.includes(candidate.id)) changed.push(candidate.id);
      continue;
    }

    if (previous !== undefined) {
      await previous.fiber?.dispose();
      input.state.mounted.delete(candidate.id);
    }

    let nextFiber: { dispose(): unknown } | undefined;
    try {
      nextFiber = runWithPluginId(candidate.id, () =>
        targetCtx.plugin(pluginToMount, candidate.effectiveConfig),
      );
      await nextFiber;
      if (candidate.overridesBuiltin) {
        input.builtins.find((entry) => entry.id === candidate.id)?.validateOverride?.(input.ctx);
      }
      input.state.mounted.set(candidate.id, {
        id: candidate.id,
        tier: candidate.tier,
        ...(candidate.workspaceKey === undefined ? {} : { workspaceKey: candidate.workspaceKey }),
        sourceKey,
        signature: sig,
        plugin: pluginToMount,
        config: candidate.effectiveConfig,
        fiber: nextFiber,
        ctx: targetCtx,
        inject: candidate.inject,
        provides: candidate.provides,
      });
      if (clientEtag !== undefined) input.state.updateClientEtag(candidate.id, clientEtag);
      input.state.errors.delete(candidate.id);
      if (!changed.includes(candidate.id)) changed.push(candidate.id);
    } catch (error) {
      const msg = redactSensitiveText(errorMessage(error));
      const detail = errorDetailWithStack(error);
      await nextFiber?.dispose();
      const rollback = resolveRollbackFiber(input.ctx, candidate, previous, replacedMounted);
      if (await tryRestoreRollback(input, candidate, rollback, detail, msg, changed)) {
        continue;
      }
      input.state.errors.set(candidate.id, detail);
      input.ctx.logger("plugins").error("plugin=%s apply failed: %s", candidate.id, detail);
      if (candidate.tier !== "builtin") input.notifyUserWarning(`插件 ${candidate.name} 启动失败：${msg}`);
      if (!changed.includes(candidate.id)) changed.push(candidate.id);
    }
  }
}

export async function reconcilePluginFibers(
  input: ReconcilePluginsInput,
): Promise<{ candidates: ResolvedCandidate[]; changed: string[] }> {
  const activeWsKey = input.trustedWorkspace !== undefined ? pathComparisonKey(input.trustedWorkspace) : undefined;
  const candidates = resolveCandidates({
    dataDir: input.dataDir,
    version: input.version,
    builtins: input.builtins,
    bundledPluginsDirs: input.bundledPluginsDirs,
    ...(input.extraUserPluginsDirs === undefined ? {} : { extraUserPluginsDirs: input.extraUserPluginsDirs }),
    ...(input.hostMode === undefined ? {} : { hostMode: input.hostMode }),
    ...(input.trustedWorkspace === undefined ? {} : { trustedWorkspace: input.trustedWorkspace }),
    warn: (format, ...args) => input.ctx.logger("plugins").warn(format, ...args),
  });

  for (const builtin of input.builtins) {
    if (!builtin.validateOverride) continue;
    const candidate = candidates.find((c) => c.id === builtin.id && c.overridesBuiltin);
    if (candidate && (!candidate.hasHost || !candidate.scopes[input.hostMode ?? "agent"])) {
      candidate.manifestError ??= "Required Host provider cannot be replaced by a client-only or wrong-mode plugin";
    }
  }
  const changed: string[] = [];
  const replacedMounted = await unmountStaleFibers(input, candidates, activeWsKey, changed);

  const externalNeeded = candidates.some(
    (c) => c.enabled && !c.versionError && c.builtinPlugin === undefined && c.hasHost && c.hostEntry !== undefined,
  );
  if (externalNeeded) await installHostModuleBridge();

  const preparedList: PreparedCandidate[] = [];
  for (const candidate of candidates) {
    const prepared = await prepareCandidate(input, candidate, replacedMounted, changed);
    if (prepared !== undefined) preparedList.push(prepared);
  }

  await mountPreparedFibers(input, preparedList, replacedMounted, changed);

  // Let Cordis settle cross-fiber `inject` activations/suspensions before inspecting `FiberState`.
  await flushImmediate();

  return { candidates, changed };
}
