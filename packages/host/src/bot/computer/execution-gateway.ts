/**
 * Execution Node configuration validator, health probe, and single-port
 * `rokbot-execution/v1` authenticated HTTP/WebSocket gateway
 * (`packages/host/src/bot/computer/execution-gateway.ts`).
 */
import { timingSafeEqual } from "node:crypto";
import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import https, { type ServerOptions as HttpsOptions } from "node:https";
import net, { type AddressInfo, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import type {
  BotBoxServicesState,
  BotExecutionNodeConfigInput,
  BotExecutionNodeTestResult,
} from "@qianji/protocol";

export const EXECUTION_NODE_PROTOCOL = "rokbot-execution/v1";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isPrivateNetworkHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (LOOPBACK_HOSTS.has(host) || host.endsWith(".ts.net") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  return false;
}

export interface ValidatedExecutionNodeConfig {
  enabled: boolean;
  name: string;
  url: string;
  privateNetwork: boolean;
  token: string;
}

export function timingSafeTokenEqual(actual: string | undefined, expected: string): boolean {
  if (typeof actual !== "string" || actual.length === 0 || expected.length === 0) return false;
  const bufA = Buffer.from(actual, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function validateExecutionNode(
  input: BotExecutionNodeConfigInput,
  previous: Partial<ValidatedExecutionNodeConfig> = {},
): ValidatedExecutionNodeConfig {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid execution node configuration");
  }
  const enabled = input.enabled ?? previous.enabled ?? false;
  const privateNetwork = input.privateNetwork ?? previous.privateNetwork ?? false;
  if (typeof enabled !== "boolean" || typeof privateNetwork !== "boolean") {
    throw new Error("Invalid execution node boolean flag");
  }
  if (input.name !== undefined && typeof input.name !== "string") {
    throw new Error("Invalid execution node name");
  }
  if (input.token !== undefined && typeof input.token !== "string") {
    throw new Error("Invalid execution node key");
  }

  const name = (input.name ?? previous.name ?? "Bot computer").trim();
  if (name.length === 0 || name.length > 100 || /[\r\n\0]/.test(name)) {
    throw new Error("Execution node name must be 1-100 printable characters");
  }

  let normalizedUrl = String(input.url ?? previous.url ?? "").trim().replace(/\/+$/, "");
  if (normalizedUrl !== "") {
    let parsed: URL;
    try {
      parsed = new URL(normalizedUrl);
    } catch {
      throw new Error("Invalid execution node URL");
    }
    const validScheme = parsed.protocol === "http:" || parsed.protocol === "https:";
    const hasForbiddenParts =
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      /%2f|%5c|%2e/i.test(parsed.pathname);
    if (!validScheme || hasForbiddenParts) {
      throw new Error("Invalid execution node URL");
    }
    if (parsed.protocol !== "https:") {
      if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
        if (!privateNetwork) {
          throw new Error("Use HTTPS or enable private network HTTP for this execution node");
        }
        if (!isPrivateNetworkHost(parsed.hostname)) {
          throw new Error("Private network HTTP is only allowed for RFC1918, Tailscale, .local, or loopback hosts");
        }
      }
    }
    normalizedUrl = parsed.href.replace(/\/+$/, "");
  }

  const urlChanged = normalizedUrl !== (previous.url ?? "");
  const providedToken = input.token?.trim() ?? "";
  const token =
    providedToken !== ""
      ? providedToken
      : urlChanged || input.clearToken === true
        ? ""
        : (previous.token ?? "");

  if (token !== "" && !TOKEN_PATTERN.test(token)) {
    throw new Error("Execution node key must be 32-256 letters, digits, underscores, or hyphens");
  }
  if (enabled && (normalizedUrl === "" || token === "")) {
    throw new Error("Execution node URL and key are required when enabled");
  }

  return { enabled, name, url: normalizedUrl, privateNetwork, token };
}

export async function testExecutionNodeHealth(params: {
  url: string;
  token: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}): Promise<BotExecutionNodeTestResult> {
  const { url, token, timeoutMs = 15_000, fetchFn = fetch } = params;
  if (!url || !token) {
    return { ok: false, error: "Execution node URL and key are required" };
  }
  const target = `${url.replace(/\/+$/, "")}/health`;
  try {
    const response = await fetchFn(target, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { ok: false, status: response.status, error: `Execution node HTTP ${response.status}` };
    }
    const body = (await response.json()) as {
      protocol?: unknown;
      ready?: unknown;
      services?: Partial<BotBoxServicesState>;
    };
    const protocol = typeof body.protocol === "string" ? body.protocol : undefined;
    const services: BotBoxServicesState | undefined = body.services
      ? {
          exec: body.services.exec === true,
          windows: body.services.windows === true,
          desktop: body.services.desktop === true,
          ...(typeof body.services.fork === "boolean" ? { fork: body.services.fork } : {}),
        }
      : undefined;
    const ok = protocol === EXECUTION_NODE_PROTOCOL && body.ready === true;
    return {
      ok,
      status: response.status,
      ...(protocol ? { protocol } : {}),
      ...(services ? { services } : {}),
      ...(!ok ? { error: "Execution node services are not ready" } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Execution node is unavailable",
    };
  }
}

export interface ExecutionGatewayOptions {
  token: string;
  boxHost?: string;
  ports?: {
    exec?: number;
    windows?: number;
    desktop?: number;
    fork?: number;
  };
  tls?: HttpsOptions;
}

export interface ExecutionGatewayHandle {
  readonly server: Server;
  start(port?: number, bind?: string): Promise<AddressInfo>;
  close(): Promise<void>;
}

function sendJsonResponse(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

function probeTcpService(host: string, port: number): Promise<boolean> {
  return new Promise<boolean>((resolveProbe) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolveProbe(ok);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(1_500, () => done(false));
  });
}

function resolveUpstreamRoute(
  rawUrl: string | undefined,
  services: { exec: number; windows: number; desktop: number; fork: number },
): { port: number; path: string } | null {
  const urlStr = rawUrl ?? "/";
  const pathname = urlStr.split("?")[0] ?? "/";
  if (pathname.includes("..") || /%2e|%2f|%5c|\\/i.test(pathname)) return null;
  const match = /^\/(exec|windows|vnc\/(desktop|fork))(\/[^#]*)$/.exec(urlStr);
  if (!match) return null;
  const slot = (match[2] ?? match[1]) as keyof typeof services;
  const path = match[3];
  if (!path) return null;
  return { port: services[slot], path };
}

/**
 * Single-port authenticated reverse proxy matching `rokbot-execution/v1`:
 * routes `/health`, `/exec/*`, `/windows/*`, `/vnc/desktop/*`, and `/vnc/fork/*`.
 */
export function createExecutionGateway(options: ExecutionGatewayOptions): ExecutionGatewayHandle {
  const { token, boxHost = "127.0.0.1", tls } = options;
  if (!TOKEN_PATTERN.test(token)) {
    throw new Error("A 32-256 character execution node key is required");
  }
  if (!/^[A-Za-z0-9.-]+$/.test(boxHost)) {
    throw new Error("Invalid execution desktop hostname");
  }
  const services = {
    exec: options.ports?.exec ?? 1337,
    windows: options.ports?.windows ?? 1339,
    desktop: options.ports?.desktop ?? 6080,
    fork: options.ports?.fork ?? 6081,
  };
  const sockets = new Set<Socket>();
  const isAuthorized = (req: IncomingMessage): boolean =>
    timingSafeTokenEqual(req.headers.authorization, `Bearer ${token}`);

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isAuthorized(req)) {
      req.resume();
      sendJsonResponse(res, 401, { error: "Unauthorized" });
      return;
    }
    if (req.method === "GET" && (req.url === "/health" || req.url === "/healthz")) {
      const [execOk, windowsOk, desktopOk, forkOk] = await Promise.all([
        probeTcpService(boxHost, services.exec),
        probeTcpService(boxHost, services.windows),
        probeTcpService(boxHost, services.desktop),
        probeTcpService(boxHost, services.fork),
      ]);
      sendJsonResponse(res, 200, {
        protocol: EXECUTION_NODE_PROTOCOL,
        ready: execOk && windowsOk && desktopOk,
        services: { exec: execOk, windows: windowsOk, desktop: desktopOk, fork: forkOk },
      });
      return;
    }
    const route = resolveUpstreamRoute(req.url, services);
    const allowedMethod = req.method === "GET" || req.method === "HEAD" || req.method === "POST";
    if (!route || !allowedMethod) {
      req.resume();
      sendJsonResponse(res, 404, { error: "Not found" });
      return;
    }
    const headers: Record<string, string | string[] | undefined> = { ...req.headers };
    delete headers.authorization;
    headers.host = `${boxHost}:${route.port}`;
    const upstream = http.request(
      { host: boxHost, port: route.port, method: req.method, path: route.path, headers },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upRes.headers);
        upRes.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) sendJsonResponse(res, 502, { error: "Execution service unavailable" });
    });
    req.pipe(upstream);
  };

  const callback = (req: IncomingMessage, res: ServerResponse) => {
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) sendJsonResponse(res, 502, { error: "Execution service unavailable" });
    });
  };

  const server = tls ? https.createServer(tls, callback) : http.createServer(callback);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const route = resolveUpstreamRoute(req.url, services);
    if (!isAuthorized(req) || !(req.url ?? "").startsWith("/vnc/") || !route) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    const clientSock = socket as Partial<Socket>;
    clientSock.setNoDelay?.(true);
    clientSock.setKeepAlive?.(true, 15_000);
    clientSock.setTimeout?.(0);
    const upstream = net.connect({ host: boxHost, port: route.port }, () => {
      upstream.setNoDelay(true);
      upstream.setKeepAlive(true, 15_000);
      upstream.setTimeout(0);
      const headerLines = [`GET ${route.path} HTTP/1.1`, `Host: ${boxHost}:${route.port}`];
      for (const [k, v] of Object.entries(req.headers)) {
        const lower = k.toLowerCase();
        if (lower === "host" || lower === "authorization" || v === undefined) continue;
        headerLines.push(`${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
      }
      upstream.write(`${headerLines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  return {
    server,
    async start(port = 8443, bind = "127.0.0.1"): Promise<AddressInfo> {
      await new Promise<void>((resolveStart, rejectStart) => {
        server.once("error", rejectStart);
        server.listen(port, bind, () => {
          server.off("error", rejectStart);
          resolveStart();
        });
      });
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        throw new Error("Execution gateway failed to bind TCP port");
      }
      return addr;
    },
    async close(): Promise<void> {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      if (server.listening) {
        await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      }
    },
  };
}
