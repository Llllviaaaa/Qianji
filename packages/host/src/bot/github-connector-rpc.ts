/**
 * JSON-RPC handlers for 1-Click GitHub OAuth (PKCE Loopback, Secretless RFC 8628
 * Device Flow, and Local `gh` CLI / Git Credential Manager Reuse)
 * (`packages/host/src/bot/github-connector-rpc.ts`).
 */
import type { Context } from "@deepseek-ai/cordis";
import type { Credentials } from "@qianji/llm";
import type { Mcp, McpServerConfig } from "@qianji/mcp";
import { ErrorCode } from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import type { McpOAuthTokenStore } from "../mcp-oauth-store.ts";
import { fetchGitHubViewerLogin } from "./connectors/cloud-connectors.ts";
import {
  clearGitHubOAuthClientConfig,
  GITHUB_OAUTH_SERVER_ID,
  inspectGitHubOAuthClientConfig,
  pollGitHubDeviceFlow,
  resolveGitHubOAuthClientConfig,
  runGitHubLoopbackOAuthFlow,
  saveGitHubOAuthClientConfig,
  startGitHubDeviceFlow,
} from "./connectors/github-oauth.ts";
import type { McpOAuthTokenRecord } from "./connectors/mcp-oauth.ts";
import { detectGitCredentialToken, detectGitHubCliToken } from "./connectors/standard-cli-mcp.ts";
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

