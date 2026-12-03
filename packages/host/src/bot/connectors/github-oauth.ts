/**
 * Official GitHub OAuth 2.0 (Loopback S256 PKCE + Optional Cloud Broker)
 * & Authenticated GitHub REST API Engine
 * (`packages/host/src/bot/connectors/github-oauth.ts`).
 */
import type { Credentials } from "@qianji/llm";
import type { McpOAuthTokenStore } from "../../mcp-oauth-store.ts";
import { fetchGitHubViewerLogin } from "./cloud-connectors.ts";
import {
  buildGitHubTokenRecord,
  GITHUB_OAUTH_SCOPES,
  pollGitHubDeviceFlow,
  startGitHubDeviceFlow,
  type GitHubDeviceFlowStartResult,
  type GitHubOAuthEndpoints,
} from "./github-device-flow.ts";
import {
  defaultOpenSystemBrowser,
  type BrowserOpener,
  type McpOAuthResult,
} from "./mcp-oauth.ts";
import {
  createPkceChallenge,
  fetchWithOAuthRetry,
  readLocalDotEnvVars,
  startOAuthLoopbackServer,
} from "./oauth-shared.ts";

export {
  GITHUB_OAUTH_SCOPES,
  pollGitHubDeviceFlow,
  startGitHubDeviceFlow,
  type GitHubDeviceFlowStartResult,
  type GitHubOAuthEndpoints,
};

declare const QIANJI_BUILTIN_GITHUB_CLIENT_ID: string | undefined;
declare const QIANJI_BUILTIN_GITHUB_CLIENT_SECRET: string | undefined;
declare const QIANJI_BUILTIN_GITHUB_BROKER_URL: string | undefined;

export const GITHUB_CLIENT_ID_VAULT_KEY = "github-oauth/client-id";
export const GITHUB_CLIENT_SECRET_VAULT_KEY = "github-oauth/client-secret";
export const GITHUB_BROKER_URL_VAULT_KEY = "github-oauth/broker-url";
export const GITHUB_OAUTH_SERVER_ID = "preset-mcp-github";
export const GITHUB_LOOPBACK_PORTS: readonly number[] = [47188, 47189, 47190];

export interface GitHubOAuthClientConfig {
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly brokerUrl?: string;
}

export type GitHubOAuthConfigSource = "keychain" | "env" | "builtin" | "none";

export interface GitHubOAuthConfigStatus {
  readonly configured: boolean;
  readonly source: GitHubOAuthConfigSource;
  readonly clientId: string;
  readonly hasClientSecret: boolean;
  readonly usesBroker: boolean;
  readonly hasKeychainOverride: boolean;
}

function resolveGitHubApiBase(override?: string): string {
  return (override?.trim() || process.env.QIANJI_GITHUB_API_BASE?.trim() || "https://api.github.com").replace(/\/+$/, "");
}

export async function saveGitHubOAuthClientConfig(
  credentials: Credentials | undefined,
  input: { clientId?: string; clientSecret?: string; brokerUrl?: string; clearSecret?: boolean },
): Promise<void> {
  if (!credentials?.writable) return;
  if (input.clientId?.trim()) {
    await credentials.set(GITHUB_CLIENT_ID_VAULT_KEY, input.clientId.trim()).catch(() => undefined);
  }
  if (input.clearSecret) {
    await credentials.delete(GITHUB_CLIENT_SECRET_VAULT_KEY).catch(() => false);
  } else if (input.clientSecret?.trim()) {
    await credentials.set(GITHUB_CLIENT_SECRET_VAULT_KEY, input.clientSecret.trim()).catch(() => undefined);
  }
  if (input.brokerUrl?.trim()) {
    await credentials.set(GITHUB_BROKER_URL_VAULT_KEY, input.brokerUrl.trim()).catch(() => undefined);
  }
}

export async function clearGitHubOAuthClientConfig(credentials: Credentials | undefined): Promise<void> {
  if (!credentials?.writable) return;
  for (const key of [GITHUB_CLIENT_ID_VAULT_KEY, GITHUB_CLIENT_SECRET_VAULT_KEY, GITHUB_BROKER_URL_VAULT_KEY]) {
    await credentials.delete(key).catch(() => false);
  }
}

