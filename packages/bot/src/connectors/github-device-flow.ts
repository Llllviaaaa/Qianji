/**
 * Secretless GitHub OAuth Device Flow (RFC 8628) engine.
 */
import type { GitHubDeviceFlowStartResult } from "@qianji/protocol";
import { randomBytes } from "node:crypto";
import { operationSignal } from "../bot-features.ts";
import { fetchGitHubViewerLogin } from "./cloud-connectors.ts";
import { defaultOpenSystemBrowser, type BrowserOpener, type McpOAuthResult } from "./mcp-oauth.ts";
import { base64Url } from "./oauth-shared.ts";

export const GITHUB_OAUTH_SCOPES: readonly string[] = ["repo", "read:org", "read:user"];

export interface GitHubOAuthEndpoints {
  readonly authorizationEndpoint?: string;
  readonly tokenEndpoint?: string;
  readonly deviceCodeEndpoint?: string;
  readonly apiBase?: string;
}

interface PendingGitHubDeviceFlow {
  readonly lifetime?: AbortSignal;
  readonly dispose: () => void;
  readonly clientId: string;
  readonly deviceCode: string;
  readonly interval: number;
  readonly expiresAt: number;
  readonly tokenEndpoint: string;
  readonly apiBase?: string;
}

const pendingDeviceFlows = new Map<string, PendingGitHubDeviceFlow>();

export function buildGitHubTokenRecord(
  tokenJson: {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    scope?: string;
    expires_in?: number;
  },
  fallbackScope: string,
  tokenEndpoint: string,
  clientId: string,
  clientSecret?: string,
): McpOAuthResult {
  if (!tokenJson.access_token) {
    throw new Error("GitHub OAuth 响应缺少 access_token");
  }
  const expiresIn =
    typeof tokenJson.expires_in === "number" && tokenJson.expires_in > 0 ? tokenJson.expires_in : undefined;
  const rawType = tokenJson.token_type?.trim();
  const normalizedType = !rawType || rawType.toLowerCase() === "bearer" ? "Bearer" : rawType;
  return {
    accessToken: tokenJson.access_token,
    ...(tokenJson.refresh_token ? { refreshToken: tokenJson.refresh_token } : {}),
    tokenType: normalizedType,
    scope: tokenJson.scope ?? fallbackScope,
    issuer: "https://github.com",
    tokenEndpoint,
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
    ...(expiresIn !== undefined ? { expiresIn, expiresAt: Date.now() + expiresIn * 1_000 } : {}),
  };
}

