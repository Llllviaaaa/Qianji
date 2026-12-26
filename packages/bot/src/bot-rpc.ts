/**
 * JSON-RPC 2.0 `bot.*` endpoint registration.
 */
import type { Context } from "@deepseek-ai/cordis";
import {
  ErrorCode,
  type BotAvatarPresetId,
  type BotHandoffCompleteResult,
  type BotProactivePatch,
  type BotRemoteAuthMethod,
  type BotServerActionKind,
  type BotServerMode,
  type McpServerConfig,
} from "@qianji/protocol";
import { asObject, reqString, RpcError } from "@qianji/rpc";
import { McpOAuthTokenStore } from "./mcp-oauth-store.ts";
import { validPresetTarget } from "./connectors/oauth-profiles.ts";
import type { BotPluginDirectory } from "./host-ports.ts";
import { registerBotConnectorRpcMethods } from "./bot-connector-rpc.ts";
import { registerBotFeedRpc, registerBotIdeasRpc, registerBotGoalsRpc, registerBotSpacesRpc, registerBotPatrolRpc } from "./bot-discovery-rpc.ts";
import { registerBotInbox } from "./bot-inbox.ts";
import { registerBotLiveView } from "./bot-live-view.ts";
import { registerBotFilesRpc } from "./bot-files-rpc.ts";
import { registerBotThreadsRpc } from "./bot-threads-rpc.ts";
import { registerBotComputerRpc } from "./computer/bot-computer-rpc.ts";
import type { ProactivePulseEngine } from "./harness/bot-proactive-pulse.ts";
import { registerBotPluginConnectorRpc } from "./plugin-connector-rpc.ts";
import type { BotStateStore } from "./store.ts";
import { scopeDetail } from "./bot-scope.ts";
import { registerBotMemory, registerBotSoul } from "./bot-personalization.ts";

const VALID_SERVER_ACTIONS = new Set<BotServerActionKind>([
  "start",
  "sleep",
  "restart",
  "reset-snapshot",
  "test-remote",
  "init-remote",
]);