function buildGitHubMcpConfig(): McpServerConfig {
  return {
    id: GITHUB_OAUTH_SERVER_ID,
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
}

export function registerGitHubConnectorRpcMethods(
  rpcCtx: Context,
  store: BotStateStore,
  mcpOAuthStore: McpOAuthTokenStore,
  notifyUpdated: (reason: string) => void,
): void {
  const getMcp = (): Mcp | undefined => rpcCtx.get("mcp") as Mcp | undefined;
  const getCredentials = (): Credentials | undefined => rpcCtx.get("credentials") as Credentials | undefined;

  const finalizeGitHubConnection = async (
    tokenRecord: McpOAuthTokenRecord,
    accountLogin: string | undefined,
    authMethod: string,
  ) => {
    await mcpOAuthStore.save(GITHUB_OAUTH_SERVER_ID, tokenRecord);
    const serverConfig = buildGitHubMcpConfig();
    await getMcp()?.upsertRuntimeServer(serverConfig).catch(() => undefined);

    const resolvedLogin =
      accountLogin || (await fetchGitHubViewerLogin(undefined, tokenRecord.accessToken).catch(() => undefined));
    const st = await store.ensureLoaded();
    const prevLabel = st.connectorConfigs?.appPolicies?.github?.accountLabel;
    const accountLabel = resolvedLogin ? `@${resolvedLogin}` : prevLabel || "GitHub（已授权）";

    await store.configureProactive({
      github: { enabled: true, token: tokenRecord.accessToken },
      appPolicies: {
        github: {
          connected: true,
          authKind: "oauth",
          accountLabel,
          connectedAt: Date.now(),
          policy: "low-risk-auto",
          backgroundSync: true,
        },
      },
    });
    await store.testConnector("github").catch(() => undefined);
    store.persist();
    const snapshot = await store.snapshot();
    notifyUpdated("connector-github-connected");
    return {
      status: "connected" as const,
      accountLabel,
      authMethod,
      serverConfig,
      snapshot,
    };
  };

  rpcCtx.rpc.method("bot.connector.githubOAuthStatus", async () => {
    try {
      const { status } = await inspectGitHubOAuthClientConfig(getCredentials());
      return { ...status, hasBuiltInOrSavedConfig: status.configured };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.githubOAuthConfigSave", async (raw) => {
    const p = asObject(raw);
    const clientId = optString(p, "clientId");
    const clientSecret = optString(p, "clientSecret");
    const brokerUrl = optString(p, "brokerUrl");
    const clearSecret = p.clearSecret === true;
    if (!clientId && !brokerUrl) {
      throw new RpcError(ErrorCode.InvalidParams, "clientId or brokerUrl must be a non-empty string");
    }
    try {
      const creds = getCredentials();
      await saveGitHubOAuthClientConfig(creds, { clientId, clientSecret, brokerUrl, clearSecret });
      const { status } = await inspectGitHubOAuthClientConfig(creds);
      notifyUpdated("github-oauth-config-updated");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.githubOAuthConfigClear", async () => {
    try {
      const creds = getCredentials();
      await clearGitHubOAuthClientConfig(creds);
      const { status } = await inspectGitHubOAuthClientConfig(creds);
      notifyUpdated("github-oauth-config-cleared");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.githubAutoConnect", async () => {
    try {
      const cli = await detectGitHubCliToken();
      if (cli) {
        return await finalizeGitHubConnection(
          { accessToken: cli.token, tokenType: "Bearer", issuer: "github-cli", tokenEndpoint: "", clientId: "" },
          cli.login,
          "GitHub CLI 登录态",
        );
      }
      const gitCred = await detectGitCredentialToken();
      if (gitCred) {
        return await finalizeGitHubConnection(
          { accessToken: gitCred.token, tokenType: "Bearer", issuer: "git-credential", tokenEndpoint: "", clientId: "" },
          gitCred.login,
          "本机 Git 登录态",
        );
      }
      return { status: "needs_auth" as const };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.githubOAuthConnect", async (raw, ctx) => {
    const p = asObject(raw);
    const forceInteractive = p.forceInteractive === true;
    const clientId = optString(p, "clientId");
    const clientSecret = optString(p, "clientSecret");
    const brokerUrl = optString(p, "brokerUrl");

    try {
      const creds = getCredentials();
      if (clientId || clientSecret || brokerUrl) {
        await saveGitHubOAuthClientConfig(creds, { clientId, clientSecret, brokerUrl });
      }

      if (!forceInteractive) {
        const existing = await mcpOAuthStore.load(GITHUB_OAUTH_SERVER_ID);
        if (existing?.accessToken) {
          const validLogin = await fetchGitHubViewerLogin(undefined, existing.accessToken).catch(() => undefined);
          if (validLogin) {
            return await finalizeGitHubConnection(existing, validLogin, "GitHub 官方 OAuth");
          }
        }
        const cli = await detectGitHubCliToken();
        if (cli) {
          return await finalizeGitHubConnection(
            { accessToken: cli.token, tokenType: "Bearer", issuer: "github-cli", tokenEndpoint: "", clientId: "" },
            cli.login,
            "GitHub CLI 登录态",
          );
        }
        const gitCred = await detectGitCredentialToken();
        if (gitCred) {
          return await finalizeGitHubConnection(
            { accessToken: gitCred.token, tokenType: "Bearer", issuer: "git-credential", tokenEndpoint: "", clientId: "" },
            gitCred.login,
            "本机 Git 登录态",
          );
        }
      }

      const clientCfg = await resolveGitHubOAuthClientConfig(creds);
      if (!clientCfg.clientId && !clientCfg.brokerUrl) {
        return { status: "needs_app_credentials" as const };
      }

      if (clientCfg.brokerUrl || (clientCfg.clientId && clientCfg.clientSecret)) {
        const oauth = await runGitHubLoopbackOAuthFlow(clientCfg, { signal: ctx.signal });
        return await finalizeGitHubConnection(oauth.token, oauth.accountLogin, "GitHub 官方 OAuth 2.0");
      }

      const device = await startGitHubDeviceFlow(clientCfg.clientId ?? "");
      return { status: "device_flow" as const, ...device };
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.githubDeviceFlowPoll", async (raw, ctx) => {
    const p = asObject(raw);
    const flowId = reqString(p, "flowId");
    try {
      const oauth = await pollGitHubDeviceFlow(flowId, { signal: ctx.signal });
      return await finalizeGitHubConnection(oauth.token, oauth.accountLogin, "GitHub 官方 OAuth");
    } catch (err) {
      rethrowRpcError(err);
    }
  });

  rpcCtx.rpc.method("bot.connector.githubOAuthDisconnect", async () => {
    try {
      await mcpOAuthStore.delete(GITHUB_OAUTH_SERVER_ID);
      await getMcp()
        ?.upsertRuntimeServer({
          id: GITHUB_OAUTH_SERVER_ID,
          name: GITHUB_OAUTH_SERVER_ID,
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
      await store.configureProactive({
        github: { enabled: false, token: "" },
        appPolicies: { github: null },
      });
      store.persist();
      const snapshot = await store.snapshot();
      notifyUpdated("connector-github-disconnected");
      return { ok: true, snapshot };
    } catch (err) {
      rethrowRpcError(err);
    }
  });
}
