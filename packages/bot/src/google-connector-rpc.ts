import { accountHandler, requestedAccount } from "./connectors/account-handler.ts";
import type { Context } from "@deepseek-ai/cordis";
import type { Credentials } from "@qianji/llm";
import { ErrorCode } from "@qianji/protocol";
import { asObject, optString, reqString, rethrowRpcError, RpcError } from "@qianji/rpc";
import type { McpOAuthTokenStore } from "./mcp-oauth-store.ts";
import type { BotStateStore } from "./store.ts";
import {
  clearGoogleOAuthClientConfig,
  googleOAuthVaultServerId,
  inspectGoogleOAuthClientConfig,
  resolveGoogleOAuthClientConfig,
  runGoogleOAuthFlow,
  saveGoogleOAuthClientConfig,
  type GoogleConnectorId,
} from "./connectors/google-oauth.ts";

export function registerGoogleConnectorRpcMethods(
  rpcCtx: Context,
  store: BotStateStore,
  mcpOAuthStore: McpOAuthTokenStore,
  notifyUpdated: (reason: string) => void,
  lifetime: AbortSignal,
): void {
  const protect = accountHandler(store, lifetime);
  const change = accountHandler(store, lifetime, requestedAccount);
  const getCredentials = (): Credentials | undefined => rpcCtx.get("credentials");

  rpcCtx.rpc.method("bot.connector.googleOAuthStatus", protect(async (_raw, { signal }) => {
    try {
      signal.throwIfAborted();
      const { status } = await inspectGoogleOAuthClientConfig(getCredentials());
      return {
        ...status,
        hasBuiltInOrSavedConfig: status.configured,
      };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.googleOAuthConfigSave", protect(async (raw, { signal }) => {
    const p = asObject(raw);
    const clientId = reqString(p, "clientId");
    const clientSecret = optString(p, "clientSecret", { strict: false });
    const brokerUrl = optString(p, "brokerUrl", { strict: false });
    const clearSecret = p.clearSecret === true;
    try {
      const creds = getCredentials();
      await saveGoogleOAuthClientConfig(creds, { clientId, clientSecret, brokerUrl, clearSecret });
      signal.throwIfAborted();
      const { status } = await inspectGoogleOAuthClientConfig(creds);
      signal.throwIfAborted();
      notifyUpdated("google-oauth-config-updated");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.googleOAuthConfigClear", protect(async (_raw, { signal }) => {
    try {
      const creds = getCredentials();
      await clearGoogleOAuthClientConfig(creds);
      signal.throwIfAborted();
      const { status } = await inspectGoogleOAuthClientConfig(creds);
      signal.throwIfAborted();
      notifyUpdated("google-oauth-config-cleared");
      return { ok: true, ...status };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.googleOAuthConnect", change(async (raw, { signal }) => {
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

      signal.throwIfAborted();
      const vaultKey = googleOAuthVaultServerId(connectorId);
      const existingRecord = !forceInteractive ? await mcpOAuthStore.load(vaultKey) : undefined;

      signal.throwIfAborted();
      let accountEmail: string | undefined;
      if (!existingRecord) {
        const clientCfg = await resolveGoogleOAuthClientConfig(creds);
        signal.throwIfAborted();
        if (!clientCfg.clientId && !clientCfg.brokerUrl) {
          return { status: "needs_app_credentials" };
        }
        const oauth = await runGoogleOAuthFlow(connectorId, clientCfg, {
          signal,
        });
        signal.throwIfAborted();
        const saving = mcpOAuthStore.save(vaultKey, oauth.token);
        signal = AbortSignal.any([signal, mcpOAuthStore.lease(vaultKey)]);
        await saving;
        accountEmail = oauth.accountEmail;
      }

      const st = await store.ensureLoaded();
      signal.throwIfAborted();
      const prev = st.connectorConfigs?.appPolicies?.[connectorId];
      const prevLabel = existingRecord && prev?.authKind === "oauth" ? prev.accountLabel : undefined;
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
      }, signal);
      signal.throwIfAborted();
      if (connectorId === "gmail" || connectorId === "calendar") {
        await store.syncConnectedAccount(connectorId).catch(() => undefined);
      }
      const snapshot = await store.snapshot();
      signal.throwIfAborted();
      notifyUpdated("connector-google-oauth-connected");
      return {
        status: "connected",
        accountLabel,
        snapshot,
      };
    } catch (err) {
      rethrowRpcError(err);
    }
  }));

  rpcCtx.rpc.method("bot.connector.googleOAuthDisconnect", change(async (raw, { signal }) => {
    const p = asObject(raw);
    const rawId = reqString(p, "connectorId");
    if (rawId !== "gmail" && rawId !== "calendar" && rawId !== "google_drive") {
      throw new RpcError(ErrorCode.InvalidParams, `Unsupported Google Workspace connector: ${rawId}`);
    }
    await mcpOAuthStore.delete(googleOAuthVaultServerId(rawId));
    signal.throwIfAborted();
    await store.configureProactive({
      appPolicies: { [rawId]: null },
    }, signal);
    signal.throwIfAborted();
    const snapshot = await store.snapshot();
    signal.throwIfAborted();
    notifyUpdated("connector-google-oauth-disconnected");
    return { ok: true, snapshot };
  }));
}
