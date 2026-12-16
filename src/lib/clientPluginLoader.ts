/**
 * Client-side plugin module loader, CJS/ESM normalizer, browser `blob:` script
 * evaluator, shared-module registry, and ETag bundle cache
 * (`src/lib/clientPluginLoader.ts`, ADR 0016).
 */
import type {
  PluginChangedNotification,
  PluginClearClientErrorParams,
  PluginClientBundleParams,
  PluginClientBundleResult,
  PluginInfo,
  PluginReportClientErrorParams,
} from "@qianji/protocol";
import type { CrashLogLimiter, FrontendLogSink } from "./crashLogger";

export type ModuleFactory = (require: (specifier: string) => unknown) => unknown;

export interface ModuleLoaderPayload {
  id: string;
  factory: ModuleFactory;
}

export interface ModuleLoaderGlobal {
  load(payload: ModuleLoaderPayload): void;
}

export interface ClientFiberLike extends Partial<PromiseLike<unknown>> {
  state?: number;
  readonly inject?: Readonly<Record<string, unknown>>;
  dispose(): Promise<void>;
}

export interface ClientContextLike<P = unknown> {
  plugin(plugin: P, config?: Record<string, unknown>): ClientFiberLike;
  /** cordis 4.2 types `on` by event name, so only the lifecycle events we observe are declared. */
  on?(event: "internal/plugin" | "internal/status", listener: (fiber: unknown) => void): () => void;
}

export interface ClientPluginRuntimeMeta {
  id: string;
  etag: string;
  configKey: string;
  config: Record<string, unknown>;
  reloadEpoch: number;
}

export interface ClientPluginRenderError {
  message: string;
  stack?: string;
  failedEtag: string;
  failedConfigKey: string;
  failedReloadEpoch: number;
  failedSlots: Readonly<Record<string, string>>;
}

export interface ClientPluginActivationError {
  message: string;
  stack?: string;
  failedSourceKey: string;
  failedEtag: string;
  failedConfigKey: string;
  failedReloadEpoch: number;
}

export interface ClientPluginTransport {
  /** Local circuit breaker. A paused extension must not depend on Host connectivity. */
  isSafeModeEnabled?(): boolean;
  list(workspace?: string): Promise<PluginInfo[]>;
  clientBundle(params: PluginClientBundleParams): Promise<PluginClientBundleResult>;
  reportClientError?(params: PluginReportClientErrorParams): Promise<unknown>;
  clearClientError?(params: PluginClearClientErrorParams): Promise<unknown>;
  onChanged(listener: (payload?: PluginChangedNotification) => void): () => void;
  onTrustChanged(listener: () => void): () => void;
  onHostReconnect?(listener: () => void): () => void;
}

export interface ClientPluginRuntimeOptions {
  transport: ClientPluginTransport;
  modules: Record<string, () => Promise<unknown>>;
  executeScript?: (code: string, pluginId: string) => Promise<void>;
  frontendErrorSink?: FrontendLogSink;
  frontendErrorLimiter?: CrashLogLimiter;
  targetGlobal?: {
    __ModuleLoader__?: ModuleLoaderGlobal;
    __qianjiInjectPluginStyle?: (pluginId: string, css: string, styleKey?: string) => () => void;
  };
}

export interface MountedClientPlugin<P> {
  id: string;
  sourceKey: string;
  etag: string;
  configKey: string;
  reloadEpoch?: number;
  config: Record<string, unknown>;
  plugin: P;
  fiber: ClientFiberLike;
}

export interface CachedBundle {
  etag: string;
  code: string;
  factory: ModuleFactory;
}

export interface LoadedBundleResult extends CachedBundle {
  executedFreshScript: boolean;
}

export interface ClientPluginRuntimeHandle {
  setWorkspace(workspace: string | undefined): void;
  sync(): Promise<void>;
  dispose(): Promise<void>;
}

export function pluginSourceKey(
  plugin: Pick<PluginInfo, "id" | "tier" | "workspace">,
  fallbackWorkspace?: string,
): string {
  return plugin.tier === "workspace"
    ? `workspace:${plugin.workspace ?? fallbackWorkspace ?? ""}:${plugin.id}`
    : `${plugin.tier}:${plugin.id}`;
}