export async function inspectGitHubOAuthClientConfig(
  credentials?: Credentials,
): Promise<{ config: GitHubOAuthClientConfig; status: GitHubOAuthConfigStatus }> {
  const dotEnv = readLocalDotEnvVars();
  const builtinClientId = typeof QIANJI_BUILTIN_GITHUB_CLIENT_ID === "string" ? QIANJI_BUILTIN_GITHUB_CLIENT_ID.trim() : "";
  const builtinClientSecret =
    typeof QIANJI_BUILTIN_GITHUB_CLIENT_SECRET === "string" ? QIANJI_BUILTIN_GITHUB_CLIENT_SECRET.trim() : "";
  const builtinBrokerUrl =
    typeof QIANJI_BUILTIN_GITHUB_BROKER_URL === "string" ? QIANJI_BUILTIN_GITHUB_BROKER_URL.trim() : "";

  const vaultBroker = (await credentials?.get(GITHUB_BROKER_URL_VAULT_KEY).catch(() => undefined))?.trim() ?? "";
  const vaultClientId = (await credentials?.get(GITHUB_CLIENT_ID_VAULT_KEY).catch(() => undefined))?.trim() ?? "";
  const vaultClientSecret = (await credentials?.get(GITHUB_CLIENT_SECRET_VAULT_KEY).catch(() => undefined))?.trim() ?? "";

  const envBroker = (process.env.QIANJI_GITHUB_OAUTH_BROKER_URL || dotEnv.QIANJI_GITHUB_OAUTH_BROKER_URL || "").trim();
  const envClientId = (
    process.env.QIANJI_GITHUB_OAUTH_CLIENT_ID ||
    process.env.GITHUB_OAUTH_CLIENT_ID ||
    dotEnv.QIANJI_GITHUB_OAUTH_CLIENT_ID ||
    dotEnv.GITHUB_OAUTH_CLIENT_ID ||
    ""
  ).trim();
  const envClientSecret = (
    process.env.QIANJI_GITHUB_OAUTH_CLIENT_SECRET ||
    process.env.GITHUB_OAUTH_CLIENT_SECRET ||
    dotEnv.QIANJI_GITHUB_OAUTH_CLIENT_SECRET ||
    dotEnv.GITHUB_OAUTH_CLIENT_SECRET ||
    ""
  ).trim();

  const brokerUrl = vaultBroker || envBroker || builtinBrokerUrl;
  const clientId = vaultClientId || envClientId || builtinClientId;
  const clientSecret = vaultClientSecret || envClientSecret || builtinClientSecret;
  const hasKeychainOverride = Boolean(vaultClientId || vaultClientSecret || vaultBroker);
  const source: GitHubOAuthConfigSource = hasKeychainOverride
    ? "keychain"
    : envClientId || envBroker
      ? "env"
      : builtinClientId || builtinBrokerUrl
        ? "builtin"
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

export async function resolveGitHubOAuthClientConfig(credentials?: Credentials): Promise<GitHubOAuthClientConfig> {
  return (await inspectGitHubOAuthClientConfig(credentials)).config;
}

export async function runGitHubLoopbackOAuthFlow(
  clientConfig: GitHubOAuthClientConfig,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    openBrowser?: BrowserOpener;
    fetchImpl?: typeof fetch;
    endpoints?: GitHubOAuthEndpoints;
    useEphemeralPort?: boolean;
  },
): Promise<{ token: McpOAuthResult; accountLogin?: string }> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const brokerBase = clientConfig.brokerUrl?.replace(/\/+$/, "");
  const clientId = clientConfig.clientId?.trim() ?? "";
  if (!brokerBase && !clientId) {
    throw new Error("当前构建未配置千机 GitHub OAuth Client ID");
  }

  const { verifier, challenge, state } = createPkceChallenge();
  const scope = GITHUB_OAUTH_SCOPES.join(" ");
  const useEphemeral = Boolean(brokerBase || options?.endpoints || options?.useEphemeralPort);
  const loopback = await startOAuthLoopbackServer({
    state,
    ports: useEphemeral ? [0] : GITHUB_LOOPBACK_PORTS,
    timeoutMs: options?.timeoutMs,
    signal: options?.signal,
    messages: {
      errorHeading: "GitHub 授权未完成",
      stateMismatchBody: "GitHub OAuth 校验失败（state 不匹配）",
      stateMismatchError: "GitHub OAuth 回调缺少授权码或 state 校验失败",
      successHeading: "GitHub 账号授权成功，已连接至千机 (Qianji)",
      successDetail: "你可以关闭此页面并返回千机桌面端。",
      timeoutError: "浏览器 GitHub 登录授权超时（180 秒），请重试",
      abortError: "已取消 GitHub 账号授权",
      portBindError: "无法绑定本地 GitHub OAuth 回调端口",
    },
  });
  const { redirectUri } = loopback;

  try {
    const authEndpoint =
      options?.endpoints?.authorizationEndpoint ??
      (brokerBase ? `${brokerBase}/authorize` : "https://github.com/login/oauth/authorize");
    const tokenEndpoint =
      options?.endpoints?.tokenEndpoint ??
      (brokerBase ? `${brokerBase}/token` : "https://github.com/login/oauth/access_token");

    const authUrl = new URL(authEndpoint);
    if (clientId) authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("scope", scope);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    const opener = options?.openBrowser ?? defaultOpenSystemBrowser;
    await opener(authUrl.toString());

    const { code } = await loopback.codePromise;
    const tokenBody = new URLSearchParams({
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    if (clientId) tokenBody.set("client_id", clientId);
    if (clientConfig.clientSecret) tokenBody.set("client_secret", clientConfig.clientSecret);

    const tokenRes = await fetchImpl(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: tokenBody.toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!tokenRes.ok) {
      const text = await tokenRes.text().catch(() => "");
      throw new Error(`GitHub OAuth 令牌交换失败：HTTP ${tokenRes.status} ${text.slice(0, 180)}`);
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      scope?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (tokenJson.error) {
      throw new Error(`GitHub OAuth 授权失败：${tokenJson.error_description || tokenJson.error}`);
    }
    const token = buildGitHubTokenRecord(
      tokenJson,
      scope,
      tokenEndpoint,
      clientId || "qianji-github-broker",
      clientConfig.clientSecret,
    );
    const accountLogin = await fetchGitHubViewerLogin(options?.endpoints?.apiBase, token.accessToken).catch(
      () => undefined,
    );
    return { token, ...(accountLogin ? { accountLogin } : {}) };
  } finally {
    loopback.close();
  }
}

export async function githubApiFetch(
  oauthStore: McpOAuthTokenStore,
  pathOrUrl: string,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : `${resolveGitHubApiBase()}${pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`}`;
  return fetchWithOAuthRetry({
    oauthStore,
    serverId: GITHUB_OAUTH_SERVER_ID,
    url,
    missingAuthError: "GitHub 尚未完成 OAuth 授权或令牌已失效，请重新点击连接",
    defaultHeaders: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Qianji-Bot",
    },
    init,
    fetchImpl,
  });
}
