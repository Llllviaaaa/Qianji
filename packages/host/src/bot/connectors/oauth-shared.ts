/**
 * Shared OAuth 2.0 / 2.1 primitives for Bot Connectors:
 * - RFC 7636 S256 PKCE + base64url encoding
 * - Storing the OAuth app credentials a user typed in Settings
 * - HTML escaping & loopback callback page rendering
 * - Local `.env.local` / `.env` key loader
 * - Loopback HTTP callback server lifecycle (port probing, timeout, abort)
 * - Authenticated `fetch` with single-retry `401 Unauthorized` token refresh
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { Credentials } from "@qianji/llm";
import type { McpOAuthTokenStore } from "../../mcp-oauth-store.ts";

/** Where one provider's user-entered OAuth app credentials live in the keychain. */
export interface OAuthClientVaultKeys {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly brokerUrl: string;
  /** Names an earlier version stored the secret under; removed whenever the secret is. */
  readonly legacySecret?: readonly string[];
  /** Other names an earlier version used; removed when the whole override is. */
  readonly legacyOther?: readonly string[];
}

export interface OAuthClientOverrideInput {
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly brokerUrl?: string;
  readonly clearSecret?: boolean;
}

/** Stores the fields that are filled in. A blank field keeps its stored value; `clearSecret` wins over a new secret. */
export async function saveOAuthClientOverride(
  credentials: Credentials | undefined,
  keys: OAuthClientVaultKeys,
  input: OAuthClientOverrideInput,
): Promise<void> {
  if (!credentials?.writable) return;
  const set = async (key: string, value: string | undefined) => {
    if (value?.trim()) await credentials.set(key, value.trim()).catch(() => undefined);
  };
  await set(keys.clientId, input.clientId);
  if (input.clearSecret) {
    for (const key of [keys.clientSecret, ...(keys.legacySecret ?? [])]) await credentials.delete(key).catch(() => false);
  } else {
    await set(keys.clientSecret, input.clientSecret);
  }
  await set(keys.brokerUrl, input.brokerUrl);
}

export async function clearOAuthClientOverride(
  credentials: Credentials | undefined,
  keys: OAuthClientVaultKeys,
): Promise<void> {
  if (!credentials?.writable) return;
  const all = [keys.clientId, keys.clientSecret, keys.brokerUrl, ...(keys.legacyOther ?? []), ...(keys.legacySecret ?? [])];
  for (const key of all) await credentials.delete(key).catch(() => false);
}

export function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export interface PkceBundle {
  readonly verifier: string;
  readonly challenge: string;
  readonly state: string;
}

/** Generate a fresh S256 PKCE `(verifier, challenge)` pair and CSRF `state` token. */
export function createPkceChallenge(): PkceBundle {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  const state = base64Url(randomBytes(24));
  return { verifier, challenge, state };
}

/** Escape HTML special characters (`&`, `<`, `>`, `"`, `'`) for safe inline interpolation. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Read key-value pairs from `<cwd>/.env.local` (higher precedence) and `<cwd>/.env`. */
export function readLocalDotEnvVars(): Record<string, string> {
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
        if (key && rawVal && out[key] === undefined) {
          out[key] = rawVal;
        }
      }
    } catch {
      // Ignore unreadable local env files.
    }
  }
  return out;
}

/** Render a minimal self-contained UTF-8 HTML response page for OAuth loopback callbacks. */
export function renderOAuthCallbackHtml(heading: string, detail?: string): string {
  const detailHtml = detail !== undefined && detail !== "" ? `<p>${escapeHtml(detail)}</p>` : "";
  return `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui,sans-serif;padding:48px;text-align:center"><h2>${escapeHtml(heading)}</h2>${detailHtml}</body>`;
}

export async function listenLoopbackPort(
  server: Server,
  ports: readonly number[],
  fallbackError = "无法绑定本地 OAuth 回调端口",
): Promise<number> {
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
  throw lastErr instanceof Error ? lastErr : new Error(fallbackError);
}

export interface OAuthLoopbackMessages {
  readonly errorHeading: string;
  readonly stateMismatchBody: string;
  readonly stateMismatchError: string;
  readonly successHeading: string;
  readonly successDetail: string;
  readonly timeoutError: string;
  readonly abortError: string;
  readonly portBindError?: string;
}

