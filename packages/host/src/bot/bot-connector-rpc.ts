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
import {
  detectGitHubCliToken,
} from "./connectors/standard-cli-mcp.ts";
import type { BotStateStore } from "./store.ts";

type Params = Record<string, unknown>;

function asObject(raw: unknown): Params {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new RpcError(ErrorCode.InvalidParams, "params must be an object");
  }
  return raw as Params;
}

function reqString(p: Params, key: string): string {
  const val = p[key];
  if (typeof val !== "string" || val.trim() === "") {
    throw new RpcError(ErrorCode.InvalidParams, `${key} must be a non-empty string`);
  }
  return val.trim();
}

function optString(p: Params, key: string): string | undefined {
  const val = p[key];
  return typeof val === "string" && val.trim() !== "" ? val.trim() : undefined;
}

function rethrowRpcError(err: unknown): never {
  if (err instanceof RpcError) throw err;
  throw new RpcError(ErrorCode.InternalError, err instanceof Error ? err.message : String(err));
}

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
    const serverId = resolveServerId(connectorId, optString(p, "serverId"));
    const trustedReadOnly = p.trustedReadOnly === true;
    const displayName = optString(p, "name") ?? connectorId;
    try {
      const oauth = await runMcpOAuthFlow(mcpUrl, {
        signal: ctx.signal,
        ...(optString(p, "clientId") ? { clientId: optString(p, "clientId") } : {}),
        ...(optString(p, "clientSecret") ? { clientSecret: optString(p, "clientSecret") } : {}),
        ...(optString(p, "scope") ? { scope: optString(p, "scope") } : {}),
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
    await mcpOAuthStore.saveStaticBearer(serverId, cleanToken, optString(p, "issuer") ?? "bearer-token");
    return { ok: true };
  });

  rpcCtx.rpc.method("bot.connector.oauthDisconnect", async (raw) => {
    const p = asObject(raw);
    const serverId = reqString(p, "serverId");
    const connectorId = optString(p, "connectorId");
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
    const clientSecret = optString(p, "clientSecret");
    const brokerUrl = optString(p, "brokerUrl");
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
    const clientId = optString(p, "clientId");
    const clientSecret = optString(p, "clientSecret");
    const brokerUrl = optString(p, "brokerUrl");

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

  rpcCtx.rpc.method("bot.connector.githubAutoConnect", async () => {
    try {
      const detected = await detectGitHubCliToken();
      if (!detected) {
        return { status: "needs_auth" };
      }
      const serverId = "preset-mcp-github";
      await mcpOAuthStore.saveStaticBearer(serverId, detected.token, "github-cli");
      const serverConfig: McpServerConfig = {
        id: serverId,
        name: "GitHub",
        enabled: true,
        transport: "http",
        command: "",
        args: [],
        cwd: "",
        env: {},
        inheritEnvironment: true,
        url: "https://api.githubcopilot.com/mcp/",
        headers: {},
        trustedReadOnly: false,
      };
      await getMcp()?.upsertRuntimeServer(serverConfig).catch(() => undefined);

      const accountLabel = detected.login ? `@${detected.login}` : "GitHub CLI";
      await store.configureProactive({
        github: { enabled: true, token: detected.token },
        appPolicies: {
          github: {
            connected: true,
            authKind: "mcp",
            accountLabel,
            connectedAt: Date.now(),
            policy: "low-risk-auto",
            backgroundSync: true,
          },
        },
      });
      await store.testConnector("github").catch(() => undefined);
      const snapshot = await store.snapshot();
      notifyUpdated("connector-github-connected");
      return {
        status: "connected",
        accountLabel,
        serverConfig,
        snapshot,
      };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.mcpTools", async (raw) => {
    const p = asObject(raw);
    const serverId = optString(p, "serverId");
    const connectorId = optString(p, "connectorId");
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
