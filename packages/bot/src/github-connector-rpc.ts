/**
 * JSON-RPC handlers for 1-Click GitHub OAuth (PKCE Loopback, Secretless RFC 8628
 * Device Flow, and Local `gh` CLI / Git Credential Manager Reuse).
 */
import { accountHandler } from "./connectors/account-handler.ts";
import { checkGitHubOAuthTarget, oauthProfiles } from "./connectors/oauth-profiles.ts";
import type { Context } from "@deepseek-ai/cordis";
import type { Credentials } from "@qianji/llm";
import type { Mcp, McpServerConfig } from "@qianji/mcp";
import { ErrorCode } from "@qianji/protocol";
import { asObject, optString, reqString, rethrowRpcError, RpcError } from "@qianji/rpc";
import type { McpOAuthTokenStore } from "./mcp-oauth-store.ts";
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
import { detectGitCredentialToken, detectGitHubCliToken } from "./connectors/github-cli-token.ts";
import type { BotStateStore } from "./store.ts";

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
    url: oauthProfiles.github.mcpUrl,
    headers: {},
    trustedReadOnly: false,
  };
}

export function registerGitHubConnectorRpcMethods(
  rpcCtx: Context,
  store: BotStateStore,
  mcpOAuthStore: McpOAuthTokenStore,
  notifyUpdated: (reason: string) => void,
  lifetime: AbortSignal,
): void {
  const getMcp = (): Mcp | undefined => rpcCtx.get("mcp");
  const protect = accountHandler(store, lifetime);
  const change = accountHandler(store, lifetime, () => oauthProfiles.github.cards[0].id);
  const getCredentials = (): Credentials | undefined => rpcCtx.get("credentials");
  const ensureOfficial = async (signal: AbortSignal) => {
    const state = await store.ensureLoaded();
    signal.throwIfAborted();
    checkGitHubOAuthTarget(state.connectorConfigs?.github?.apiBase);
  };

  const finalizeGitHubConnection = async (
    tokenRecord: McpOAuthTokenRecord,
    accountLogin: string | undefined,
    authMethod: string,
    signal: AbortSignal,
  ) => {
    await ensureOfficial(signal);
    const saving = mcpOAuthStore.save(GITHUB_OAUTH_SERVER_ID, tokenRecord);
    signal = AbortSignal.any([signal, mcpOAuthStore.lease(GITHUB_OAUTH_SERVER_ID)]);
    await saving;
    signal.throwIfAborted();
    const serverConfig = buildGitHubMcpConfig();
    await getMcp()?.upsertRuntimeServer(serverConfig).catch(() => undefined);

    signal.throwIfAborted();
    const resolvedLogin =
      accountLogin || (await fetchGitHubViewerLogin(undefined, tokenRecord.accessToken, signal).catch(() => undefined));
    signal.throwIfAborted();
    const accountLabel = resolvedLogin ? `@${resolvedLogin}` : "GitHub（已授权）";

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
    }, signal);
    signal.throwIfAborted();
    await store.testConnector("github", lifetime).catch(() => undefined);
    signal.throwIfAborted();
    store.persist();
    const snapshot = await store.snapshot();
    signal.throwIfAborted();
    notifyUpdated("connector-github-connected");
    return {
      status: "connected" as const,
      accountLabel,
      authMethod,
      serverConfig,
      snapshot,
    };
  };

  rpcCtx.rpc.method("bot.connector.githubOAuthStatus", protect(async (_raw, { signal }) => {
    try {
      signal.throwIfAborted();
      const { status } = await inspectGitHubOAuthClientConfig(getCredentials());
      return { ...status, hasBuiltInOrSavedConfig: status.configured };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.githubOAuthConfigSave", protect(async (raw, { signal }) => {
    const p = asObject(raw);
    const clientId = optString(p, "clientId", { strict: false });
    const clientSecret = optString(p, "clientSecret", { strict: false });
    const brokerUrl = optString(p, "brokerUrl", { strict: false });
    const clearSecret = p.clearSecret === true;
    if (!clientId && !brokerUrl) {
      throw new RpcError(ErrorCode.InvalidParams, "clientId or brokerUrl must be a non-empty string");
    }
    try {
      const creds = getCredentials();
      await saveGitHubOAuthClientConfig(creds, { clientId, clientSecret, brokerUrl, clearSecret });
      signal.throwIfAborted();
      const { status } = await inspectGitHubOAuthClientConfig(creds);
      signal.throwIfAborted();
      notifyUpdated("github-oauth-config-updated");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.githubOAuthConfigClear", protect(async (_raw, { signal }) => {
    try {
      const creds = getCredentials();
      await clearGitHubOAuthClientConfig(creds);
      signal.throwIfAborted();
      const { status } = await inspectGitHubOAuthClientConfig(creds);
      signal.throwIfAborted();
      notifyUpdated("github-oauth-config-cleared");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.githubAutoConnect", change(async (_raw, { signal }) => {
    try {
      await ensureOfficial(signal);
      const cli = await detectGitHubCliToken(undefined, signal);
      if (cli) {
        return await finalizeGitHubConnection(
          { accessToken: cli.token, tokenType: "Bearer", issuer: "github-cli", tokenEndpoint: "", clientId: "" },
          cli.login,
          "GitHub CLI 登录态", signal,
        );
      }
      const gitCred = await detectGitCredentialToken(undefined, signal);
      if (gitCred) {
        return await finalizeGitHubConnection(
          { accessToken: gitCred.token, tokenType: "Bearer", issuer: "git-credential", tokenEndpoint: "", clientId: "" },
          gitCred.login,
          "本机 Git 登录态", signal,
        );
      }
      return { status: "needs_auth" as const };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.githubOAuthConnect", change(async (raw, { signal }) => {
    const p = asObject(raw);
    const forceInteractive = p.forceInteractive === true;
    const clientId = optString(p, "clientId", { strict: false });
    const clientSecret = optString(p, "clientSecret", { strict: false });
    const brokerUrl = optString(p, "brokerUrl", { strict: false });

    try {
      await ensureOfficial(signal);
      const creds = getCredentials();
      if (clientId || clientSecret || brokerUrl) {
        await saveGitHubOAuthClientConfig(creds, { clientId, clientSecret, brokerUrl });
      }

      signal.throwIfAborted();
      if (!forceInteractive) {
        const existing = await mcpOAuthStore.load(GITHUB_OAUTH_SERVER_ID);
        if (existing?.accessToken) {
          const validLogin = await fetchGitHubViewerLogin(undefined, existing.accessToken, signal).catch(() => undefined);
          if (validLogin) {
            return await finalizeGitHubConnection(existing, validLogin, "GitHub 官方 OAuth", signal);
          }
        }
        const cli = await detectGitHubCliToken(undefined, signal);
        if (cli) {
          return await finalizeGitHubConnection(
            { accessToken: cli.token, tokenType: "Bearer", issuer: "github-cli", tokenEndpoint: "", clientId: "" },
            cli.login,
            "GitHub CLI 登录态", signal,
          );
        }
        const gitCred = await detectGitCredentialToken(undefined, signal);
        if (gitCred) {
          return await finalizeGitHubConnection(
            { accessToken: gitCred.token, tokenType: "Bearer", issuer: "git-credential", tokenEndpoint: "", clientId: "" },
            gitCred.login,
            "本机 Git 登录态", signal,
          );
        }
      }

      signal.throwIfAborted();
      const clientCfg = await resolveGitHubOAuthClientConfig(creds);
      signal.throwIfAborted();
      if (!clientCfg.clientId && !clientCfg.brokerUrl) {
        return { status: "needs_app_credentials" as const };
      }

      if (clientCfg.brokerUrl || (clientCfg.clientId && clientCfg.clientSecret)) {
        const oauth = await runGitHubLoopbackOAuthFlow(clientCfg, { signal });
        return await finalizeGitHubConnection(oauth.token, oauth.accountLogin, "GitHub 官方 OAuth 2.0", signal);
      }

      const device = await startGitHubDeviceFlow(clientCfg.clientId ?? "", { signal, lifetime });
      return { status: "device_flow" as const, ...device };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.githubDeviceFlowPoll", change(async (raw, { signal }) => {
    const p = asObject(raw);
    const flowId = reqString(p, "flowId");
    try {
      const oauth = await pollGitHubDeviceFlow(flowId, { signal, lifetime });
      return await finalizeGitHubConnection(oauth.token, oauth.accountLogin, "GitHub 官方 OAuth", signal);
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.githubOAuthDisconnect", change(async (_raw, { signal }) => {
    try {
      await mcpOAuthStore.delete(GITHUB_OAUTH_SERVER_ID);
      signal.throwIfAborted();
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
      }, signal);
      signal.throwIfAborted();
      store.persist();
      const snapshot = await store.snapshot();
      signal.throwIfAborted();
      notifyUpdated("connector-github-disconnected");
      return { ok: true, snapshot };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));
}
