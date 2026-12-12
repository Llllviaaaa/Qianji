/**
 * Host RPC & policy helpers bridging `PluginManager` + `HostConnectorsService`
 * (`ctx.connectors` / `qianji.connectors`) with Bot Mode's Connectors directory,
 * 4-tier policies, per-tool approvals, and Heartbeat patrol.
 */
import type { Context } from "@deepseek-ai/cordis";
import { listConnectorsForPlugin, pluginBinding } from "./connectors/plugin-identity.ts";
import { untilUnmount } from "./bot-features.ts";
import { accountOwner, isOAuthPlugin } from "./connectors/oauth-profiles.ts";
import { accountHandler, requestedAccount } from "./connectors/account-handler.ts";
import {
  errorMessage,
  ErrorCode,
  type BotMcpDiscoveredTool,
  type BotPluginConnectorCatalogItem,
} from "@qianji/protocol";
import { asObject, reqString, rethrowRpcError, RpcError } from "@qianji/rpc";
import type { HostConnectorsService } from "./plugin-connectors.ts";
import type { BotPluginDirectory } from "./host-ports.ts";
import type { BotStateStore } from "./store.ts";

function hasMissingRequiredConfig(
  configSchema: Record<string, unknown> | undefined,
  config: Record<string, unknown> | undefined,
): boolean {
  if (!configSchema) return false;
  const req = Array.isArray(configSchema.required) ? configSchema.required : [];
  for (const key of req) {
    if (typeof key !== "string") continue;
    const val = config?.[key];
    if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
      return true;
    }
  }
  return false;
}

