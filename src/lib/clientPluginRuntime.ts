/**
 * Pure dynamic client-side plugin reconciler and transactional zero-reload
 * Fiber HMR coordinator (`src/lib/clientPluginRuntime.ts`, ADR 0016).
 * Bound to Qianji's unified frontend in `src/lib/clientPluginBootstrap.ts`.
 */
import type { PluginInfo } from "@qianji/protocol";
import { resolveContextPluginId, tagFiberPluginId } from "../kernel/runtime/fiberIdentity";
import { setPluginTier } from "../kernel/runtime/slotOverrides";
import {
  currentStyleSeq,
  injectPluginScopedStyle,
  pruneStaleBundleStyles,
  removeAllPluginScopedStyles,
  rollbackBundleScopedStyles,
  snapshotBundleScopedStyles,
} from "../kernel/runtime/pluginStyles";
import {
  createClientBundleEvaluator,
  executeBrowserBundleScript,
  normalizeSharedModule,
  pluginSourceKey,
  resolveCordisPlugin,
  type ClientContextLike,
  type ClientFiberLike,
  type ClientPluginActivationError,
  type ClientPluginRenderError,
  type ClientPluginRuntimeHandle,
  type ClientPluginRuntimeMeta,
  type ClientPluginRuntimeOptions,
  type ClientPluginTransport,
  type ModuleFactory,
  type ModuleLoaderGlobal,
  type ModuleLoaderPayload,
  type MountedClientPlugin,
} from "./clientPluginLoader";
import {
  bindClientErrorReporting,
  clearClientRenderError,
  clearMissingClientPluginErrors,
  forgetPluginReloadEpoch,
  getClientActivationError,
  getPluginReloadEpoch,
  hasClientActivationError,
  setClientActivationError,
  setClientRuntimeMeta,
  unbindClientErrorReporting,
} from "./clientPluginState";
import { errorMessage } from "@qianji/protocol";
import { ClientPluginActivations } from "./clientPluginActivations";

export { injectPluginScopedStyle, removeAllPluginScopedStyles, wrapPluginScopedCss } from "../kernel/runtime/pluginStyles";
export { resolveContextPluginId, tagFiberPluginId };
export {
  executeBrowserBundleScript,
  normalizeSharedModule,
  resolveCordisPlugin,
  type ClientContextLike,
  type ClientFiberLike,
  type ClientPluginActivationError,
  type ClientPluginRenderError,
  type ClientPluginRuntimeHandle,
  type ClientPluginRuntimeMeta,
  type ClientPluginRuntimeOptions,
  type ClientPluginTransport,
  type ModuleFactory,
  type ModuleLoaderGlobal,
  type ModuleLoaderPayload,
};
export {
  clearClientRenderError,
  getClientPluginErrors,
  getClientPluginRuntimeMeta,
  getClientRenderErrors,
  getClientSlotLockout,
  recordClientRenderError,
  subscribeClientPluginErrors,
} from "./clientPluginState";

const globalStyleHost = globalThis as unknown as {
  __qianjiInjectPluginStyle?: (pluginId: string, css: string, styleKey?: string) => () => void;
};
globalStyleHost.__qianjiInjectPluginStyle ??= injectPluginScopedStyle;

/**
 * Install `window.__ModuleLoader__`, reconcile active external client plugins
 * onto `root`, and hot-swap individual Cordis Fibers when bundles or configs change.
 */
