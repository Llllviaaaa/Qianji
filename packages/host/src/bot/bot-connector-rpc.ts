/**
 * Standard MCP OAuth 2.1, Google Workspace (`gws mcp`), and GitHub (`gh` CLI + Official MCP)
 * JSON-RPC handlers for Bot Connectors (`packages/host/src/bot/bot-connector-rpc.ts`).
 */
import type { Context } from "@deepseek-ai/cordis";
import type { Credentials } from "@qianji/llm";
import type { Mcp, McpServerConfig } from "@qianji/mcp";
import {
  ErrorCode,
  type BotConnectorTestKind,
  type BotMcpDiscoveredTool,
} from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import type { McpOAuthTokenStore } from "../mcp-oauth-store.ts";
import { asObject, optString, reqString, rethrowRpcError } from "../rpc-params.ts";
import {
  clearGoogleOAuthClientConfig,
  googleOAuthVaultServerId,
  inspectGoogleOAuthClientConfig,
  resolveGoogleOAuthClientConfig,
  runGoogleOAuthFlow,
  saveGoogleOAuthClientConfig,
  type GoogleConnectorId,
} from "./connectors/google-oauth.ts";
import { runMcpOAuthFlow } from "./connectors/mcp-oauth.ts";
import { registerGitHubConnectorRpcMethods } from "./github-connector-rpc.ts";
import type { BotStateStore } from "./store.ts";