export function registerBotRpcMethods(
  rpcCtx: Context,
  store: BotStateStore,
  pulse: ProactivePulseEngine | undefined,
  getPluginManager: () => BotPluginDirectory | undefined = () => undefined,
  mcpOAuthStore: McpOAuthTokenStore = new McpOAuthTokenStore(
    () => rpcCtx.get("credentials"),
  ),
): void {
  const notifyUpdated = (reason: string) => {
    rpcCtx.rpc.broadcast("bot/updated", { reason, ts: Date.now(), ...scopeDetail() });
  };

  registerBotPluginConnectorRpc(rpcCtx, store, getPluginManager, notifyUpdated);
  registerBotConnectorRpcMethods(rpcCtx, store, mcpOAuthStore, notifyUpdated);
  registerBotThreadsRpc(rpcCtx, store, notifyUpdated);
  if (!store.features.managed) {
    registerBotSoul(rpcCtx, store, notifyUpdated);
    registerBotMemory(rpcCtx, store, notifyUpdated);
  }
  // Standalone consumers that supply their own engine keep the legacy registrations.
  if (pulse && !store.features.managed) {
    registerBotPatrolRpc(rpcCtx, store, pulse);
    registerBotFeedRpc(rpcCtx, store, notifyUpdated, pulse);
    registerBotIdeasRpc(rpcCtx, store, notifyUpdated);
    registerBotGoalsRpc(rpcCtx, store, notifyUpdated);
    registerBotSpacesRpc(rpcCtx, store, notifyUpdated);
    registerBotFilesRpc(rpcCtx, store);
    registerBotInbox(rpcCtx, store, notifyUpdated);
    registerBotLiveView(rpcCtx, store, notifyUpdated);
  }
  registerBotComputerRpc(rpcCtx, store, notifyUpdated);

  rpcCtx.rpc.method("bot.getSnapshot", async () => store.snapshot());

  rpcCtx.rpc.method("bot.updateProfile", async (raw) => {
    const p = asObject(raw);
    const profile = await store.updateProfile({
      ...(typeof p.displayName === "string" ? { displayName: p.displayName } : {}),
      ...(typeof p.avatarPreset === "string" ? { avatarPreset: p.avatarPreset as BotAvatarPresetId } : {}),
      ...(typeof p.customAvatarDataUrl === "string" ? { customAvatarDataUrl: p.customAvatarDataUrl } : {}),
    });
    notifyUpdated("profile");
    return { profile };
  });

  rpcCtx.rpc.method("bot.configure", async (raw) => {
    const p = asObject(raw);
    const snapshot = await store.configureProactive(p as BotProactivePatch);
    notifyUpdated("proactive-configured");
    return { snapshot };
  });

  rpcCtx.rpc.method("bot.mcp.save", async (raw) => {
    const p = asObject(raw);
    const server = p.server as McpServerConfig | undefined;
    if (!server || typeof server !== "object" || typeof server.id !== "string" || server.id.trim() === "") {
      throw new RpcError(ErrorCode.InvalidParams, "server.id must be a non-empty string");
    }
    const st = await store.ensureLoaded();
    const existing = st.connectorConfigs?.mcpServers ?? [];
    if (!store.connectorsHub.native.allowsServer(server.id)) {
      throw new RpcError(ErrorCode.InvalidParams, "连接器插件未启用");
    }
    if (!validPresetTarget(server.id, server.url)) throw new RpcError(ErrorCode.InvalidParams, "连接器预设地址不匹配");
    const nextServers = [...existing.filter((s) => s.id !== server.id), server];
    const snapshot = await store.configureProactive({ mcpServers: nextServers });
    const mcp = rpcCtx.get("mcp");
    await mcp?.reconnect(server.id).catch(() => undefined);
    notifyUpdated("bot-mcp-saved");
    return { snapshot };
  });

  rpcCtx.rpc.method("bot.mcp.remove", async (raw) => {
    const p = asObject(raw);
    const serverId = reqString(p, "serverId");
    if (!store.connectorsHub.native.allowsServer(serverId)) {
      throw new RpcError(ErrorCode.InvalidParams, "连接器插件未启用");
    }
    const st = await store.ensureLoaded();
    const existing = st.connectorConfigs?.mcpServers ?? [];
    const nextServers = existing.filter((s) => s.id !== serverId);
    const snapshot = await store.configureProactive({ mcpServers: nextServers });
    const mcp = rpcCtx.get("mcp");
    await mcp?.reconnect().catch(() => undefined);
    notifyUpdated("bot-mcp-removed");
    return { snapshot };
  });

  rpcCtx.rpc.method("bot.approvals.resolve", async (raw) => {
    const p = asObject(raw);
    const id = reqString(p, "id");
    const decision = p.decision === "denied" ? "denied" : p.decision === "approved" ? "approved" : undefined;
    if (decision === undefined) {
      throw new RpcError(ErrorCode.InvalidParams, 'decision must be "approved" or "denied"');
    }
    try {
      const resolved = await store.resolveApproval(id, decision);
      notifyUpdated("approval-resolved");
      return { resolved };
    } catch (error) {
      // A provider can fail after the draft became non-retryable.
      notifyUpdated("approval-unconfirmed");
      throw error;
    }
  });

  rpcCtx.rpc.method("bot.approvals.clearHistory", async () => {
    const cleared = await store.clearApprovalHistory();
    notifyUpdated("approvals-cleared");
    return { ok: true, cleared };
  });

  rpcCtx.rpc.method("bot.connector.toggle", async (raw) => {
    const p = asObject(raw);
    await store.toggleConnector(reqString(p, "id"));
    notifyUpdated("connector-toggled");
    return { ok: true };
  });

  rpcCtx.rpc.method("bot.server.configure", async (raw) => {
    const p = asObject(raw);
    if (typeof p.remotePassword === "string") {
      await store.setRemotePassword(p.remotePassword);
    }
    const addFolder =
      p.sharedFolderAdd && typeof p.sharedFolderAdd === "object" && !Array.isArray(p.sharedFolderAdd)
        ? (p.sharedFolderAdd as { path?: unknown; access?: unknown })
        : undefined;
    const virtualServer = await store.configureVirtualServer({
      ...(p.mode === "local" || p.mode === "remote" ? { mode: p.mode as BotServerMode } : {}),
      ...(typeof p.cpuCores === "number" ? { cpuCores: p.cpuCores } : {}),
      ...(typeof p.memoryLimitGb === "number" ? { memoryLimitGb: p.memoryLimitGb } : {}),
      ...(typeof p.diskLimitGb === "number" ? { diskLimitGb: p.diskLimitGb } : {}),
      ...(typeof p.autoSleepIdle === "boolean" ? { autoSleepIdle: p.autoSleepIdle } : {}),
      ...(typeof p.storageDir === "string" ? { storageDir: p.storageDir } : {}),
      ...(typeof p.remoteHost === "string" ? { remoteHost: p.remoteHost } : {}),
      ...(typeof p.remotePort === "number" ? { remotePort: p.remotePort } : {}),
      ...(typeof p.remoteUser === "string" ? { remoteUser: p.remoteUser } : {}),
      ...(typeof p.remoteWorkDir === "string" ? { remoteWorkDir: p.remoteWorkDir } : {}),
      ...(p.remoteAuthMethod === "agent-or-key" || p.remoteAuthMethod === "password"
        ? { remoteAuthMethod: p.remoteAuthMethod as BotRemoteAuthMethod }
        : {}),
      ...(typeof p.remotePrivateKeyPath === "string" ? { remotePrivateKeyPath: p.remotePrivateKeyPath } : {}),
      ...(addFolder && typeof addFolder.path === "string"
        ? { sharedFolderAdd: { path: addFolder.path, access: addFolder.access === "read-only" ? "read-only" : "isolated-copy" } }
        : {}),
      ...(typeof p.sharedFolderRemove === "string" ? { sharedFolderRemove: p.sharedFolderRemove } : {}),
    });
    notifyUpdated("server-configured");
    return { virtualServer };
  });

  rpcCtx.rpc.method("bot.server.action", async (raw) => {
    const p = asObject(raw);
    const action = reqString(p, "action") as BotServerActionKind;
    if (!VALID_SERVER_ACTIONS.has(action)) {
      throw new RpcError(ErrorCode.InvalidParams, `Unknown server action: ${action}`);
    }
    const res = await store.performServerAction(action);
    notifyUpdated("server-action");
    return res;
  });

  rpcCtx.rpc.method("bot.data.reset", async () => {
    const snap = await store.resetAllBotData();
    notifyUpdated("data-reset");
    return snap;
  });

  rpcCtx.rpc.method("bot.handoff.complete", async (raw): Promise<BotHandoffCompleteResult> => {
    const p = asObject(raw);
    const activity = await store.completeHandoff({
      handoffId: reqString(p, "handoffId"),
      ...(p.returnSessionId !== undefined ? { returnSessionId: reqString(p, "returnSessionId") } : {}),
      ...(p.mainSessionId !== undefined ? { mainSessionId: reqString(p, "mainSessionId") } : {}),
      ...(p.requestId !== undefined ? { requestId: reqString(p, "requestId") } : {}),
      title: typeof p.title === "string" ? p.title : undefined,
      summary: reqString(p, "summary", { trim: false }),
    });
    notifyUpdated("handoff-completed");
    return { ok: true, activity };
  });
}
