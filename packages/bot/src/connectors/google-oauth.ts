/**
 * Built-in Official Google OAuth 2.0 (Loopback S256 PKCE + Cloud OAuth Broker)
 * & Authenticated Fetch Engine.
 *
 * Mirrors ChatGPT / Grok / Meta Muse native Google connectors:
 * - Zero `*.googleapis.com/mcp` developer endpoints or RFC 7591 DCR failures.
 * - Uses Qianji's built-in Google OAuth Client ID (injected at build time via
 *   `QIANJI_GOOGLE_OAUTH_CLIENT_ID` / `.env` / OS Keychain) or an optional Cloud
 *   OAuth Broker (`QIANJI_GOOGLE_OAUTH_BROKER_URL`) to open `accounts.google.com`
 *   directly in the user's browser and store refreshable tokens in OS Keychain.
 */
import { operationSignal } from "../bot-features.ts";
import type { BotOAuthClientParams } from "@qianji/protocol";
import type { GoogleOAuthConfigSource, GoogleOAuthConfigStatus } from "@qianji/protocol";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Credentials } from "@qianji/llm";
import type { McpOAuthTokenStore } from "../mcp-oauth-store.ts";
import { nativeVaultKey, type GoogleConnectorId } from "./oauth-profiles.ts";
import {
  defaultOpenSystemBrowser,
  type BrowserOpener,
  type McpOAuthResult,
} from "./mcp-oauth.ts";
import {
  clearOAuthClientOverride,
  createPkceChallenge,
  fetchWithOAuthRetry,
  readLocalDotEnvVars,
  saveOAuthClientOverride,
  startOAuthLoopbackServer,
  type OAuthClientVaultKeys,
} from "./oauth-shared.ts";

declare const QIANJI_BUILTIN_GOOGLE_CLIENT_ID: string | undefined;
declare const QIANJI_BUILTIN_GOOGLE_CLIENT_SECRET: string | undefined;
declare const QIANJI_BUILTIN_GOOGLE_BROKER_URL: string | undefined;

export type { GoogleConnectorId };

export const GOOGLE_CLIENT_ID_VAULT_KEY = "google-oauth/client-id";
export const GOOGLE_CLIENT_SECRET_VAULT_KEY = "google-oauth/client-secret";
export const GOOGLE_BROKER_URL_VAULT_KEY = "google-oauth/broker-url";

export const GOOGLE_CONNECTOR_SCOPES: Readonly<Record<GoogleConnectorId, readonly string[]>> = {
  gmail: [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/gmail.send",
  ],
  calendar: [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/calendar.readonly",
  ],
  google_drive: [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/drive.readonly",
  ],
};

export interface GoogleOAuthClientConfig {
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly brokerUrl?: string;
}

export interface GoogleOAuthEndpoints {
  readonly authorizationEndpoint?: string;
  readonly tokenEndpoint?: string;
  readonly userInfoEndpoint?: string;
  readonly gmailProfileEndpoint?: string;
}

export function googleOAuthVaultServerId(connectorId: GoogleConnectorId): string {
  const key = nativeVaultKey(connectorId);
  if (!key) throw new Error("Google 账号类型无效");
  return key;
}

function readInstalledGoogleSecretFile(): { clientId?: string; clientSecret?: string } {
  const home = homedir();
  const appData = process.env.APPDATA;
  const dirs = [
    join(home, ".config", "qianji"),
    join(home, ".config", "gws"),
    ...(appData ? [join(appData, "qianji"), join(appData, "gws")] : []),
  ];
  for (const dir of dirs) {
    const file = join(dir, "client_secret.json");
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as {
        installed?: { client_id?: string; client_secret?: string };
        web?: { client_id?: string; client_secret?: string };
      };
      const node = parsed.installed ?? parsed.web;
      if (node?.client_id?.trim()) {
        return {
          clientId: node.client_id.trim(),
          ...(node.client_secret?.trim() ? { clientSecret: node.client_secret.trim() } : {}),
        };
      }
    } catch {
      // Ignore malformed JSON.
    }
  }
  return {};
}

const GOOGLE_VAULT_KEYS: OAuthClientVaultKeys = {
  clientId: GOOGLE_CLIENT_ID_VAULT_KEY,
  clientSecret: GOOGLE_CLIENT_SECRET_VAULT_KEY,
  brokerUrl: GOOGLE_BROKER_URL_VAULT_KEY,
  // Written by the Workspace CLI bridge before native OAuth; still read below.
  legacySecret: ["gws/secret"],
  legacyOther: ["gws/client-id"],
};

export function saveGoogleOAuthClientConfig(credentials: Credentials | undefined, input: BotOAuthClientParams): Promise<void> {
  return saveOAuthClientOverride(credentials, GOOGLE_VAULT_KEYS, input);
}

export function clearGoogleOAuthClientConfig(credentials: Credentials | undefined): Promise<void> {
  return clearOAuthClientOverride(credentials, GOOGLE_VAULT_KEYS);
}