/** Normalize an ES module namespace into an object compatible with both raw CJS `require()` and esbuild `__toESM`. */
export function normalizeSharedModule(raw: unknown): unknown {
  if ((typeof raw !== "object" && typeof raw !== "function") || raw === null) {
    return raw;
  }
  if (typeof raw === "function") {
    return raw;
  }
  const source = raw as Record<string, unknown>;
  const normalized: Record<string, unknown> = { __esModule: true };
  for (const key of Reflect.ownKeys(source)) {
    if (typeof key === "string" && key !== "__esModule") {
      normalized[key] = source[key];
    }
  }
  const defaultExport = normalized.default;
  if ((typeof defaultExport === "object" || typeof defaultExport === "function") && defaultExport !== null) {
    for (const key of Object.keys(defaultExport)) {
      if (!(key in normalized)) {
        normalized[key] = (defaultExport as Record<string, unknown>)[key];
      }
    }
  } else if (!("default" in normalized)) {
    normalized.default = normalized;
  }
  return normalized;
}

/** Extract a Cordis plugin function/class/object from a CJS/ESM module's exports. */
export function resolveCordisPlugin<P = unknown>(pluginId: string, exported: unknown): P {
  if (typeof exported === "function") {
    return exported as P;
  }
  if (typeof exported === "object" && exported !== null) {
    const record = exported as Record<string, unknown>;
    if (typeof record.apply === "function") {
      return exported as P;
    }
    const def = record.default;
    if (typeof def === "function") {
      return def as P;
    }
    if (typeof def === "object" && def !== null && typeof (def as Record<string, unknown>).apply === "function") {
      return def as P;
    }
  }
  throw new Error(`客户端插件 "${pluginId}" 未导出有效的 Cordis 插件（需导出默认插件或 apply(ctx) 函数）`);
}

/** Execute a bundle string via a temporary same-origin `blob:` `<script>` tag. */
export async function executeBrowserBundleScript(code: string, pluginId: string): Promise<void> {
  if (typeof document === "undefined" || typeof Blob === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new Error(`当前运行环境不支持加载客户端插件 "${pluginId}" 的脚本`);
  }
  const blob = new Blob([`${code}\n//# sourceURL=qianji-plugin://${encodeURIComponent(pluginId)}/client.js`], {
    type: "text/javascript",
  });
  const url = URL.createObjectURL(blob);
  const script = document.createElement("script");
  script.async = false;
  script.src = url;

  let scriptError: unknown;
  const onWindowError = (event: ErrorEvent): void => {
    if (event.filename === url || event.filename.includes(encodeURIComponent(pluginId))) {
      scriptError = event.error ?? new Error(event.message || `加载客户端插件 "${pluginId}" 脚本失败`);
      event.preventDefault();
    }
  };
  window.addEventListener("error", onWindowError);

  try {
    await new Promise<void>((resolve, reject) => {
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`无法加载客户端插件 "${pluginId}" 的脚本束`));
      document.head.appendChild(script);
    });
    if (scriptError !== undefined) {
      throw scriptError instanceof Error ? scriptError : new Error(String(scriptError));
    }
  } finally {
    window.removeEventListener("error", onWindowError);
    script.remove();
    URL.revokeObjectURL(url);
  }
}

export interface ClientBundleEvaluator {
  ensureSharedModules(): Promise<void>;
  requireShared(specifier: string): unknown;
  loadFactory(plugin: PluginInfo, sourceKey: string, workspace: string | undefined, signal?: AbortSignal): Promise<LoadedBundleResult>;
  pruneCache(validKeys: ReadonlySet<string>): void;
  invalidatePlugin(pluginId: string): void;
  dispose(): void;
}

/**
 * Installs `targetGlobal.__ModuleLoader__` and `__qianjiInjectPluginStyle`,
 * preloads shared host modules, and manages the ETag-keyed bundle cache.
 */