export function createClientPluginRuntime<P = unknown>(
  root: ClientContextLike<P>,
  options: ClientPluginRuntimeOptions,
): ClientPluginRuntimeHandle {
  const { transport, modules: moduleLoaders } = options;
  const executeScript = options.executeScript ?? executeBrowserBundleScript;
  const targetGlobal = options.targetGlobal ?? (globalThis as unknown as {
    __ModuleLoader__?: ModuleLoaderGlobal;
    __qianjiInjectPluginStyle?: (pluginId: string, css: string, styleKey?: string) => () => void;
  });

  bindClientErrorReporting({
    ...(transport.reportClientError === undefined ? {} : { report: (params) => transport.reportClientError?.(params) ?? Promise.resolve() }),
    ...(transport.clearClientError === undefined ? {} : { clear: (params) => transport.clearClientError?.(params) ?? Promise.resolve() }),
    sink: options.frontendErrorSink,
    limiter: options.frontendErrorLimiter,
  });

  const evaluator = createClientBundleEvaluator({
    transport,
    moduleLoaders,
    executeScript,
    styleInjector: injectPluginScopedStyle,
    targetGlobal,
  });

  let mountingPluginId: string | undefined;
  const offInternalPlugin = typeof root.on === "function"
    ? root.on("internal/plugin", (fiber: unknown) => {
        if (typeof fiber !== "object" || fiber === null) return;
        if (mountingPluginId !== undefined) {
          tagFiberPluginId(fiber, mountingPluginId);
          return;
        }
        const inherited = resolveContextPluginId((fiber as { parent?: unknown }).parent);
        if (inherited !== undefined) {
          tagFiberPluginId(fiber, inherited);
        }
      })
    : undefined;

  const mounted = new Map<string, MountedClientPlugin<P>>();
  const seenPluginIds = new Set<string>();
  let workspace: string | undefined;
  let disposed = false;
  const activations = new ClientPluginActivations(root, mounted);
  const owners = new Map<string, PluginInfo["tier"]>();
  let listing = 0;

  const mountTaggedFiber = (pluginId: string, plugin: P, config: Record<string, unknown>): ClientFiberLike => {
    mountingPluginId = pluginId;
    try {
      const fiber = root.plugin(plugin, config);
      if (typeof fiber === "object" && fiber !== null) {
        tagFiberPluginId(fiber, pluginId);
      }
      return fiber;
    } finally {
      mountingPluginId = undefined;
    }
  };

  const swapMountedPlugin = async (
    item: PluginInfo,
    sourceKey: string,
    config: Record<string, unknown>,
    configKey: string,
    reloadEpoch: number,
    current: MountedClientPlugin<P> | undefined,
    sourceWorkspace: string | undefined,
    signal: AbortSignal,
  ): Promise<void> => {
    const bundleStyleSnap = snapshotBundleScopedStyles(item.id);
    const seqBefore = currentStyleSeq();
    let loadedEtag = item.clientEtag;
    let pending: ClientFiberLike | undefined;
    const cancel = () => {
      if (pending) void activations.retire(item.id, pending);
      evaluator.invalidatePlugin(item.id);
      if (current && mounted.get(sourceKey) === current) {
        rollbackBundleScopedStyles(item.id, bundleStyleSnap, seqBefore);
      } else {
        setClientRuntimeMeta(item.id, undefined);
        removeAllPluginScopedStyles(item.id);
      }
    };
    signal.addEventListener("abort", cancel, { once: true });

    try {
      const loaded = await evaluator.loadFactory(item, sourceKey, sourceWorkspace, signal);
      loadedEtag = loaded.etag;
      if (signal.aborted) return;
      const exported = loaded.factory(evaluator.requireShared);
      const nextPlugin = resolveCordisPlugin<P>(item.id, exported);
      if (signal.aborted) return;

      if (current !== undefined) {
        mounted.delete(sourceKey);
        await activations.retire(item.id, current.fiber);
        if (signal.aborted) return;
      }
      let nextFiber: ClientFiberLike | undefined;
      try {
        setPluginTier(item.id, item.tier);
        nextFiber = mountTaggedFiber(item.id, nextPlugin, config);
        pending = nextFiber;
        if (signal.aborted) return void activations.retire(item.id, nextFiber);
        // Cordis resolves a pending fiber even when apply() never ran. ADR 0027
        // removed this service, so waiting for it silently loses the whole UI.
        const dependencies = nextFiber.inject;
        if (nextFiber.state === 0 && dependencies && Object.hasOwn(dependencies, "contributions")) {
          throw new Error("插件界面依赖已移除的 contributions 服务。请更新插件，或将界面迁移到 ctx.slots。");
        }
        if (typeof nextFiber.then === "function") {
          if (nextFiber.state === 0) {
            const asyncFiber = nextFiber;
            nextFiber.then(undefined, (err: unknown) => {
              if (disposed || signal.aborted || mounted.get(sourceKey)?.fiber !== asyncFiber) return;
              mounted.delete(sourceKey);
              void activations.retire(item.id, asyncFiber);
              setClientRuntimeMeta(item.id, undefined);
              removeAllPluginScopedStyles(item.id);
              evaluator.invalidatePlugin(item.id);
              const msg = errorMessage(err);
              const stack = err instanceof Error ? err.stack : undefined;
              setClientActivationError(item.id, {
                message: msg,
                ...(stack === undefined ? {} : { stack }),
                etag: loaded.etag,
                failedSourceKey: sourceKey,
                failedConfigKey: configKey,
                failedReloadEpoch: reloadEpoch,
              });
            });
          } else {
            await (nextFiber as PromiseLike<unknown>);
          }
        }
        if (signal.aborted) return;
        pending = undefined;
        if (loaded.executedFreshScript) {
          pruneStaleBundleStyles(item.id, seqBefore);
        }
        mounted.set(sourceKey, {
          id: item.id,
          sourceKey,
          etag: loaded.etag,
          configKey,
          reloadEpoch,
          config,
          plugin: nextPlugin,
          fiber: nextFiber,
        });
        setClientRuntimeMeta(item.id, {
          id: item.id,
          etag: loaded.etag,
          configKey,
          config,
        });
        setClientActivationError(item.id, undefined);
      } catch (mountError) {
        if (nextFiber) await activations.retire(item.id, nextFiber);
        if (signal.aborted) return;
        rollbackBundleScopedStyles(item.id, bundleStyleSnap, seqBefore);
        if (current !== undefined) {
          try {
            const restoredFiber = mountTaggedFiber(item.id, current.plugin, current.config);
            pending = restoredFiber;
            if (typeof restoredFiber.then === "function" && restoredFiber.state !== 0) {
              await (restoredFiber as PromiseLike<unknown>);
            }
            if (signal.aborted) return void activations.retire(item.id, restoredFiber);
            pending = undefined;
            mounted.set(sourceKey, { ...current, fiber: restoredFiber });
          } catch {
            if (pending) await activations.retire(item.id, pending);
            if (signal.aborted) return;
            mounted.delete(sourceKey);
            setClientRuntimeMeta(item.id, undefined);
          }
        }
        throw mountError;
      }
    } catch (error) {
      if (disposed || signal.aborted) return;
      if (!mounted.has(sourceKey)) removeAllPluginScopedStyles(item.id);
      else if (mounted.get(sourceKey) === current) rollbackBundleScopedStyles(item.id, bundleStyleSnap, seqBefore);
      evaluator.invalidatePlugin(item.id);
      const message = errorMessage(error);
      const stack = error instanceof Error ? error.stack : undefined;
      setClientActivationError(item.id, {
        message,
        ...(stack === undefined ? {} : { stack }),
        ...(loadedEtag === undefined ? {} : { etag: loadedEtag }),
        failedSourceKey: sourceKey,
        failedConfigKey: configKey,
        failedReloadEpoch: reloadEpoch,
      });
      console.error(`[qianji-client-plugins] failed to load "${item.id}":`, error);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };

  const withdraw = (id: string) => {
    activations.cancel(id);
    owners.delete(id);
    evaluator.invalidatePlugin(id);
    for (const [key, active] of mounted) {
      if (active.id !== id) continue;
      mounted.delete(key);
      void activations.retire(id, active.fiber);
    }
    setClientActivationError(id, undefined);
    clearClientRenderError(id, false);
    setClientRuntimeMeta(id, undefined);
    removeAllPluginScopedStyles(id);
  };

  const sync = async (): Promise<void> => {
    if (disposed) return;
    const token = ++listing;
    const sourceWorkspace = workspace;
    // Safe Mode must take effect locally even with a disconnected or hung Host.
    if (transport.isSafeModeEnabled?.()) {
      for (const [id, tier] of owners) if (tier !== "builtin") withdraw(id);
    }
    let plugins: PluginInfo[];
    try {
      plugins = await transport.list(sourceWorkspace);
    } catch {
      return;
    }
    if (disposed || token !== listing) return;

    const validIds = new Set(plugins.map(item => item.id));
    for (const id of validIds) seenPluginIds.add(id);
    clearMissingClientPluginErrors(validIds);
    const desired = new Map(plugins.filter(item =>
      item.hasClient && item.enabled !== false && item.status === "active" &&
      (item.tier === "builtin" ? item.clientPath !== undefined || item.clientEtag !== undefined : !transport.isSafeModeEnabled?.())
    ).map(item => [item.id, item]));
    const sourceKeys = new Set([...desired.values()].map(item => pluginSourceKey(item, sourceWorkspace)));
    // A client that failed its very first activation has no mounted fiber.
    for (const id of validIds) {
      if (!desired.has(id) && hasClientActivationError(id)) setClientActivationError(id, undefined);
    }
    for (const [id, tier] of owners) if (desired.get(id)?.tier !== tier) withdraw(id);
    for (const [key, active] of mounted) if (!sourceKeys.has(key)) withdraw(active.id);
    evaluator.pruneCache(sourceKeys);
    const work: Promise<void>[] = [];
    for (const [id, item] of desired) {
      const sourceKey = pluginSourceKey(item, sourceWorkspace);
      const config = item.config ?? {};
      const configKey = JSON.stringify(config);
      const reloadEpoch = getPluginReloadEpoch(id);
      const actErr = getClientActivationError(id);
      const current = mounted.get(sourceKey);
      if (item.clientEtag && (
        (actErr && actErr.failedSourceKey === sourceKey && actErr.failedEtag === item.clientEtag &&
          actErr.failedConfigKey === configKey && actErr.failedReloadEpoch === reloadEpoch) ||
        (current && current.etag === item.clientEtag && current.configKey === configKey &&
          current.reloadEpoch === reloadEpoch && !hasClientActivationError(id))
      )) {
        activations.cancel(id);
        continue;
      }
      owners.set(id, item.tier);
      const identity = JSON.stringify([sourceKey, item.clientEtag, configKey, reloadEpoch]);
      work.push(activations.run(id, identity, async signal => {
        try {
          await evaluator.ensureSharedModules();
        } catch (error) {
          if (!signal.aborted) setClientActivationError(id, { message: errorMessage(error) });
          return;
        }
        if (signal.aborted) return;
        await swapMountedPlugin(item, sourceKey, config, configKey, reloadEpoch, mounted.get(sourceKey), sourceWorkspace, signal);
      }));
    }
    await Promise.all([...work, activations.drain()]);
    await ClientPluginActivations.settled(root);
  };

  const invalidateWorkspace = () => {
    for (const [id, tier] of owners) if (tier === "workspace") withdraw(id);
  };
  const unsubscribers = [
    transport.onChanged((payload) => {
      if (payload?.reason === "clientError" || disposed) return;
      if (payload) {
        const ids = payload.changedIds.length > 0 ? payload.changedIds : [...seenPluginIds];
        for (const id of ids) {
          if (payload.reason === "reloaded") {
            clearClientRenderError(id, true);
            evaluator.invalidatePlugin(id);
          }
          // Do not let a stale response commit while waiting for the updated list.
          activations.cancel(id);
        }
      }
      void sync();
    }),
    transport.onTrustChanged(() => {
      invalidateWorkspace();
      void sync();
    }),
  ];
  if (transport.onHostReconnect !== undefined) {
    unsubscribers.push(transport.onHostReconnect(() => {
      activations.cancelExcept(new Set());
      void sync();
    }));
  }

  void sync();

  return {
    setWorkspace(nextWorkspace: string | undefined) {
      const normalized = nextWorkspace?.trim() || undefined;
      if (workspace === normalized || disposed) return;
      workspace = normalized;
      invalidateWorkspace();
      void sync();
    },
    sync,
    async dispose() {
      if (disposed) return activations.drain();
      disposed = true;
      offInternalPlugin?.();
      for (const unsub of unsubscribers) unsub();
      activations.cancelExcept(new Set());
      for (const id of [...owners.keys()].reverse()) withdraw(id);
      evaluator.dispose();
      for (const id of seenPluginIds) {
        setClientActivationError(id, undefined);
        clearClientRenderError(id, false);
        setClientRuntimeMeta(id, undefined);
        forgetPluginReloadEpoch(id);
      }
      seenPluginIds.clear();
      unbindClientErrorReporting(options.frontendErrorSink, options.frontendErrorLimiter);
      await activations.drain();
    },
  };
}