const VALID_CONNECTOR_KINDS = new Set<BotConnectorTestKind>([
  "email",
  "calendar",
  "processes",
  "meetings_im",
  "meeting_notes",
  "telegram",
  "feishu",
  "github",
  "notion",
  "slack",
  "custom_webhook",
]);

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
  const getMcp = (): Mcp | undefined => rpcCtx.get("mcp") as Mcp | undefined;
  const getCredentials = (): Credentials | undefined => rpcCtx.get("credentials") as Credentials | undefined;

  rpcCtx.rpc.method("bot.connector.test", async (raw) => {
    const p = asObject(raw);
    const rawKind = reqString(p, "kind");
    if (!VALID_CONNECTOR_KINDS.has(rawKind as BotConnectorTestKind)) {
      throw new RpcError(ErrorCode.InvalidParams, `Unknown connector kind: ${rawKind}`);
    }
    const res = await store.testConnector(rawKind as BotConnectorTestKind);
    notifyUpdated("connector-tested");
    return res;
  });

  rpcCtx.rpc.method("bot.connector.oauth", async (raw, ctx) => {
    const p = asObject(raw);
    const connectorId = reqString(p, "connectorId");
    const mcpUrl = reqString(p, "mcpUrl");
    const serverId = resolveServerId(connectorId, optString(p, "serverId", { strict: false }));
    const trustedReadOnly = p.trustedReadOnly === true;
    const displayName = optString(p, "name", { strict: false }) ?? connectorId;
    const clientId = optString(p, "clientId", { strict: false });
    const clientSecret = optString(p, "clientSecret", { strict: false });
    const scope = optString(p, "scope", { strict: false });
    try {
      const oauth = await runMcpOAuthFlow(mcpUrl, {
        signal: ctx.signal,
        ...(clientId ? { clientId } : {}),
        ...(clientSecret ? { clientSecret } : {}),
        ...(scope ? { scope } : {}),
      });
      await mcpOAuthStore.save(serverId, oauth);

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
      });
      if (connectorId === "gmail" || connectorId === "calendar") {
        await store.collectConnectorDelta().catch(() => undefined);
        store.persist();
      }
      const snapshot = await store.snapshot();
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
  });

  rpcCtx.rpc.method("bot.connector.oauthSaveBearer", async (raw) => {
    const p = asObject(raw);
    const serverId = reqString(p, "serverId");
    const token = reqString(p, "token");
    const cleanToken = token.replace(/^Bearer\s+/i, "").trim();
    await mcpOAuthStore.saveStaticBearer(serverId, cleanToken, optString(p, "issuer", { strict: false }) ?? "bearer-token");
    return { ok: true };
  });

  rpcCtx.rpc.method("bot.connector.oauthDisconnect", async (raw) => {
    const p = asObject(raw);
    const serverId = reqString(p, "serverId");
    const connectorId = optString(p, "connectorId", { strict: false });
    await mcpOAuthStore.delete(serverId);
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
    if (connectorId) {
      await store.configureProactive({ appPolicies: { [connectorId]: null } });
    }
    const snapshot = await store.snapshot();
    notifyUpdated("connector-oauth-disconnected");
    return { ok: true, snapshot };
  });

  rpcCtx.rpc.method("bot.connector.googleOAuthStatus", async () => {
    try {
      const { status } = await inspectGoogleOAuthClientConfig(getCredentials());
      return {
        ...status,
        hasBuiltInOrSavedConfig: status.configured,
      };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.googleOAuthConfigSave", async (raw) => {
    const p = asObject(raw);
    const clientId = reqString(p, "clientId");
    const clientSecret = optString(p, "clientSecret", { strict: false });
    const brokerUrl = optString(p, "brokerUrl", { strict: false });
    const clearSecret = p.clearSecret === true;
    try {
      const creds = getCredentials();
      await saveGoogleOAuthClientConfig(creds, { clientId, clientSecret, brokerUrl, clearSecret });
      const { status } = await inspectGoogleOAuthClientConfig(creds);
      notifyUpdated("google-oauth-config-updated");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.googleOAuthConfigClear", async () => {
    try {
      const creds = getCredentials();
      await clearGoogleOAuthClientConfig(creds);
      const { status } = await inspectGoogleOAuthClientConfig(creds);
      notifyUpdated("google-oauth-config-cleared");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.googleOAuthConnect", async (raw, ctx) => {
    const p = asObject(raw);
    const rawId = reqString(p, "connectorId");
    if (rawId !== "gmail" && rawId !== "calendar" && rawId !== "google_drive") {
      throw new RpcError(ErrorCode.InvalidParams, `Unsupported Google Workspace connector: ${rawId}`);
    }
    const connectorId: GoogleConnectorId = rawId;
    const forceInteractive = p.forceInteractive === true;
    const clientId = optString(p, "clientId", { strict: false });
    const clientSecret = optString(p, "clientSecret", { strict: false });
    const brokerUrl = optString(p, "brokerUrl", { strict: false });

    try {
      const creds = getCredentials();
      if (clientId || clientSecret || brokerUrl) {
        await saveGoogleOAuthClientConfig(creds, { clientId, clientSecret, brokerUrl });
      }

      const vaultKey = googleOAuthVaultServerId(connectorId);
      const existingRecord = !forceInteractive ? await mcpOAuthStore.load(vaultKey) : undefined;

      let accountEmail: string | undefined;
      if (!existingRecord) {
        const clientCfg = await resolveGoogleOAuthClientConfig(creds);
        if (!clientCfg.clientId && !clientCfg.brokerUrl) {
          return { status: "needs_app_credentials" };
        }
        const oauth = await runGoogleOAuthFlow(connectorId, clientCfg, {
          signal: ctx.signal,
        });
        await mcpOAuthStore.save(vaultKey, oauth.token);
        accountEmail = oauth.accountEmail;
      }

      const st = await store.ensureLoaded();
      const prevLabel = st.connectorConfigs?.appPolicies?.[connectorId]?.accountLabel;
      const accountLabel = accountEmail || prevLabel || "Google 账号（OAuth 已授权）";

      await store.configureProactive({
        appPolicies: {
          [connectorId]: {
            connected: true,
            authKind: "oauth",
            accountLabel,
            connectedAt: Date.now(),
            policy: connectorId === "gmail" ? "low-risk-auto" : "read-only-auto",
            backgroundSync: true,
          },
        },
      });
      if (connectorId === "gmail" || connectorId === "calendar") {
        await store.collectConnectorDelta().catch(() => undefined);
        store.persist();
      }
      const snapshot = await store.snapshot();
      notifyUpdated("connector-google-oauth-connected");
      return {
        status: "connected",
        accountLabel,
        snapshot,
      };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.googleOAuthDisconnect", async (raw) => {
    const p = asObject(raw);
    const rawId = reqString(p, "connectorId");
    if (rawId !== "gmail" && rawId !== "calendar" && rawId !== "google_drive") {
      throw new RpcError(ErrorCode.InvalidParams, `Unsupported Google Workspace connector: ${rawId}`);
    }
    await mcpOAuthStore.delete(googleOAuthVaultServerId(rawId));
    await store.configureProactive({
      appPolicies: { [rawId]: null },
      ...(rawId === "gmail" ? { email: { enabled: false } } : {}),
      ...(rawId === "calendar" ? { calendar: { enabled: false } } : {}),
    });
    const snapshot = await store.snapshot();
    notifyUpdated("connector-google-oauth-disconnected");
    return { ok: true, snapshot };
  });

  registerGitHubConnectorRpcMethods(rpcCtx, store, mcpOAuthStore, notifyUpdated);

  rpcCtx.rpc.method("bot.connector.mcpTools", async (raw) => {
    const p = asObject(raw);
    const serverId = optString(p, "serverId", { strict: false });
    const connectorId = optString(p, "connectorId", { strict: false });
    const tools =
      (
        rpcCtx.get("tools") as
          | {
              listDefinitions?: () => Array<{
                name: string;
                description: string;
                group?: string;
                connectorId?: string;
                readOnly?: boolean;
              }>;
            }
          | undefined
      )?.listDefinitions?.() ?? [];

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
