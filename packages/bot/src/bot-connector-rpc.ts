/**
 * Standard MCP OAuth, diagnostics and tool discovery shared across connectors.
 */
import type { Context } from "@deepseek-ai/cordis";
import type { Mcp, McpServerConfig } from "@qianji/mcp";
import {
  ErrorCode,
  type BotConnectorTestKind,
  type BotMcpDiscoveredTool,
} from "@qianji/protocol";
import { asObject, optString, reqString, rethrowRpcError, RpcError } from "@qianji/rpc";
import type { McpOAuthTokenStore } from "./mcp-oauth-store.ts";
import { runMcpOAuthFlow } from "./connectors/mcp-oauth.ts";
import { accountHandler } from "./connectors/account-handler.ts";
import { profileKeys } from "./connectors/legacy-profiles.ts";
import { accountOwner, presetOwner, validPresetTarget } from "./connectors/oauth-profiles.ts";
import type { BotStateStore } from "./store.ts";

const VALID_CONNECTOR_KINDS = new Set<BotConnectorTestKind>([...profileKeys, "meetings_im", "github"]);

function resolveServerId(connectorId: string, explicitServerId?: string): string {
  if (explicitServerId) return explicitServerId;
  if (connectorId.startsWith("bot-mcp-") || connectorId.startsWith("preset-mcp-")) {
    return connectorId;
  }
  return `preset-mcp-${connectorId}`;
}

