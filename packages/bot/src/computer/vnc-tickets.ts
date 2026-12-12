/**
 * Short-lived VNC ticket authority & authenticated WebSocket RFB proxy.
 *
 * Keeps upstream `box` / `ExecutionNode` URLs and Bearer keys completely hidden
 * from the renderer WebView: clients only receive 10-minute TTL ticketed URLs
 * (`ws://127.0.0.1:<port>/vnc/desktop/websockify?ticket=<ticket>`).
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createConnection, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { listenOnLoopback } from "@qianji/kernel";
import type { BotUpgradeServer } from "../host-ports.ts";

export const VNC_DESKTOP_UPGRADE_PATH = "/vnc/desktop/websockify";
export const DEFAULT_WS_KEEPALIVE_MS = 20_000;
const DEFAULT_TICKET_TTL_MS = 10 * 60_000;
const TICKET_REUSE_MARGIN_MS = 30_000;
const MAX_PRECONNECT_BUFFER = 64 * 1024;
const WS_HIGH_WATERMARK = 4 * 1024 * 1024;
const WS_LOW_WATERMARK = 1024 * 1024;

export interface VncTicketRecord {
  clientId: string;
  slot: "desktop" | "fork";
  expiresAt: number;
}

export function formatVncRejectionLog(rawUrl: string | undefined, origin: string | undefined, reason: string): string {
  const pathOnly = (rawUrl ?? "/").split("?")[0]?.replace(/[^\x21-\x7e]/g, "?").slice(0, 120) || "-";
  const shownOrigin = typeof origin === "string" ? origin.replace(/[^\x21-\x7e]/g, "?").slice(0, 120) : "-";
  const cleanReason = reason.replace(/[\r\n]+/g, " ").slice(0, 160);
  return `[bot-vnc] websocket upgrade rejected: ${cleanReason} path=${pathOnly} origin=${shownOrigin}`;
}

export class VncTickets {
  private readonly tickets = new Map<string, VncTicketRecord>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: { ttlMs?: number; now?: () => number } = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TICKET_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  issue(clientId = "desktop-ui", slot: "desktop" | "fork" = "desktop"): string {
    const now = this.now();
    for (const [token, rec] of this.tickets) {
      if (rec.expiresAt <= now) {
        this.tickets.delete(token);
      } else if (rec.clientId === clientId && rec.slot === slot && rec.expiresAt - now > TICKET_REUSE_MARGIN_MS) {
        return token;
      }
    }
    const token = randomBytes(24).toString("base64url");
    this.tickets.set(token, { clientId, slot, expiresAt: now + this.ttlMs });
    return token;
  }

  validate(ticket: string | null | undefined, slot: "desktop" | "fork" = "desktop"): VncTicketRecord | null {
    if (!ticket) return null;
    const rec = this.tickets.get(ticket);
    if (!rec || rec.slot !== slot || rec.expiresAt <= this.now()) {
      if (rec && rec.expiresAt <= this.now()) this.tickets.delete(ticket);
      return null;
    }
    return rec;
  }

  revokeClient(clientId: string): void {
    for (const [token, rec] of this.tickets) {
      if (rec.clientId === clientId) this.tickets.delete(token);
    }
  }

  revokeAll(): void {
    this.tickets.clear();
  }
}

export type VncUpstreamTarget =
  | { kind: "ws"; wsUrl: string; bearerToken?: string }
  | { kind: "tcp"; host: string; port: number };

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function configureLiveSocket(socket: Duplex): void {
  const netSock = socket as Partial<Socket>;
  netSock.setNoDelay?.(true);
  netSock.setKeepAlive?.(true, 15_000);
  netSock.setTimeout?.(0);
}

function startWsKeepalive(sockets: readonly WebSocket[], intervalMs: number): ReturnType<typeof setInterval> | undefined {
  if (intervalMs <= 0) return undefined;
  const timer = setInterval(() => {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.ping();
        } catch {
          // Ignore closing socket.
        }
      }
    }
  }, intervalMs);
  timer.unref?.();
  return timer;
}

function bridgeClientToUpstreamTcp(
  clientWs: WebSocket,
  target: { host: string; port: number },
  keepaliveMs: number,
  onClose: () => void,
): () => void {
  const tcp: Socket = createConnection({ host: target.host, port: target.port });
  tcp.setNoDelay(true);
  tcp.setKeepAlive(true, 15_000);
  tcp.setTimeout(0);
  let connected = false;
  let queuedBytes = 0;
  const queue: Buffer[] = [];
  let closed = false;
  const keepaliveTimer = startWsKeepalive([clientWs], keepaliveMs);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepaliveTimer !== undefined) clearInterval(keepaliveTimer);
    queue.length = 0;
    if (!tcp.destroyed) tcp.destroy();
    if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
      try { clientWs.close(); } catch { clientWs.terminate(); }
    }
    onClose();
  };

  tcp.once("connect", () => {
    connected = true;
    while (queue.length > 0 && !tcp.destroyed) {
      const next = queue.shift();
      if (next) tcp.write(next);
    }
    queuedBytes = 0;
  });
  tcp.on("data", (chunk: Buffer) => {
    if (clientWs.readyState !== WebSocket.OPEN) return;
    if (clientWs.bufferedAmount > WS_HIGH_WATERMARK && !tcp.isPaused()) tcp.pause();
    clientWs.send(chunk, { binary: true }, (err) => {
      if (err) return cleanup();
      if (tcp.isPaused() && clientWs.bufferedAmount < WS_LOW_WATERMARK) tcp.resume();
    });
  });
  tcp.on("drain", () => { if (clientWs.isPaused) clientWs.resume(); });
  clientWs.on("message", (data: RawData) => {
    const buf = rawDataToBuffer(data);
    if (!connected) {
      if (queuedBytes + buf.length <= MAX_PRECONNECT_BUFFER) {
        queue.push(buf);
        queuedBytes += buf.length;
      }
      return;
    }
    if (!tcp.destroyed && !tcp.write(buf) && !clientWs.isPaused) clientWs.pause();
  });

  tcp.once("end", cleanup);
  tcp.once("close", cleanup);
  tcp.once("error", cleanup);
  clientWs.once("close", cleanup);
  clientWs.once("error", cleanup);
  return cleanup;
}

function bridgeClientToUpstreamWs(
  clientWs: WebSocket,
  target: { wsUrl: string; bearerToken?: string },
  options: { keepaliveMs: number; onConnectError?: () => void },
  onClose: () => void,
): () => void {
  const upstream = new WebSocket(target.wsUrl, {
    headers: target.bearerToken ? { authorization: `Bearer ${target.bearerToken}` } : undefined,
  });
  let closed = false;
  let opened = false;
  let notifiedError = false;
  let queuedBytes = 0;
  const queue: Buffer[] = [];
  const keepaliveTimer = startWsKeepalive([clientWs, upstream], options.keepaliveMs);

  const notifyConnectFailure = () => {
    if (!opened && !notifiedError) {
      notifiedError = true;
      options.onConnectError?.();
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepaliveTimer !== undefined) clearInterval(keepaliveTimer);
    queue.length = 0;
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
      try { upstream.close(); } catch { upstream.terminate(); }
    }
    if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
      try { clientWs.close(); } catch { clientWs.terminate(); }
    }
    onClose();
  };

  upstream.once("open", () => {
    opened = true;
    while (queue.length > 0 && upstream.readyState === WebSocket.OPEN) {
      const next = queue.shift();
      if (next) upstream.send(next, { binary: true });
    }
    queuedBytes = 0;
  });
  upstream.on("message", (data: RawData) => {
    if (clientWs.readyState !== WebSocket.OPEN) return;
    clientWs.send(rawDataToBuffer(data), { binary: true }, (err) => {
      if (err) cleanup();
    });
  });
  clientWs.on("message", (data: RawData) => {
    const buf = rawDataToBuffer(data);
    if (upstream.readyState !== WebSocket.OPEN) {
      if (queuedBytes + buf.length <= MAX_PRECONNECT_BUFFER) {
        queue.push(buf);
        queuedBytes += buf.length;
      }
      return;
    }
    upstream.send(buf, { binary: true }, (err) => {
      if (err) cleanup();
    });
  });

  upstream.once("close", () => {
    notifyConnectFailure();
    cleanup();
  });
  upstream.once("error", () => {
    notifyConnectFailure();
    cleanup();
  });
  clientWs.once("close", cleanup);
  clientWs.once("error", cleanup);
  return cleanup;
}

export class VncWsGateway {
  readonly tickets: VncTickets;
  private readonly wss: WebSocketServer;
  private readonly activeCleanups = new Set<() => void>();
  private readonly keepaliveMs: number;
  private webServer: BotUpgradeServer | undefined;
  private unregisterUpgrade: (() => void) | undefined;
  private fallbackServer: Server | undefined;
  private fallbackPort: number | undefined;
  private opening?: Promise<number | undefined>;
  private readonly lifetime = new AbortController();
  get signal(): AbortSignal { return this.lifetime.signal; }
  private upstreamTarget: VncUpstreamTarget | null = null;
  private upstreamResolver: (() => Promise<VncUpstreamTarget | null>) | undefined;
  private lastRejectionLog: string | null = null;

  constructor(options: { ttlMs?: number; now?: () => number; keepaliveMs?: number } = {}) {
    this.tickets = new VncTickets(options);
    this.keepaliveMs = options.keepaliveMs ?? DEFAULT_WS_KEEPALIVE_MS;
    this.wss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) => (protocols.has("binary") ? "binary" : false),
    });
  }

  get currentUpstreamTarget(): VncUpstreamTarget | null {
    return this.upstreamTarget;
  }

  setUpstreamResolver(fn: (() => Promise<VncUpstreamTarget | null>) | undefined): void {
    this.upstreamResolver = fn;
  }

  get latestRejectionLog(): string | null {
    return this.lastRejectionLog;
  }

  attachWebServer(webServer: BotUpgradeServer | undefined): void {
    if (this.signal.aborted) return;
    this.unregisterUpgrade?.();
    this.unregisterUpgrade = undefined;
    this.webServer = webServer;
    if (webServer) {
      this.unregisterUpgrade = webServer.registerUpgrade({
        path: VNC_DESKTOP_UPGRADE_PATH,
        handler: (req, socket, head) => this.handleUpgrade(req, socket, head),
      });
    }
  }

  setUpstreamTarget(target: VncUpstreamTarget | null): void {
    const prevKey = JSON.stringify(this.upstreamTarget);
    const nextKey = JSON.stringify(target);
    this.upstreamTarget = target;
    if (prevKey !== nextKey) {
      this.revokeAll();
    }
  }

  revokeAll(): void {
    this.tickets.revokeAll();
    for (const cleanup of [...this.activeCleanups]) {
      cleanup();
    }
    this.activeCleanups.clear();
  }

  async ensureUrl(clientId = "desktop-ui"): Promise<string | null> {
    if (this.signal.aborted || (!this.upstreamTarget && !this.upstreamResolver)) return null;
    const port = await this.resolveListeningPort();
    if (port === undefined || this.signal.aborted) return null;
    const ticket = this.tickets.issue(clientId, "desktop");
    return `ws://127.0.0.1:${port}${VNC_DESKTOP_UPGRADE_PATH}?ticket=${encodeURIComponent(ticket)}`;
  }

  private async resolveListeningPort(): Promise<number | undefined> {
    const wsPort = this.webServer?.boundPort();
    if (wsPort !== undefined && wsPort !== null) {
      return wsPort;
    }
    if (this.fallbackPort !== undefined && this.fallbackServer?.listening) {
      return this.fallbackPort;
    }
    return this.opening ??= this.openFallback().finally(() => { this.opening = undefined; });
  }

  private async openFallback(): Promise<number | undefined> {
    const server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    server.on("upgrade", (req, socket, head) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname !== VNC_DESKTOP_UPGRADE_PATH) {
        socket.destroy();
        return;
      }
      void this.handleUpgrade(req, socket, head).catch(() => socket.destroy());
    });
    const port = await listenOnLoopback(server, 0);
    if (this.signal.aborted) {
      server.close();
      return undefined;
    }
    this.fallbackServer = server;
    this.fallbackPort = port;
    return port;
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    const ticket = parsed.searchParams.get("ticket");
    const valid = this.tickets.validate(ticket, "desktop");
    if (!valid) {
      this.lastRejectionLog = formatVncRejectionLog(
        req.url,
        typeof req.headers.origin === "string" ? req.headers.origin : undefined,
        "401 invalid or expired ticket",
      );
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }

    let target = this.upstreamTarget;
    if (!target && this.upstreamResolver) {
      try {
        target = await this.upstreamResolver();
      } catch {
        target = null;
      }
      if (socket.destroyed) return;
    }

    if (this.signal.aborted) { socket.destroy(); return; }
    if (!target) {
      this.lastRejectionLog = formatVncRejectionLog(
        req.url,
        typeof req.headers.origin === "string" ? req.headers.origin : undefined,
        "503 desktop upstream unavailable",
      );
      socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      return;
    }

    configureLiveSocket(socket);
    const resolvedTarget = target;
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      const holder: { cleanup?: () => void } = {};
      const onClosed = () => {
        if (holder.cleanup) this.activeCleanups.delete(holder.cleanup);
      };
      holder.cleanup =
        resolvedTarget.kind === "tcp"
          ? bridgeClientToUpstreamTcp(ws, resolvedTarget, this.keepaliveMs, onClosed)
          : bridgeClientToUpstreamWs(
              ws,
              resolvedTarget,
              {
                keepaliveMs: this.keepaliveMs,
                onConnectError: () => {
                  if (this.upstreamResolver) {
                    void this.upstreamResolver().catch(() => undefined);
                  }
                },
              },
              onClosed,
            );
      this.activeCleanups.add(holder.cleanup);
    });
  }

  async close(): Promise<void> {
    this.lifetime.abort();
    this.upstreamResolver = undefined;
    this.upstreamTarget = null;
    this.revokeAll();
    this.unregisterUpgrade?.();
    this.unregisterUpgrade = undefined;
    this.webServer = undefined;
    if (this.fallbackServer) {
      const srv = this.fallbackServer;
      this.fallbackServer = undefined;
      this.fallbackPort = undefined;
      if (srv.listening) {
        await new Promise<void>((resolveClose) => srv.close(() => resolveClose()));
      }
    }
  }
}