export function registerBotPluginConnectorRpc(
  rpcCtx: Context,
  store: BotStateStore,
  getManager: () => BotPluginDirectory | undefined,
  notifyUpdated: (reason: string) => void,
): void {
  const getConnectorsSvc = (): HostConnectorsService | undefined =>
    rpcCtx.get("connectors");

  const listPluginTools = (pluginId: string, connectorId: string): BotMcpDiscoveredTool[] => {
    const all = rpcCtx.get("tools")?.listDefinitions() ?? [];
    return all
      .filter((t) => t.pluginId === pluginId && (!t.connectorId || t.connectorId === connectorId))
      .map((t) => ({
        name: t.name,
        rawName: t.name,
        description: t.description,
        readOnly: t.readOnly === true,
      }));
  };

  rpcCtx.rpc.method("bot.connector.pluginCatalog", async (_raw, request) => {
    const manager = getManager();
    const connectorsSvc = getConnectorsSvc();
    const plugins = manager ? await manager.list() : [];
    const st = await store.ensureLoaded();
    const items: BotPluginConnectorCatalogItem[] = [];
    const owners = new Map<string, AbortSignal | undefined>();
    const checks: Array<() => Promise<void>> = [];
    const deadline = AbortSignal.timeout(6000);

    const bindingChanged = (item: BotPluginConnectorCatalogItem) => !item.nativeOAuth &&
      st.connectorConfigs?.appPolicies?.[item.connector.id]?.authKind === "plugin" &&
      !store.isAppPolicyConnectedSync(item.connector.id, item.pluginId);

    function add(item: BotPluginConnectorCatalogItem) {
      const { id } = item.connector;
      const reg = connectorsSvc?.get(id);
      // A duplicate manifest must never claim another registration's status or account label.
      if (owners.has(id) || reg?.dedicatedSettings || (reg && reg.pluginId !== item.pluginId)) return;
      owners.set(id, reg?.signal);
      if (reg?.nativeOAuth) item.nativeOAuth = reg.nativeOAuth;
      items.push(item);
      if (!item.pluginEnabled || !item.pluginBotEnabled || !reg?.status) return;
      const status = reg.status.bind(reg);
      checks.push(async () => {
        if (bindingChanged(item)) return;
        const active = AbortSignal.any([reg.signal, request.signal, deadline, AbortSignal.timeout(3000)]);
        try {
          active.throwIfAborted();
          const result = await untilUnmount(active, Promise.resolve(status(active)));
          active.throwIfAborted();
          item.runtimeConnected = result.connected === true && !result.error;
          if (result.accountLabel) item.runtimeAccountLabel = result.accountLabel;
          if (result.error) item.runtimeError = result.error;
        } catch (err) {
          item.runtimeConnected = false;
          item.runtimeError = active.aborted ? "连接器状态查询超时" : errorMessage(err);
        }
      });
    }

    for (const plugin of plugins) {
      const merged = listConnectorsForPlugin(plugin.id, plugin.name, plugin.connectors, connectorsSvc);
      for (const conn of merged) {
        add({
          pluginId: plugin.id,
          pluginName: plugin.name,
          pluginEnabled: plugin.enabled,
          pluginBotEnabled: plugin.scopes?.bot === true,
          ...(plugin.configSchema ? { configSchema: plugin.configSchema } : {}),
          ...(plugin.config ? { config: plugin.config } : {}),
          connector: conn,
          tools: listPluginTools(plugin.id, conn.id),
        });
      }
    }

    // Also include runtime-registered connectors in standalone hosts without PluginManager.
    if (!manager && connectorsSvc) {
      for (const reg of connectorsSvc.list()) {
        if (reg.dedicatedSettings) continue;
        const conn = connectorsSvc.toManifest(reg, reg.pluginId);
        add({
          pluginId: reg.pluginId,
          pluginName: reg.pluginId,
          pluginEnabled: true,
          pluginBotEnabled: true,
          connector: conn,
          tools: listPluginTools(reg.pluginId, conn.id),
        });
      }
    }

    // Keep directory order stable and reserve worker capacity for interactive calls.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, checks.length) }, async () => {
      while (next < checks.length && !request.signal.aborted) await checks[next++]();
    }));
    request.signal.throwIfAborted();
    return { items: items.filter(item => {
      const signal = owners.get(item.connector.id);
      if (signal?.aborted || connectorsSvc?.get(item.connector.id)?.signal !== signal) return false;
      if (bindingChanged(item)) {
        item.runtimeConnected = false;
        item.runtimeError = "插件或配置已变更，请重新连接";
        delete item.runtimeAccountLabel;
      }
      return true;
    }) };
  });

  const change = accountHandler(store, undefined, requestedAccount);
  rpcCtx.rpc.method("bot.connector.pluginConnect", change(async (raw, request) => {
    const p = asObject(raw);
    const pluginId = reqString(p, "pluginId");
    const connectorId = reqString(p, "connectorId");
    const forceInteractive = p.forceInteractive === true;

    const manager = getManager();
    if (manager) {
      const cand = manager.getCandidate(pluginId);
      if (!cand) throw new RpcError(ErrorCode.InvalidParams, `未找到插件：${pluginId}`);
      if (cand.tier === "builtin" && isOAuthPlugin(pluginId)) {
        throw new RpcError(ErrorCode.InvalidParams, "请通过连接器详情页完成官方授权");
      }
      if (!cand.targets.includes("bot")) {
        throw new RpcError(ErrorCode.InvalidParams, `插件「${cand.name}」仅支持 Agent 工作台，不支持分身形态`);
      }
      if (!cand.enabled || !cand.scopes.bot) {
        await manager.setScope(pluginId, "bot", true);
      }
      request.signal.throwIfAborted();
      const updated = manager.getCandidate(pluginId);
      if (hasMissingRequiredConfig(updated?.configSchema, updated?.publicConfig)) {
        return { status: "needs_config", message: "请先完成连接所需的插件配置项" };
      }
    }

    const connectorsSvc = getConnectorsSvc();
    const reg = connectorsSvc?.get(connectorId);
    if (reg && (reg.pluginId !== pluginId || reg.dedicatedSettings || reg.nativeOAuth)) {
      throw new RpcError(ErrorCode.InvalidParams, "此连接器不属于该插件或需要使用专用设置");
    }
    if (!reg && !manager?.getCandidate(pluginId)?.connectors?.some(item => item.id === connectorId)) {
      throw new RpcError(ErrorCode.InvalidParams, "插件未提供此连接器");
    }
    const currentCfg = (manager?.getCandidate(pluginId)?.publicConfig ?? {}) as Record<string, unknown>;
    let accountLabel = `${manager?.getCandidate(pluginId)?.name ?? pluginId}（插件已连接）`;
    const lifetime = AbortSignal.any([request.signal, AbortSignal.timeout(60_000), ...(reg ? [reg.signal] : [])]);
    lifetime.throwIfAborted();

    if (reg?.connect) {
      const res = await untilUnmount(lifetime, reg.connect({ config: currentCfg, forceInteractive })).catch(rethrowRpcError);
      if (res.requireConfigModal) {
        return { status: "needs_config", message: res.message };
      }
      if (res.connected === false) {
        throw new RpcError(ErrorCode.InternalError, res.message || "插件连接未完成");
      }
      if (res.accountLabel) accountLabel = res.accountLabel;
    } else if (reg?.status) {
      const st = await untilUnmount(lifetime, Promise.resolve(reg.status(lifetime))).catch(rethrowRpcError);
      if (!st.connected || st.error) throw new RpcError(ErrorCode.InvalidParams, "连接器尚未确认账号可用");
      if (st.accountLabel) accountLabel = st.accountLabel;
    }

    lifetime.throwIfAborted();
    if (connectorsSvc?.get(connectorId)?.signal !== reg?.signal ||
        (manager && !manager.isPluginEnabledForMode(pluginId, "bot"))) {
      throw new RpcError(ErrorCode.InvalidParams, "连接器已更换或卸载，请重试");
    }
    const tools = listPluginTools(pluginId, connectorId);
    const hasWrite = tools.some((t) => !t.readOnly);
    const snapshot = await store.configureProactive({
      appPolicies: {
        [connectorId]: {
          connected: true,
          authKind: "plugin",
          pluginBinding: pluginBinding(pluginId, currentCfg),
          accountLabel,
          connectedAt: Date.now(),
          policy: hasWrite ? "low-risk-auto" : "read-only-auto",
          backgroundSync: true,
        },
      },
    }, lifetime);
    lifetime.throwIfAborted();
    notifyUpdated("plugin-connector-connected");
    return { status: "connected", accountLabel, snapshot };
  }));

  rpcCtx.rpc.method("bot.connector.pluginDisconnect", change(async (raw, request) => {
    const p = asObject(raw);
    const connectorId = reqString(p, "connectorId");
    const reg = getConnectorsSvc()?.get(connectorId);
    if ((reg && typeof p.pluginId === "string" && p.pluginId !== reg.pluginId) || reg?.dedicatedSettings) {
      throw new RpcError(ErrorCode.InvalidParams, "连接器与插件不匹配");
    }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000), ...(reg ? [reg.signal] : [])]);
    const state = await store.ensureLoaded();
    signal.throwIfAborted();
    const policy = state.connectorConfigs?.appPolicies?.[connectorId];
    if (reg?.nativeOAuth || (accountOwner(connectorId) && policy?.authKind !== "plugin")) {
      throw new RpcError(ErrorCode.InvalidParams, "请使用专用 OAuth 断开授权");
    }
    if (policy && policy.authKind !== "plugin") throw new RpcError(ErrorCode.InvalidParams, "此账号不属于插件连接器");
    if (getConnectorsSvc()?.get(connectorId)?.signal !== reg?.signal) throw new Error("连接器已更换，请重试");
    if (reg?.disconnect) {
      if (policy?.connected && !store.isAppPolicyConnectedSync(connectorId, reg.pluginId)) {
        throw new RpcError(ErrorCode.InvalidParams, "插件或配置已变更，不能断开其他账号");
      }
      await untilUnmount(signal, Promise.resolve(reg.disconnect())).catch(rethrowRpcError);
    }
    signal.throwIfAborted();
    if (state.connectorConfigs?.appPolicies?.[connectorId] !== policy) throw new Error("账号已变更，请重试");
    const snapshot = await store.configureProactive({
      appPolicies: { [connectorId]: null },
    }, signal);
    signal.throwIfAborted();
    notifyUpdated("plugin-connector-disconnected");
    return { ok: true, snapshot };
  }));
}