export function createClientBundleEvaluator(params: {
  transport: ClientPluginTransport;
  moduleLoaders: Record<string, () => Promise<unknown>>;
  executeScript: (code: string, pluginId: string) => Promise<void>;
  styleInjector: (pluginId: string, css: string, styleKey?: string) => () => void;
  targetGlobal: {
    __ModuleLoader__?: ModuleLoaderGlobal;
    __qianjiInjectPluginStyle?: (pluginId: string, css: string, styleKey?: string) => () => void;
  };
}): ClientBundleEvaluator {
  const { transport, moduleLoaders, executeScript, styleInjector, targetGlobal } = params;
  const resolvedModules = new Map<string, unknown>();
  const bundleCache = new Map<string, CachedBundle>();
  let capture: Map<string, ModuleFactory> | undefined;
  let scripts = Promise.resolve();
  let disposed = false;
  let preloadPromise: Promise<void> | undefined;

  const previousLoader = targetGlobal.__ModuleLoader__;
  const previousStyleInjector = targetGlobal.__qianjiInjectPluginStyle;
  targetGlobal.__qianjiInjectPluginStyle = styleInjector;
  const loader: ModuleLoaderGlobal = {
    load(payload: ModuleLoaderPayload) {
      if (typeof payload?.id === "string" && typeof payload.factory === "function") {
        capture?.set(payload.id, payload.factory);
      }
      previousLoader?.load(payload);
    },
  };
  targetGlobal.__ModuleLoader__ = loader;

  return {
    ensureSharedModules() {
      preloadPromise ??= (async () => {
        const entries = await Promise.all(
          Object.entries(moduleLoaders).map(
            async ([specifier, load]) => [specifier, normalizeSharedModule(await load())] as const,
          ),
        );
        for (const [specifier, value] of entries) {
          resolvedModules.set(specifier, value);
        }
      })().catch(error => {
        preloadPromise = undefined;
        throw error;
      });
      return preloadPromise;
    },

    requireShared(specifier: string): unknown {
      if (resolvedModules.has(specifier)) {
        return resolvedModules.get(specifier);
      }
      throw new Error(`客户端插件请求了未注册的共享模块 "${specifier}"`);
    },

    async loadFactory(plugin, sourceKey, workspace, signal) {
      const check = () => {
        if (disposed || signal?.aborted) throw new Error("插件加载已取消");
      };
      check();
      const cached = bundleCache.get(sourceKey);
      if (cached !== undefined && plugin.clientEtag !== undefined && cached.etag === plugin.clientEtag) {
        return { ...cached, executedFreshScript: false };
      }
      const effectiveWorkspace = plugin.tier === "workspace" ? (plugin.workspace ?? workspace) : workspace;
      const response = await transport.clientBundle({
        id: plugin.id,
        ...(effectiveWorkspace === undefined || effectiveWorkspace === "" ? {} : { workspace: effectiveWorkspace }),
        ...(cached === undefined ? {} : { ifNoneMatch: cached.etag }),
      });
      check();
      if (response.notModified === true && cached !== undefined) {
        return { ...cached, executedFreshScript: false };
      }
      const code = response.code;
      if (typeof code !== "string" || code.trim() === "") {
        throw new Error(`客户端插件 "${plugin.id}" 返回了空脚本内容`);
      }
      // A browser window has one __ModuleLoader__. Only script registration is
      // exclusive. Downloads and plugin startup remain independent.
      const evaluate = async () => {
        check();
        const registrations = new Map<string, ModuleFactory>();
        capture = registrations;
        try {
          await executeScript(code, plugin.id);
          check();
          // Legacy DSH bundles sometimes embed a package-internal id.
          return registrations.get(plugin.id) ?? (registrations.size === 1 ? registrations.values().next().value : undefined);
        } finally {
          capture = undefined;
        }
      };
      const result = scripts.then(evaluate);
      scripts = result.then(() => undefined, () => undefined);
      const factory = await result;
      check();
      if (factory === undefined) {
        throw new Error(`客户端插件 "${plugin.id}" 未通过 window.__ModuleLoader__.load 注册模块工厂`);
      }
      const entry: CachedBundle = { etag: response.etag, code, factory };
      bundleCache.set(sourceKey, entry);
      return { ...entry, executedFreshScript: true };
    },

    pruneCache(validKeys) {
      for (const key of [...bundleCache.keys()]) {
        if (!validKeys.has(key)) bundleCache.delete(key);
      }
    },

    invalidatePlugin(pluginId) {
      for (const key of [...bundleCache.keys()]) {
        if (key.endsWith(`:${pluginId}`)) bundleCache.delete(key);
      }
    },

    dispose() {
      disposed = true;
      capture = undefined;
      bundleCache.clear();
      resolvedModules.clear();
      if (targetGlobal.__ModuleLoader__ !== loader) return;
      if (previousLoader === undefined) {
        delete targetGlobal.__ModuleLoader__;
      } else if (previousLoader !== undefined) {
        targetGlobal.__ModuleLoader__ = previousLoader;
      }
      if (previousStyleInjector === undefined) {
        delete targetGlobal.__qianjiInjectPluginStyle;
      } else {
        targetGlobal.__qianjiInjectPluginStyle = previousStyleInjector;
      }
    },
  };
}
