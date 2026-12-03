/**
 * Pure dynamic client-side plugin reconciler and transactional zero-reload
 * Fiber HMR coordinator (`src/lib/clientPluginRuntime.ts`, ADR 0016).
 * Bound to Qianji's unified frontend in `src/lib/clientPluginBootstrap.ts`.
 */
import type { PluginInfo } from "@qianji/protocol";
import { resolveContextPluginId, tagFiberPluginId } from "../kernel/runtime/fiberIdentity";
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
  getClientPluginRuntimeMetaSnapshot,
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
  let syncChain: Promise<void> = Promise.resolve();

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
  ): Promise<void> => {
    const bundleStyleSnap = snapshotBundleScopedStyles(item.id);
    const seqBefore = currentStyleSeq();
    let loadedEtag = item.clientEtag;

    try {
      const loaded = await evaluator.loadFactory(item, sourceKey, workspace);
      loadedEtag = loaded.etag;
      if (disposed) return;
      const exported = loaded.factory(evaluator.requireShared);
      const nextPlugin = resolveCordisPlugin<P>(item.id, exported);

      if (current !== undefined) {
        await current.fiber.dispose().catch(() => undefined);
      }
      let nextFiber: ClientFiberLike | undefined;
      try {
        nextFiber = mountTaggedFiber(item.id, nextPlugin, config);
        if (typeof nextFiber.then === "function") {
          if (nextFiber.state === 0) {
            const asyncFiber = nextFiber;
            nextFiber.then(undefined, (err: unknown) => {
              void asyncFiber.dispose().catch(() => undefined);
              if (mounted.get(sourceKey)?.fiber === asyncFiber) {
                mounted.delete(sourceKey);
              }
              const msg = err instanceof Error ? err.message : String(err);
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
        if (loaded.executedFreshScript) {
          pruneStaleBundleStyles(item.id, seqBefore);
        }
        mounted.set(sourceKey, {
          id: item.id,
          sourceKey,
          etag: loaded.etag,
          configKey,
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
        await nextFiber?.dispose().catch(() => undefined);
        rollbackBundleScopedStyles(item.id, bundleStyleSnap, seqBefore);
        if (current !== undefined) {
          try {
            const restoredFiber = mountTaggedFiber(item.id, current.plugin, current.config);
            if (typeof restoredFiber.then === "function" && restoredFiber.state !== 0) {
              await (restoredFiber as PromiseLike<unknown>);
            }
            mounted.set(sourceKey, { ...current, fiber: restoredFiber });
          } catch {
            mounted.delete(sourceKey);
            setClientRuntimeMeta(item.id, undefined);
          }
        }
        throw mountError;
      }
    } catch (error) {
      rollbackBundleScopedStyles(item.id, bundleStyleSnap, seqBefore);
      const message = error instanceof Error ? error.message : String(error);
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
    }
  };

  const reconcileOnce = async (): Promise<void> => {
    if (disposed) return;
    let plugins: PluginInfo[];
    try {
      plugins = await transport.list(workspace);
    } catch {
      return;
    }
    if (disposed) return;

    const validIds = new Set(plugins.map((item) => item.id));
    for (const id of validIds) seenPluginIds.add(id);
    const validKeys = new Set(plugins.map((item) => pluginSourceKey(item, workspace)));
    clearMissingClientPluginErrors(validIds);

    const desired = plugins.filter(
      (item) =>
        item.hasClient &&
        item.status === "active" &&
        (item.tier !== "builtin" || item.clientPath !== undefined || item.clientEtag !== undefined),
    );
    const desiredKeys = new Set(desired.map((item) => pluginSourceKey(item, workspace)));
    const desiredIds = new Set(desired.map((item) => item.id));

    for (const [key, active] of [...mounted.entries()]) {
      if (!desiredKeys.has(key)) {
        mounted.delete(key);
        if (!desiredIds.has(active.id)) {
          setClientActivationError(active.id, undefined);
          clearClientRenderError(active.id, false);
          setClientRuntimeMeta(active.id, undefined);
          removeAllPluginScopedStyles(active.id);
        }
        await active.fiber.dispose().catch(() => undefined);
      }
    }
    evaluator.pruneCache(validKeys);

    if (desired.length === 0) return;
    await evaluator.ensureSharedModules();
    if (disposed) return;

    for (const item of desired) {
      const sourceKey = pluginSourceKey(item, workspace);
      const config = item.config ?? {};
      const configKey = JSON.stringify(config);
      const reloadEpoch = getPluginReloadEpoch(item.id);

      const actErr = getClientActivationError(item.id);
      if (
        actErr !== undefined &&
        item.clientEtag !== undefined &&
        item.clientEtag !== "" &&
        actErr.failedSourceKey === sourceKey &&
        actErr.failedEtag === item.clientEtag &&
        actErr.failedConfigKey === configKey &&
        actErr.failedReloadEpoch === reloadEpoch
      ) {
        continue;
      }

      const current = mounted.get(sourceKey);
      if (
        current !== undefined &&
        item.clientEtag !== undefined &&
        current.etag === item.clientEtag &&
        current.configKey === configKey &&
        !hasClientActivationError(item.id)
      ) {
        continue;
      }

      await swapMountedPlugin(item, sourceKey, config, configKey, reloadEpoch, current);
    }
  };

  const sync = (): Promise<void> => {
    syncChain = syncChain.then(reconcileOnce, reconcileOnce);
    return syncChain;
  };

  const unsubscribers = [
    transport.onChanged((payload) => {
      if (payload?.reason === "clientError") return;
      if (payload?.reason === "reloaded") {
        const ids = payload.changedIds.length > 0 ? payload.changedIds : [...seenPluginIds];
        for (const id of ids) {
          clearClientRenderError(id, true);
          evaluator.invalidatePlugin(id);
        }
      }
      void sync();
    }),
    transport.onTrustChanged(() => {
      void sync();
    }),
  ];
  if (transport.onHostReconnect !== undefined) {
    unsubscribers.push(
      transport.onHostReconnect(() => {
        void sync();
      }),
    );
  }

  void sync();

  return {
    setWorkspace(nextWorkspace: string | undefined) {
      const normalized = nextWorkspace?.trim() || undefined;
      if (workspace === normalized) return;
      workspace = normalized;
      void sync();
    },
    sync,
    async dispose() {
      disposed = true;
      offInternalPlugin?.();
      for (const unsub of unsubscribers) unsub();
      evaluator.dispose();
      const activeList = [...mounted.values()].reverse();
      mounted.clear();
      for (const active of activeList) {
        removeAllPluginScopedStyles(active.id);
        await active.fiber.dispose().catch(() => undefined);
      }
      for (const id of seenPluginIds) {
        setClientActivationError(id, undefined);
        clearClientRenderError(id, false);
        setClientRuntimeMeta(id, undefined);
        forgetPluginReloadEpoch(id);
      }
      seenPluginIds.clear();
      unbindClientErrorReporting(options.frontendErrorSink, options.frontendErrorLimiter);
    },
  };
}