export async function startGitHubDeviceFlow(
  clientId: string,
  options?: {
    openBrowser?: BrowserOpener;
    signal?: AbortSignal;
    lifetime?: AbortSignal;
    fetchImpl?: typeof fetch;
    endpoints?: GitHubOAuthEndpoints;
  },
): Promise<GitHubDeviceFlowStartResult> {
  const cleanId = clientId.trim();
  options?.signal?.throwIfAborted();
  options?.lifetime?.throwIfAborted();
  if (!cleanId) throw new Error("缺少 GitHub OAuth Client ID");
  const fetchImpl = options?.fetchImpl ?? fetch;
  const deviceCodeUrl = options?.endpoints?.deviceCodeEndpoint ?? "https://github.com/login/device/code";
  const tokenEndpoint = options?.endpoints?.tokenEndpoint ?? "https://github.com/login/oauth/access_token";

  const body = new URLSearchParams({
    client_id: cleanId,
    scope: GITHUB_OAUTH_SCOPES.join(" "),
  });
  const res = await fetchImpl(deviceCodeUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: body.toString(),
    signal: operationSignal(12_000, options?.signal),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`启动 GitHub 浏览器登录失败：HTTP ${res.status} ${text.slice(0, 180)}`);
  }
  const json = (await res.json()) as {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    error?: string;
    error_description?: string;
  };
  if (json.error || !json.device_code || !json.user_code || !json.verification_uri) {
    throw new Error(
      json.error_description || json.error || "GitHub 设备授权响应缺少必要字段（请确认 OAuth App 已开启 Enable Device Flow）",
    );
  }

  const now = Date.now();
  options?.signal?.throwIfAborted();
  options?.lifetime?.throwIfAborted();
  for (const item of pendingDeviceFlows.values()) {
    if (item.expiresAt <= now) item.dispose();
  }
  const expiresIn = typeof json.expires_in === "number" && json.expires_in > 0 ? json.expires_in : 900;
  const interval = typeof json.interval === "number" && json.interval > 0 ? json.interval : 5;
  const flowId = base64Url(randomBytes(16));
  const lifetime = options?.lifetime;
  const dispose = () => {
    lifetime?.removeEventListener("abort", dispose);
    pendingDeviceFlows.delete(flowId);
  };
  lifetime?.addEventListener("abort", dispose, { once: true });
  pendingDeviceFlows.set(flowId, {
    lifetime, dispose,
    clientId: cleanId,
    deviceCode: json.device_code,
    interval,
    expiresAt: now + expiresIn * 1_000,
    tokenEndpoint,
    ...(options?.endpoints?.apiBase ? { apiBase: options.endpoints.apiBase } : {}),
  });

  const opener = options?.openBrowser ?? defaultOpenSystemBrowser;
  try {
    await opener(json.verification_uri);
    options?.signal?.throwIfAborted();
    lifetime?.throwIfAborted();
  } catch (error) { dispose(); throw error; }

  return {
    flowId,
    userCode: json.user_code,
    verificationUri: json.verification_uri,
    expiresIn,
    interval,
  };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("已取消 GitHub 浏览器授权"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("已取消 GitHub 浏览器授权"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function pollGitHubDeviceFlow(
  flowId: string,
  options?: {
    signal?: AbortSignal;
    lifetime?: AbortSignal;
    fetchImpl?: typeof fetch;
    pollIntervalMs?: number;
  },
): Promise<{ token: McpOAuthResult; accountLogin?: string }> {
  const pending = pendingDeviceFlows.get(flowId);
  if (!pending || pending.lifetime !== options?.lifetime) {
    throw new Error("GitHub 授权会话不存在或已过期，请重新点击连接");
  }
  const fetchImpl = options?.fetchImpl ?? fetch;
  const signal = pending.lifetime && options?.signal ? AbortSignal.any([pending.lifetime, options.signal])
    : pending.lifetime ?? options?.signal;
  let waitMs = options?.pollIntervalMs ?? Math.max(1, pending.interval) * 1_000;

  try {
    while (Date.now() < pending.expiresAt) {
      await sleepAbortable(waitMs, signal);
      const body = new URLSearchParams({
        client_id: pending.clientId,
        device_code: pending.deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      });
      const res = await fetchImpl(pending.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: body.toString(),
        signal: operationSignal(12_000, signal),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`GitHub 授权状态轮询失败：HTTP ${res.status} ${text.slice(0, 180)}`);
      }
      const json = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        token_type?: string;
        scope?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };
      if (json.access_token) {
        const token = buildGitHubTokenRecord(
          json,
          GITHUB_OAUTH_SCOPES.join(" "),
          pending.tokenEndpoint,
          pending.clientId,
        );
        signal?.throwIfAborted();
        const accountLogin = await fetchGitHubViewerLogin(pending.apiBase, token.accessToken, signal).catch(() => undefined);
        signal?.throwIfAborted();
        return { token, ...(accountLogin ? { accountLogin } : {}) };
      }
      if (json.error === "authorization_pending") continue;
      if (json.error === "slow_down") {
        waitMs += 5_000;
        continue;
      }
      if (json.error === "access_denied") {
        throw new Error("你已在 GitHub 网页中拒绝授权");
      }
      if (json.error === "expired_token") {
        throw new Error("GitHub 授权码已过期，请重新点击连接");
      }
      throw new Error(json.error_description || json.error || "GitHub 授权未完成");
    }
    throw new Error("GitHub 授权等待超时，请重新点击连接");
  } finally {
    pending.dispose();
  }
}