export async function inspectGoogleOAuthClientConfig(
  credentials?: Credentials,
): Promise<{ config: GoogleOAuthClientConfig; status: GoogleOAuthConfigStatus }> {
  const dotEnv = readLocalDotEnvVars();
  const builtinClientId =
    typeof QIANJI_BUILTIN_GOOGLE_CLIENT_ID === "string" ? QIANJI_BUILTIN_GOOGLE_CLIENT_ID.trim() : "";
  const builtinClientSecret =
    typeof QIANJI_BUILTIN_GOOGLE_CLIENT_SECRET === "string" ? QIANJI_BUILTIN_GOOGLE_CLIENT_SECRET.trim() : "";
  const builtinBrokerUrl =
    typeof QIANJI_BUILTIN_GOOGLE_BROKER_URL === "string" ? QIANJI_BUILTIN_GOOGLE_BROKER_URL.trim() : "";

  const vaultBroker = (await credentials?.get(GOOGLE_BROKER_URL_VAULT_KEY).catch(() => undefined))?.trim() ?? "";
  const vaultClientId = (
    (await credentials?.get(GOOGLE_CLIENT_ID_VAULT_KEY).catch(() => undefined)) ||
    (await credentials?.get("gws/client-id").catch(() => undefined)) ||
    ""
  ).trim();
  const vaultClientSecret = (
    (await credentials?.get(GOOGLE_CLIENT_SECRET_VAULT_KEY).catch(() => undefined)) ||
    (await credentials?.get("gws/secret").catch(() => undefined)) ||
    ""
  ).trim();
  const localFile = readInstalledGoogleSecretFile();

  const envBroker = (process.env.QIANJI_GOOGLE_OAUTH_BROKER_URL || dotEnv.QIANJI_GOOGLE_OAUTH_BROKER_URL || "").trim();
  const envClientId = (
    process.env.QIANJI_GOOGLE_OAUTH_CLIENT_ID ||
    process.env.GOOGLE_OAUTH_CLIENT_ID ||
    process.env.GOOGLE_WORKSPACE_CLI_CLIENT_ID ||
    dotEnv.QIANJI_GOOGLE_OAUTH_CLIENT_ID ||
    dotEnv.GOOGLE_OAUTH_CLIENT_ID ||
    ""
  ).trim();
  const envClientSecret = (
    process.env.QIANJI_GOOGLE_OAUTH_CLIENT_SECRET ||
    process.env.GOOGLE_OAUTH_CLIENT_SECRET ||
    process.env.GOOGLE_WORKSPACE_CLI_CLIENT_SECRET ||
    dotEnv.QIANJI_GOOGLE_OAUTH_CLIENT_SECRET ||
    dotEnv.GOOGLE_OAUTH_CLIENT_SECRET ||
    ""
  ).trim();

  // Keychain overrides set via UI take top precedence so users can update/rotate credentials anytime.
  const brokerUrl = vaultBroker || envBroker || builtinBrokerUrl;
  const clientId = vaultClientId || envClientId || builtinClientId || localFile.clientId || "";
  const clientSecret = vaultClientSecret || envClientSecret || builtinClientSecret || localFile.clientSecret || "";
  const hasKeychainOverride = Boolean(vaultClientId || vaultClientSecret || vaultBroker);
  const source: GoogleOAuthConfigSource = hasKeychainOverride
    ? "keychain"
    : envClientId || envBroker
      ? "env"
      : builtinClientId || builtinBrokerUrl
        ? "builtin"
        : localFile.clientId
          ? "local-file"
          : "none";

  return {
    config: {
      ...(clientId ? { clientId } : {}),
      ...(clientSecret ? { clientSecret } : {}),
      ...(brokerUrl ? { brokerUrl } : {}),
    },
    status: {
      configured: Boolean(clientId || brokerUrl),
      source,
      clientId,
      hasClientSecret: Boolean(clientSecret),
      usesBroker: Boolean(brokerUrl),
      hasKeychainOverride,
    },
  };
}

export async function resolveGoogleOAuthClientConfig(
  credentials?: Credentials,
): Promise<GoogleOAuthClientConfig> {
  return (await inspectGoogleOAuthClientConfig(credentials)).config;
}

async function resolveGoogleAccountEmail(
  accessToken: string,
  endpoints?: GoogleOAuthEndpoints,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const userInfoUrl = endpoints?.userInfoEndpoint ?? "https://openidconnect.googleapis.com/v1/userinfo";
  try {
    const res = await fetchImpl(userInfoUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: operationSignal(8_000, signal),
    });
    if (res.ok) {
      const json = (await res.json()) as { email?: string };
      if (typeof json.email === "string" && json.email.includes("@")) {
        return json.email.trim();
      }
    }
  } catch {
    // Fall through to Gmail profile endpoint.
  }
  signal?.throwIfAborted();
  const profileUrl = endpoints?.gmailProfileEndpoint ?? "https://gmail.googleapis.com/gmail/v1/users/me/profile";
  try {
    const res = await fetchImpl(profileUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: operationSignal(8_000, signal),
    });
    if (res.ok) {
      const json = (await res.json()) as { emailAddress?: string };
      if (typeof json.emailAddress === "string" && json.emailAddress.includes("@")) {
        return json.emailAddress.trim();
      }
    }
  } catch {
    // Ignore profile lookup errors.
  }
  return undefined;
}

