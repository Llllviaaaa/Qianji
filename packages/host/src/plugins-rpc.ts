/**
 * JSON-RPC methods for dynamic plugin management and workspace trust (ADR 0016):
 * `plugin.list`, `plugin.enable`, `plugin.disable`, `plugin.configure`,
 * `plugin.reload`, `plugin.install`, `plugin.update`, `plugin.remove`,
 * `plugin.clientBundle`, `workspace.trust.list`, `workspace.trust.set`.
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  ErrorCode,
  type PluginClientBundleResult,
  type PluginInstallChannel,
  type PluginListResult,
  type PluginMutationResult,
  type PluginSwitchParams,
  type PluginMarketListResult,
  type WorkspaceTrustListResult,
} from "@qianji/protocol";
import type { PluginManager } from "./plugin-manager.ts";
import { asObject, optBool, optString, reqString, rethrowRpcError, RpcError, type RpcMethodTable } from "@qianji/rpc";

export const name = "qianji-plugins-rpc";
export const inject = ["rpc"];

export interface PluginsRpcConfig {
  manager: PluginManager;
}

const CHANNELS: readonly PluginInstallChannel[] = ["local", "archive", "git", "npm"];

function switchRequest(params: unknown): PluginSwitchParams {
  const p = asObject(params);
  const mode = reqString(p, "mode");
  if (mode !== "agent" && mode !== "bot") throw new RpcError(ErrorCode.InvalidParams, "插件模式无效");
  if (!Array.isArray(p.changes) || !p.changes.length || p.changes.length > 256) {
    throw new RpcError(ErrorCode.InvalidParams, "请一次选择 1 到 256 个插件");
  }
  const changes = p.changes.map(item => {
    const raw = asObject(item);
    const id = reqString(raw, "id");
    if (typeof raw.enabled !== "boolean") throw new RpcError(ErrorCode.InvalidParams, "启停状态应为布尔值");
    return { id, enabled: raw.enabled };
  });
  return { mode, changes, workspace: optString(p, "workspace") };
}

async function wrapPluginAction<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    rethrowRpcError(error, (_err, message) =>
      message.startsWith("Workspace is not trusted:") ? ErrorCode.PermissionDenied : ErrorCode.InvalidParams,
    );
  }
}

export function apply(ctx: Context, config: PluginsRpcConfig): void {
  const { manager } = config;
  const marketRequest = (params: unknown) => {
    const p = asObject(params);
    return {
      id: reqString(p, "id"), version: reqString(p, "version"), workspace: optString(p, "workspace"),
      sourceId: optString(p, "sourceId"), revision: optString(p, "revision"), updateKey: optString(p, "updateKey"),
    };
  };

  const methods: RpcMethodTable<[params: unknown]> = {
    "plugin.list": async (params): Promise<PluginListResult> => {
      const p = asObject(params);
      if (p.workspace !== undefined && typeof p.workspace !== "string") {
        throw new RpcError(ErrorCode.InvalidParams, "workspace must be a string");
      }
      const workspace = typeof p.workspace === "string" ? p.workspace.trim() : undefined;
      return { plugins: await manager.list(workspace) };
    },

    "plugin.market.list": (params): Promise<PluginMarketListResult> => {
      const p = asObject(params);
      const refresh = optBool(p, "refresh");
      return wrapPluginAction(() => manager.marketCatalog({
        workspace: optString(p, "workspace"), refresh, cacheOnly: refresh === undefined,
      }));
    },

    "plugin.market.addSource": (params): Promise<PluginMarketListResult> => {
      const p = asObject(params);
      return wrapPluginAction(() => manager.marketCatalog({
        action: "add", value: reqString(p, "url"), workspace: optString(p, "workspace"),
      }));
    },

    "plugin.market.selectSource": (params): Promise<PluginMarketListResult> => {
      const p = asObject(params);
      return wrapPluginAction(() => manager.marketCatalog({
        action: "select", value: reqString(p, "sourceId"), workspace: optString(p, "workspace"),
      }));
    },

    "plugin.market.removeSource": (params): Promise<PluginMarketListResult> => {
      const p = asObject(params);
      return wrapPluginAction(() => manager.marketCatalog({
        action: "remove", value: reqString(p, "sourceId"), workspace: optString(p, "workspace"),
      }));
    },

    "plugin.market.previewUpdate": params => wrapPluginAction(() => manager.marketUpdatePreview(marketRequest(params))),
    "plugin.market.install": params => wrapPluginAction(() => manager.install(marketRequest(params))),

    "plugin.enable": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const workspace = optString(p, "workspace");
      const watch = optBool(p, "watch");
      return wrapPluginAction(() => manager.setEnabled(id, true, {
        ...(workspace === undefined ? {} : { workspace }),
        ...(watch === undefined ? {} : { watch }),
      }));
    },

    "plugin.disable": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const workspace = optString(p, "workspace");
      const watch = optBool(p, "watch");
      return wrapPluginAction(() => manager.setEnabled(id, false, {
        ...(workspace === undefined ? {} : { workspace }),
        ...(watch === undefined ? {} : { watch }),
      }));
    },

    "plugin.planSwitch": params => wrapPluginAction(() => manager.planSwitch(switchRequest(params))),
    "plugin.applySwitch": params => wrapPluginAction(() => manager.applySwitch({
      ...switchRequest(params), key: reqString(asObject(params), "key"),
    })),

    "plugin.setScope": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const rawMode = reqString(p, "mode");
      if (rawMode !== "agent" && rawMode !== "bot") {
        throw new RpcError(ErrorCode.InvalidParams, 'mode must be "agent" or "bot"');
      }
      if (typeof p.enabled !== "boolean") {
        throw new RpcError(ErrorCode.InvalidParams, "enabled must be a boolean");
      }
      const workspace = optString(p, "workspace");
      return wrapPluginAction(() => manager.setScope(id, rawMode, p.enabled as boolean, workspace));
    },

    "plugin.configure": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const rawConfig = p.config;
      if (typeof rawConfig !== "object" || rawConfig === null || Array.isArray(rawConfig)) {
        throw new RpcError(ErrorCode.InvalidParams, "config must be a JSON object");
      }
      const workspace = optString(p, "workspace");
      const watch = optBool(p, "watch");
      return wrapPluginAction(() => manager.configure(id, rawConfig as Record<string, unknown>, {
        ...(workspace === undefined ? {} : { workspace }),
        ...(watch === undefined ? {} : { watch }),
      }));
    },

    "plugin.reload": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = optString(p, "id");
      const workspace = optString(p, "workspace");
      return wrapPluginAction(() => manager.reload(id, workspace));
    },

    "plugin.install": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const channel = reqString(p, "channel") as PluginInstallChannel;
      if (!CHANNELS.includes(channel)) {
        throw new RpcError(ErrorCode.InvalidParams, `channel must be one of ${CHANNELS.join(", ")}`);
      }
      const spec = reqString(p, "spec");
      const link = optBool(p, "link");
      const watch = optBool(p, "watch");
      return wrapPluginAction(() => manager.install({
        channel,
        spec,
        ...(link === undefined ? {} : { link }),
        ...(watch === undefined ? {} : { watch }),
      }));
    },

    "plugin.update": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = optString(p, "id");
      return wrapPluginAction(() => manager.update(id));
    },

    "plugin.remove": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const workspace = optString(p, "workspace");
      return wrapPluginAction(() => manager.remove(id, workspace));
    },

    "plugin.clientBundle": (params): Promise<PluginClientBundleResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const workspace = optString(p, "workspace");
      const ifNoneMatch = optString(p, "ifNoneMatch");
      return wrapPluginAction(() => manager.clientBundle(id, {
        ...(workspace === undefined ? {} : { workspace }),
        ...(ifNoneMatch === undefined ? {} : { ifNoneMatch }),
      }));
    },

    "plugin.reportClientError": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const rawPhase = reqString(p, "phase");
      if (rawPhase !== "load" && rawPhase !== "render") {
        throw new RpcError(ErrorCode.InvalidParams, "phase must be 'load' or 'render'");
      }
      const message = reqString(p, "message");
      const stack = optString(p, "stack");
      const etag = optString(p, "etag");
      const workspace = optString(p, "workspace");
      return wrapPluginAction(() => manager.reportClientError(
        id,
        {
          phase: rawPhase,
          message,
          ...(stack === undefined ? {} : { stack }),
          ...(etag === undefined ? {} : { etag }),
        },
        workspace,
      ));
    },

    "plugin.clearClientError": (params): Promise<PluginMutationResult> => {
      const p = asObject(params);
      const id = reqString(p, "id");
      const workspace = optString(p, "workspace");
      return wrapPluginAction(() => manager.clearClientError(id, workspace));
    },

    "workspace.trust.list": (params): WorkspaceTrustListResult => {
      const p = asObject(params);
      const workspace = optString(p, "workspace");
      return manager.workspaceTrustList(workspace);
    },

    "workspace.trust.set": (params): Promise<WorkspaceTrustListResult> => {
      const p = asObject(params);
      const workspace = reqString(p, "workspace");
      const trusted = optBool(p, "trusted");
      if (trusted === undefined) {
        throw new RpcError(ErrorCode.InvalidParams, "trusted must be a boolean");
      }
      return wrapPluginAction(() => manager.workspaceTrustSet(workspace, trusted));
    },
  };

  for (const [method, handler] of Object.entries(methods)) {
    ctx.effect(() => ctx.rpc.method(method, handler), `${name}: ${method}`);
  }
}