export function registerBotConnectorRpcMethods(
  rpcCtx: Context,
  store: BotStateStore,
  mcpOAuthStore: McpOAuthTokenStore,
  notifyUpdated: (reason: string) => void,
): void {
  const getMcp = (): Mcp | undefined => rpcCtx.get("mcp");
  const checkPreset = (serverId: string, connectorId?: string) => {
    if (!store.connectorsHub.native.allowsServer(serverId)) {
      throw new RpcError(ErrorCode.InvalidParams, "连接器插件未启用");
    }
    const provider = presetOwner(serverId);
    if (connectorId && (provider || accountOwner(connectorId)) && serverId !== "preset-mcp-" + connectorId) {
      throw new RpcError(ErrorCode.InvalidParams, "连接器与预设账号不匹配");
    }
    return provider ? store.connectorsHub.native[provider]?.signal : undefined;
  };

  rpcCtx.rpc.method("bot.connector.test", async (raw) => {
    const p = asObject(raw);
    const rawKind = reqString(p, "kind");
    if (!VALID_CONNECTOR_KINDS.has(rawKind as BotConnectorTestKind)) {
      throw new RpcError(ErrorCode.InvalidParams, `Unknown connector kind: ${rawKind}`);
    }
    if (p.provider !== undefined && (p.provider !== "google" || (rawKind !== "email" && rawKind !== "calendar"))) {
      throw new RpcError(ErrorCode.InvalidParams, "连接器与指定账号类型不匹配");
    }
    const target = p.provider === "google" ? (rawKind === "email" ? "gmail" : "google_calendar") : rawKind as BotConnectorTestKind;
    const res = await store.testConnector(target);
    notifyUpdated("connector-tested");
    return res;
  });

  const change = accountHandler(store, undefined, raw => {
    const p = asObject(raw);
    return optString(p, "connectorId", { strict: false }) || reqString(p, "serverId").replace(/^preset-mcp-/, "");
  });
  rpcCtx.rpc.method("bot.connector.oauth", change(async (raw, ctx) => {
    const p = asObject(raw);
    const connectorId = reqString(p, "connectorId");
    const mcpUrl = reqString(p, "mcpUrl");
    const serverId = resolveServerId(connectorId, optString(p, "serverId", { strict: false }));
    const owner = checkPreset(serverId, connectorId);
    if (!validPresetTarget(serverId, mcpUrl)) throw new RpcError(ErrorCode.InvalidParams, "连接器预设地址不匹配");
    const signal = owner ? AbortSignal.any([ctx.signal, owner]) : ctx.signal;
    const trustedReadOnly = p.trustedReadOnly === true;
    const displayName = optString(p, "name", { strict: false }) ?? connectorId;
    const clientId = optString(p, "clientId", { strict: false });
    const clientSecret = optString(p, "clientSecret", { strict: false });
    const scope = optString(p, "scope", { strict: false });
    try {
      const oauth = await runMcpOAuthFlow(mcpUrl, {
        signal,
        ...(clientId ? { clientId } : {}),
        ...(clientSecret ? { clientSecret } : {}),
        ...(scope ? { scope } : {}),
      });
      signal.throwIfAborted();
      await mcpOAuthStore.save(serverId, oauth);
      signal.throwIfAborted();

      const serverConfig: McpServerConfig = {
        id: serverId,
        name: displayName,
        enabled: true,
        transport: "http",
        command: "",
        args: [],
        cwd: "",
        env: {},
        inheritEnvironment: true,
        url: mcpUrl,
        headers: {},
        trustedReadOnly,
      };
      await getMcp()?.upsertRuntimeServer(serverConfig).catch(() => undefined);

      await store.configureProactive({
        appPolicies: {
          [connectorId]: {
            connected: true,
            authKind: "oauth",
            accountLabel: `${oauth.issuer} · OAuth 2.1`,
            connectedAt: Date.now(),
            policy: trustedReadOnly ? "read-only-auto" : "low-risk-auto",
            backgroundSync: true,
          },
        },
      }, signal);
      signal.throwIfAborted();
      if (connectorId === "gmail" || connectorId === "calendar") {
        await store.syncConnectedAccount(connectorId).catch(() => undefined);
      }
      const snapshot = await store.snapshot();
      signal.throwIfAborted();
      notifyUpdated("connector-oauth-connected");
      return {
        ok: true,
        serverId,
        issuer: oauth.issuer,
        serverConfig,
        snapshot,
      };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.oauthSaveBearer", change(async (raw, ctx) => {
    const p = asObject(raw);
    const serverId = reqString(p, "serverId");
    const owner = checkPreset(serverId);
    const token = reqString(p, "token");
    const cleanToken = token.replace(/^Bearer\s+/i, "").trim();
    await mcpOAuthStore.saveStaticBearer(serverId, cleanToken, optString(p, "issuer", { strict: false }) ?? "bearer-token");
    ctx.signal.throwIfAborted();
    owner?.throwIfAborted();
    return { ok: true };
  }));

  rpcCtx.rpc.method("bot.connector.oauthDisconnect", change(async (raw, ctx) => {
    const p = asObject(raw);
    const serverId = reqString(p, "serverId");
    const connectorId = optString(p, "connectorId", { strict: false });
    const owner = checkPreset(serverId, connectorId);
    const signal = owner ? AbortSignal.any([ctx.signal, owner]) : ctx.signal;
    await mcpOAuthStore.delete(serverId);
    signal.throwIfAborted();
    await getMcp()
      ?.upsertRuntimeServer({
        id: serverId,
        name: serverId,
        enabled: false,
        transport: "http",
        command: "",
        args: [],
        cwd: "",
        env: {},
        inheritEnvironment: true,
        url: "",
        headers: {},
        trustedReadOnly: false,
      })
      .catch(() => undefined);
    signal.throwIfAborted();
    if (connectorId) {
      await store.configureProactive({ appPolicies: { [connectorId]: null } }, signal);
    }
    const snapshot = await store.snapshot();
    signal.throwIfAborted();
    notifyUpdated("connector-oauth-disconnected");
    return { ok: true, snapshot };
  }));

  rpcCtx.rpc.method("bot.connector.mcpTools", async (raw) => {
    const p = asObject(raw);
    const serverId = optString(p, "serverId", { strict: false });
    const connectorId = optString(p, "connectorId", { strict: false });
    if (serverId && !store.connectorsHub.native.allowsServer(serverId)) return { tools: [] };
    const tools = rpcCtx.get("tools")?.listDefinitions() ?? [];

    if (serverId) {
      const targetGroup = `mcp_${serverId}`;
      const prefix = `mcp__${serverId.toLowerCase().replace(/[^a-z0-9_-]+/g, "_")}__`;
      const mcpList: BotMcpDiscoveredTool[] = tools
        .filter((t) => t.group === targetGroup)
        .map((t) => ({
          name: t.name,
          rawName: t.name.startsWith(prefix) ? t.name.slice(prefix.length) : t.name,
          description: t.description.replace(/^\[MCP:\s*[^\]]+\]\s*/, ""),
          readOnly: t.readOnly === true,
        }));
      if (mcpList.length > 0 || !connectorId) {
        return { tools: mcpList };
      }
    }

    if (connectorId) {
      const nativeList: BotMcpDiscoveredTool[] = tools
        .filter((t) => t.connectorId === connectorId)
        .map((t) => ({
          name: t.name,
          rawName: t.name,
          description: t.description,
          readOnly: t.readOnly === true,
        }));
      return { tools: nativeList };
    }
    return { tools: [] };
  });
}
