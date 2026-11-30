/**
 * Official GitHub OAuth 2.0 (Loopback S256 PKCE + Optional Cloud Broker)
 * & Authenticated GitHub REST API Engine
 * (`packages/host/src/bot/connectors/github-oauth.ts`).
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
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

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function resolveGitHubApiBase(override?: string): string {
  return (override?.trim() || process.env.QIANJI_GITHUB_API_BASE?.trim() || "https://api.github.com").replace(/\/+$/, "");
}

function readLocalDotEnvVars(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const filePath of [join(process.cwd(), ".env.local"), join(process.cwd(), ".env")]) {
    if (!existsSync(filePath)) continue;
    try {
      for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        const rawVal = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
        if (key && rawVal && out[key] === undefined) out[key] = rawVal;
      }
    } catch {
      // Ignore unreadable local env files.
    }
  }
  return out;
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

async function listenLoopbackPort(server: Server, ports: readonly number[]): Promise<number> {
  let lastErr: unknown;
  for (const candidate of ports) {
    try {
      await new Promise<void>((res, rej) => {
        const onError = (err: Error) => {
          server.off("listening", onListening);
          rej(err);
        };
        const onListening = () => {
          server.off("error", onError);
          res();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(candidate, "127.0.0.1");
      });
      const addr = server.address();
      return typeof addr === "object" && addr ? addr.port : candidate;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("无法绑定本地 GitHub OAuth 回调端口");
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

  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  const state = base64Url(randomBytes(24));
  const scope = GITHUB_OAUTH_SCOPES.join(" ");
  const timeoutMs = options?.timeoutMs ?? 180_000;

  let resolveCallback: ((val: { code: string; redirectUri: string }) => void) | undefined;
  let rejectCallback: ((err: Error) => void) | undefined;
  const codePromise = new Promise<{ code: string; redirectUri: string }>((res, rej) => {
    resolveCallback = res;
    rejectCallback = rej;
  });

  let redirectUri = "";
  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname !== "/oauth/callback") {
      res.writeHead(404).end("Not Found");
      return;
    }
    const errParam = reqUrl.searchParams.get("error");
    const errDesc = reqUrl.searchParams.get("error_description");
    if (errParam) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui,sans-serif;padding:48px;text-align:center"><h2>GitHub 授权未完成</h2><p>${escapeHtml(errDesc || errParam)}</p></body>`,
      );
      rejectCallback?.(new Error(errDesc || errParam));
      return;
    }
    const code = reqUrl.searchParams.get("code");
    const retState = reqUrl.searchParams.get("state");
    if (!code || retState !== state) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><meta charset=\"utf-8\"><body>GitHub OAuth 校验失败（state 不匹配）</body>");
      rejectCallback?.(new Error("GitHub OAuth 回调缺少授权码或 state 校验失败"));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      "<!doctype html><meta charset=\"utf-8\"><body style=\"font-family:system-ui,sans-serif;padding:48px;text-align:center\"><h2>GitHub 账号授权成功，已连接至千机 (Qianji)</h2><p>你可以关闭此页面并返回千机桌面端。</p></body>",
    );
    resolveCallback?.({ code, redirectUri });
  });

  const useEphemeral = Boolean(brokerBase || options?.endpoints || options?.useEphemeralPort);
  const port = await listenLoopbackPort(server, useEphemeral ? [0] : GITHUB_LOOPBACK_PORTS);
  redirectUri = `http://127.0.0.1:${port}/oauth/callback`;

  const timer = setTimeout(() => {
    rejectCallback?.(new Error("浏览器 GitHub 登录授权超时（180 秒），请重试"));
  }, timeoutMs);
  timer.unref?.();

  const onAbort = () => rejectCallback?.(new Error("已取消 GitHub 账号授权"));
  options?.signal?.addEventListener("abort", onAbort, { once: true });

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

    const { code } = await codePromise;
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
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onAbort);
    server.close();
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
  const authHeaders = await oauthStore.headers(GITHUB_OAUTH_SERVER_ID, url);
  if (!authHeaders) {
    throw new Error("GitHub 尚未完成 OAuth 授权或令牌已失效，请重新点击连接");
  }
  const mergedHeaders = (extra: Record<string, string>): Record<string, string> => {
    const base: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "Qianji-Bot",
    };
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        base[k] = v;
      });
    }
    return { ...base, ...extra };
  };

  const firstRes = await fetchImpl(url, {
    ...init,
    headers: mergedHeaders(authHeaders),
    signal: init?.signal ?? AbortSignal.timeout(12_000),
  });
  if (firstRes.status !== 401) return firstRes;

  const retryAuth = await oauthStore.onUnauthorized(GITHUB_OAUTH_SERVER_ID, url);
  if (!retryAuth) return firstRes;
  return fetchImpl(url, {
    ...init,
    headers: mergedHeaders(retryAuth),
    signal: init?.signal ?? AbortSignal.timeout(12_000),
  });
}