export interface OAuthLoopbackOptions {
  readonly state: string;
  readonly ports?: readonly number[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly messages: OAuthLoopbackMessages;
}

export interface OAuthLoopbackSession {
  readonly port: number;
  readonly redirectUri: string;
  readonly codePromise: Promise<{ code: string; redirectUri: string }>;
  readonly close: () => void;
}

/**
 * Start a loopback `127.0.0.1` HTTP server waiting for `/oauth/callback` with
 * CSRF `state` verification, HTML status responses, timeout, and `AbortSignal` cleanup.
 */
export async function startOAuthLoopbackServer(options: OAuthLoopbackOptions): Promise<OAuthLoopbackSession> {
  const { state, messages } = options;
  const ports = options.ports ?? [0];
  const timeoutMs = options.timeoutMs ?? 180_000;

  let resolveCallback: ((value: { code: string; redirectUri: string }) => void) | undefined;
  let rejectCallback: ((err: Error) => void) | undefined;
  const codePromise = new Promise<{ code: string; redirectUri: string }>((res, rej) => {
    resolveCallback = res;
    rejectCallback = rej;
  });
  // Prevent unhandled-rejection noise if the callback/abort settles before the caller awaits `codePromise`.
  codePromise.catch(() => undefined);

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
      res.end(renderOAuthCallbackHtml(messages.errorHeading, errDesc || errParam));
      rejectCallback?.(new Error(errDesc || errParam));
      return;
    }
    const code = reqUrl.searchParams.get("code");
    const retState = reqUrl.searchParams.get("state");
    if (!code || retState !== state) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><body>${escapeHtml(messages.stateMismatchBody)}</body>`);
      rejectCallback?.(new Error(messages.stateMismatchError));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(renderOAuthCallbackHtml(messages.successHeading, messages.successDetail));
    resolveCallback?.({ code, redirectUri });
  });

  const port = await listenLoopbackPort(server, ports, messages.portBindError);
  redirectUri = `http://127.0.0.1:${port}/oauth/callback`;

  const timer = setTimeout(() => {
    rejectCallback?.(new Error(messages.timeoutError));
  }, timeoutMs);
  timer.unref?.();

  const onAbort = () => rejectCallback?.(new Error(messages.abortError));
  if (options.signal?.aborted) {
    onAbort();
  } else {
    options.signal?.addEventListener("abort", onAbort, { once: true });
  }

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
    server.close();
  };

  return { port, redirectUri, codePromise, close };
}

/**
 * Execute an authenticated HTTP request using `McpOAuthTokenStore`, retrying
 * once after `onUnauthorized()` refresh when the server responds with `401`.
 */
export async function fetchWithOAuthRetry(options: {
  oauthStore: McpOAuthTokenStore;
  serverId: string;
  url: string;
  missingAuthError: string;
  defaultHeaders?: Readonly<Record<string, string>>;
  init?: RequestInit;
  fetchImpl?: typeof fetch;
}): Promise<Response> {
  const { oauthStore, serverId, url, missingAuthError, defaultHeaders, init } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const authHeaders = await oauthStore.headers(serverId, url);
  if (!authHeaders) {
    throw new Error(missingAuthError);
  }
  const mergedHeaders = (extra: Record<string, string>): Record<string, string> => {
    const merged = new Headers();
    if (defaultHeaders !== undefined) {
      for (const [k, v] of Object.entries(defaultHeaders)) {
        merged.set(k, v);
      }
    }
    if (init?.headers !== undefined) {
      new Headers(init.headers).forEach((v, k) => {
        merged.set(k, v);
      });
    }
    for (const [k, v] of Object.entries(extra)) {
      merged.set(k, v);
    }
    const out: Record<string, string> = {};
    merged.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  };

  const firstRes = await fetchImpl(url, {
    ...init,
    headers: mergedHeaders(authHeaders),
    signal: init?.signal ?? AbortSignal.timeout(12_000),
  });
  if (firstRes.status !== 401) return firstRes;

  const retryAuth = await oauthStore.onUnauthorized(serverId, url);
  if (!retryAuth) return firstRes;
  return fetchImpl(url, {
    ...init,
    headers: mergedHeaders(retryAuth),
    signal: init?.signal ?? AbortSignal.timeout(12_000),
  });
}