export async function runGoogleOAuthFlow(
  connectorId: GoogleConnectorId,
  clientConfig: GoogleOAuthClientConfig,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    openBrowser?: BrowserOpener;
    fetchImpl?: typeof fetch;
    endpoints?: GoogleOAuthEndpoints;
  },
): Promise<{ token: McpOAuthResult; accountEmail?: string }> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const brokerBase = clientConfig.brokerUrl?.replace(/\/+$/, "");
  const clientId = clientConfig.clientId?.trim() ?? "";
  if (!brokerBase && !clientId) {
    throw new Error("当前构建未配置千机 Google OAuth Client ID");
  }

  const { verifier, challenge, state } = createPkceChallenge();
  const scope = GOOGLE_CONNECTOR_SCOPES[connectorId].join(" ");
  const loopback = await startOAuthLoopbackServer({
    state,
    timeoutMs: options?.timeoutMs,
    signal: options?.signal,
    messages: {
      errorHeading: "Google 授权未完成",
      stateMismatchBody: "Google OAuth 校验失败（state 不匹配）",
      stateMismatchError: "Google OAuth 回调缺少授权码或 state 校验失败",
      successHeading: "Google 账号授权成功，已连接至千机 (Qianji)",
      successDetail: "你可以关闭此页面并返回千机桌面端。",
      timeoutError: "浏览器 Google 登录授权超时（180 秒），请重试",
      abortError: "已取消 Google 账号授权",
    },
  });
  const { redirectUri } = loopback;

  try {
    const authEndpoint =
      options?.endpoints?.authorizationEndpoint ??
      (brokerBase ? `${brokerBase}/authorize` : "https://accounts.google.com/o/oauth2/v2/auth");
    const tokenEndpoint =
      options?.endpoints?.tokenEndpoint ??
      (brokerBase ? `${brokerBase}/token` : "https://oauth2.googleapis.com/token");

    const authUrl = new URL(authEndpoint);
    authUrl.searchParams.set("response_type", "code");
    if (clientId) authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("scope", scope);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("access_type", "offline");
    authUrl.searchParams.set("prompt", "consent");
    authUrl.searchParams.set("include_granted_scopes", "true");
    if (brokerBase) authUrl.searchParams.set("connector", connectorId);

    const opener = options?.openBrowser ?? defaultOpenSystemBrowser;
    options?.signal?.throwIfAborted();
    await opener(authUrl.toString());

    const { code } = await loopback.codePromise;
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    if (clientId) tokenBody.set("client_id", clientId);
    if (clientConfig.clientSecret) tokenBody.set("client_secret", clientConfig.clientSecret);

    options?.signal?.throwIfAborted();
    const tokenRes = await fetchImpl(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: tokenBody.toString(),
      signal: operationSignal(12_000, options?.signal),
    });
    if (!tokenRes.ok) {
      const text = await tokenRes.text().catch(() => "");
      throw new Error(`Google OAuth 令牌交换失败：HTTP ${tokenRes.status} ${text.slice(0, 180)}`);
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      scope?: string;
      expires_in?: number;
      client_id?: string;
    };
    if (!tokenJson.access_token) {
      throw new Error("Google OAuth 响应缺少 access_token");
    }
    const expiresIn =
      typeof tokenJson.expires_in === "number" && tokenJson.expires_in > 0 ? tokenJson.expires_in : undefined;
    const resolvedClientId = tokenJson.client_id || clientId || "qianji-broker";
    options?.signal?.throwIfAborted();
    const accountEmail = await resolveGoogleAccountEmail(tokenJson.access_token, options?.endpoints, fetchImpl, options?.signal);
    options?.signal?.throwIfAborted();

    return {
      token: {
        accessToken: tokenJson.access_token,
        ...(tokenJson.refresh_token ? { refreshToken: tokenJson.refresh_token } : {}),
        tokenType: tokenJson.token_type || "Bearer",
        scope: tokenJson.scope ?? scope,
        issuer: "https://accounts.google.com",
        tokenEndpoint,
        clientId: resolvedClientId,
        ...(clientConfig.clientSecret ? { clientSecret: clientConfig.clientSecret } : {}),
        ...(expiresIn !== undefined ? { expiresIn, expiresAt: Date.now() + expiresIn * 1_000 } : {}),
      },
      ...(accountEmail ? { accountEmail } : {}),
    };
  } finally {
    loopback.close();
  }
}

export async function googleApiFetch(
  oauthStore: McpOAuthTokenStore,
  connectorId: GoogleConnectorId,
  url: string,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  return fetchWithOAuthRetry({
    oauthStore,
    serverId: googleOAuthVaultServerId(connectorId),
    url,
    missingAuthError: `Google ${connectorId} 尚未完成 OAuth 授权或令牌已失效，请重新点击连接`,
    init,
    fetchImpl,
  });
}
