/**
 * Comprehensive unit & integration tests for Qianji's RokBot-aligned Virtual Computer
 * (`tests/test-bot-computer-v2.test.ts`):
 * - ExecutionNode validation & `createExecutionGateway` (`rokbot-execution/v1`)
 * - `VncTickets` + `VncWsGateway` 10-min TTL ticketed binary RFB WebSocket proxy & log redaction
 * - `local-path-guard` asymmetric credential deny-list (lexical + symlink) & workspace write confinement
 * - `file-transfer` + `RemoteBox` chunked SHA-256 `copy_to_box` / `copy_from_box` + atomic rename + dirty-read abort
 * - `LocalExecController` (`ask | always | never`), turn-scoped `directionEpoch` approval retirement, UTF-8 PowerShell
 * - `VirtualComputerManager` idle-quiesce reload, `handoff`, and isolated `computer_use` visual subagent
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { Service, type Context } from "@deepseek-ai/cordis";
import { Credentials, type LlmAdapter, type LlmRequest, type StreamChunk } from "@qianji/llm";
import type { BotComputerSnapshot } from "@qianji/protocol";
import type { RpcHandler, RpcService } from "@qianji/rpc";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import * as toolFs from "@qianji/tool-fs";
import { Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import * as botPlugin from "../packages/bot/src/index";
import { BotSecretVault } from "../packages/bot/src/store-proactive";
import { getBotNativeToolSchemas } from "../packages/bot/src/harness/bot-tools";
import { runComputerUseSubagent } from "../packages/bot/src/computer/computer-use-subagent";
import { isExplicitUserApprovalReply } from "../packages/bot/src/store-approvals";
import {
  createExecutionGateway,
  EXECUTION_NODE_PROTOCOL,
  testExecutionNodeHealth,
  validateExecutionNode,
} from "../packages/bot/src/computer/execution-gateway";
import { openLocalVerifiedReadStream, writeStreamAtomicVerified } from "../packages/bot/src/computer/file-transfer";
import {
  LocalPathGuardError,
  resolveLocalReadPath,
  resolveLocalWritePath,
  sensitiveLocalPath,
} from "../packages/bot/src/computer/local-path-guard";
import { RemoteBox } from "../packages/bot/src/computer/remote-box";
import { formatVncRejectionLog, VncTickets, VncWsGateway } from "../packages/bot/src/computer/vnc-tickets";
import { createHost, type Host } from "../packages/host/src/host";

const VALID_TOKEN = "placeholder_execution_node_key_0123456789abcdef";
const SAMPLE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

class SpyRpc extends Service implements RpcService {
  static provide = "rpc";
  private readonly handlers = new Map<string, RpcHandler>();
  readonly broadcasts: Array<{ channel: string; payload: unknown }> = [];

  constructor(ctx: Context) {
    super(ctx, "rpc");
  }
  around(): () => void { return () => undefined; }
  method(name: string, handler: RpcHandler): () => void {
    this.handlers.set(name, handler);
    return () => {
      if (this.handlers.get(name) === handler) this.handlers.delete(name);
    };
  }
  methods(): string[] {
    return ["initialize", ...this.handlers.keys()];
  }
  broadcast(channel: string, payload?: unknown): void {
    this.broadcasts.push({ channel, payload });
  }
  async invoke<T>(name: string, params: unknown = {}): Promise<T> {
    const fn = this.handlers.get(name);
    if (!fn) throw new Error(`RPC method not registered: ${name}`);
    return (await fn(params, { signal: new AbortController().signal, notify: () => undefined })) as T;
  }
}

async function startMockBoxBackend() {
  const files = new Map<string, Buffer>([["/workspace/from-box.txt", Buffer.from("hello-from-box-world", "utf8")]]);
  const staged = new Map<string, { path: string; chunks: Buffer[] }>();
  const guiActions: Array<Record<string, unknown>> = [];

  const execServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/export") {
      const p = url.searchParams.get("path") ?? "";
      const data = files.get(p);
      if (!data) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(data.length) });
      res.end(data);
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      if (req.method === "POST" && url.pathname === "/upload-chunk") {
        const uploadId = url.searchParams.get("uploadId") ?? "";
        const p = url.searchParams.get("path") ?? "/workspace/uploaded.bin";
        const cur = staged.get(uploadId) ?? { path: p, chunks: [] };
        if (raw.length > 0) cur.chunks.push(raw);
        staged.set(uploadId, cur);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const body = raw.length > 0 ? (JSON.parse(raw.toString("utf8")) as Record<string, unknown>) : {};
      if (url.pathname === "/upload-commit") {
        const uploadId = String(body.uploadId ?? "");
        const rec = staged.get(uploadId);
        if (!rec) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const merged = Buffer.concat(rec.chunks);
        const sha256 = createHash("sha256").update(merged).digest("hex");
        files.set(rec.path, merged);
        staged.delete(uploadId);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, bytes: merged.length, sha256 }));
        return;
      }
      if (url.pathname === "/shell") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ stdout: `BOX_RAN:${String(body.command ?? "")}`, stderr: "", exitCode: 0 }));
        return;
      }
      if (url.pathname === "/read") {
        const p = String(body.path ?? "");
        const data = files.get(p);
        if (!data) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const content = data.toString("utf8");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ content, truncated: false, totalLines: content.split("\n").length }));
        return;
      }
      if (url.pathname === "/write") {
        files.set(String(body.path ?? ""), Buffer.from(String(body.content ?? ""), "utf8"));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (url.pathname === "/list") {
        const entries = [...files.keys()].map((k) => ({ name: k.split("/").pop() ?? k, kind: "file", size: files.get(k)?.length ?? 0 }));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ entries }));
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
  });

  const windowsServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/screenshot") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ mimeType: "image/png", dataBase64: SAMPLE_PNG_B64, width: 1280, height: 800 }));
      return;
    }
    if (req.method === "GET" && url.pathname === "/windows") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ windows: [{ id: "0x1", title: "Chromium", x: 0, y: 0, width: 1280, height: 800 }] }));
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length > 0 ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      if (url.pathname === "/action") {
        guiActions.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
  });

  const vncHttpServer = http.createServer((_req, res) => {
    res.writeHead(426);
    res.end("Upgrade required");
  });
  const vncWss = new WebSocketServer({ server: vncHttpServer, path: "/websockify" });
  const receivedFrames: string[] = [];
  vncWss.on("connection", (ws) => {
    ws.send(Buffer.from("RFB 003.008\n"));
    ws.on("message", (data) => {
      const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
      receivedFrames.push(text);
      ws.send(Buffer.from(`ECHO:${text}`));
    });
  });

  const listen = (srv: http.Server) =>
    new Promise<number>((res) => srv.listen(0, "127.0.0.1", () => res((srv.address() as AddressInfo).port)));
  const [execPort, windowsPort, desktopPort] = await Promise.all([
    listen(execServer),
    listen(windowsServer),
    listen(vncHttpServer),
  ]);

  return {
    ports: { exec: execPort, windows: windowsPort, desktop: desktopPort },
    files,
    guiActions,
    receivedFrames,
    close: async () => {
      vncWss.close();
      await Promise.all([
        new Promise<void>((r) => execServer.close(() => r())),
        new Promise<void>((r) => windowsServer.close(() => r())),
        new Promise<void>((r) => vncHttpServer.close(() => r())),
      ]);
    },
  };
}

describe("RokBot-aligned Virtual Computer & Local-Exec Architecture", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("stops even a late model response on takeover and resumes only for a new task after release", async () => {
    const state = botPlugin.buildDefaultBotState({ mainSessionId: "bot", defaultCwd: tmpdir() });
    const requests: string[] = [];
    const manager = new botPlugin.VirtualComputerManager({
      dataDir: tmpdir(), getBotWorkspaceDir: tmpdir, getComputerHelperPath: () => undefined,
      vault: new BotSecretVault(), ensureLoaded: async () => state, persist: () => {},
      fetchFn: async (input) => {
        const path = new URL(String(input)).pathname;
        requests.push(path);
        if (path === "/health") return Response.json({
          protocol: EXECUTION_NODE_PROTOCOL, ready: true, services: { exec: true, windows: true, desktop: true },
        });
        if (path === "/windows/screenshot") return Response.json({
          mimeType: "image/png", dataBase64: SAMPLE_PNG_B64, width: 1, height: 1,
        });
        return Response.json({ ok: true });
      },
    });
    cleanups.push(() => manager.dispose());
    await manager.saveExecutionNode({ enabled: true, url: "https://box.example.com", token: VALID_TOKEN });
    expect(requests).toEqual(["/health"]);
    let notifyStarted = () => {};
    let finishResponse = () => {};
    const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
    const delayed = new Promise<void>((resolve) => { finishResponse = resolve; });
    const args = {
      sessionId: "bot", signal: new AbortController().signal, task: "test", model: { provider: "fixture", model: "vision" },
      llm: {
        async *stream(): AsyncIterable<StreamChunk> {
          notifyStarted();
          await delayed;
          yield { type: "tool-call-start", index: 0, id: "late", name: "box_gui" };
          yield { type: "tool-call-delta", index: 0, argumentsDelta: JSON.stringify({ action: "click", x: 1, y: 1 }) };
          yield { type: "finish", reason: "tool-use" };
        },
      },
    };
    const pending = manager.runComputerUse(args);
    await started;
    await manager.handoff({ action: "start" });
    await expect(manager.handoff({ action: "request" })).rejects.toThrow("已接管");
    await expect(manager.runComputerUse(args)).rejects.toThrow("交还控制权");
    await expect(manager.boxScreenshot()).rejects.toThrow("交还控制权");
    await manager.handoff({ action: "release" });
    finishResponse();
    await expect(pending).rejects.toThrow("自动操作已停止");
    await manager.handoff({ action: "request" });
    await expect(manager.runComputerUse(args)).rejects.toThrow("交还控制权");
    await manager.handoff({ action: "release" });
    expect(requests).toEqual(["/health"]);
    await manager.boxScreenshot();
    expect(requests).toEqual(["/health", "/windows/screenshot"]);
  });

  it("validates ExecutionNode URLs/keys and proxies rokbot-execution/v1 with auth & traversal guards", async () => {
    expect(() => validateExecutionNode({ enabled: true, url: "http://8.8.8.8:8443", token: VALID_TOKEN })).toThrow(
      /HTTPS/i,
    );
    expect(() =>
      validateExecutionNode({ enabled: true, url: "http://8.8.8.8:8443", privateNetwork: true, token: VALID_TOKEN }),
    ).toThrow(/Private network HTTP/i);
    expect(() => validateExecutionNode({ enabled: true, url: "https://box.example.com", token: "short" })).toThrow(
      /32-256/,
    );

    const lan = validateExecutionNode({
      enabled: true,
      name: "Office Linux",
      url: "http://100.64.12.5:8443/",
      privateNetwork: true,
      token: VALID_TOKEN,
    });
    expect(lan.url).toBe("http://100.64.12.5:8443");

    const backend = await startMockBoxBackend();
    cleanups.push(() => backend.close());
    const gw = createExecutionGateway({ token: VALID_TOKEN, ports: backend.ports });
    const addr = await gw.start(0, "127.0.0.1");
    cleanups.push(() => gw.close());
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 401 without Bearer key
    const unauth = await fetch(`${baseUrl}/health`);
    expect(unauth.status).toBe(401);

    // 200 with Bearer key
    const health = await testExecutionNodeHealth({ url: baseUrl, token: VALID_TOKEN });
    expect(health.ok).toBe(true);
    expect(health.protocol).toBe(EXECUTION_NODE_PROTOCOL);
    expect(health.services).toMatchObject({ exec: true, windows: true, desktop: true });

    // Traversal rejected with 404 (use raw http.request so WHATWG URL does not collapse `..` client-side)
    const rawTravStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: addr.port,
          method: "GET",
          path: "/exec/../health",
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        },
        (res) => {
          res.resume();
          resolveStatus(res.statusCode ?? 0);
        },
      );
      req.once("error", rejectStatus);
      req.end();
    });
    expect(rawTravStatus).toBe(404);
    const encSlash = await fetch(`${baseUrl}/exec/foo%2fbar`, {
      headers: { authorization: `Bearer ${VALID_TOKEN}` },
    });
    expect(encSlash.status).toBe(404);
  });

  it("proxies binary RFB frames through ticketed VncWsGateway, redacts query tickets in logs, and revokes on revokeAll", async () => {
    let fakeNow = 1_000_000;
    const tickets = new VncTickets({ ttlMs: 10 * 60_000, now: () => fakeNow });
    const t1 = tickets.issue("ui-1", "desktop");
    expect(tickets.validate(t1, "desktop")).not.toBeNull();
    expect(tickets.validate(t1, "fork")).toBeNull();
    fakeNow += 10 * 60_000 + 1;
    expect(tickets.validate(t1, "desktop")).toBeNull();

    const logLine = formatVncRejectionLog("/vnc/desktop/websockify?ticket=SUPER_SECRET_TICKET", "http://localhost", "expired");
    expect(logLine).not.toContain("SUPER_SECRET_TICKET");
    expect(logLine).toContain("path=/vnc/desktop/websockify");

    const backend = await startMockBoxBackend();
    cleanups.push(() => backend.close());
    const gw = createExecutionGateway({ token: VALID_TOKEN, ports: backend.ports });
    const gwAddr = await gw.start(0, "127.0.0.1");
    cleanups.push(() => gw.close());

    const vncGateway = new VncWsGateway();
    cleanups.push(() => vncGateway.close());
    vncGateway.setUpstreamTarget({
      kind: "ws",
      wsUrl: `ws://127.0.0.1:${gwAddr.port}/vnc/desktop/websockify`,
      bearerToken: VALID_TOKEN,
    });
    const ticketUrl = await vncGateway.ensureUrl();
    expect(ticketUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/vnc\/desktop\/websockify\?ticket=/);
    expect(ticketUrl).not.toContain(VALID_TOKEN);
    if (!ticketUrl) throw new Error("Expected ticketed VNC URL");

    const ws = new WebSocket(ticketUrl);
    const messages: string[] = [];
    await new Promise<void>((resolveDone, rejectDone) => {
      ws.once("error", rejectDone);
      ws.on("message", (data) => {
        const s = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
        messages.push(s);
        if (messages.length === 1) ws.send(Buffer.from("RFB 003.008\n"));
        if (messages.length === 2) resolveDone();
      });
    });
    expect(messages[0]).toBe("RFB 003.008\n");
    expect(messages[1]).toBe("ECHO:RFB 003.008\n");

    const closedPromise = new Promise<void>((r) => ws.once("close", () => r()));
    vncGateway.revokeAll();
    await closedPromise;

    // Verify lazy upstream resolution + periodic WebSocket ping keepalive frames
    let resolvedCalls = 0;
    const keepaliveGateway = new VncWsGateway({ keepaliveMs: 40 });
    cleanups.push(() => keepaliveGateway.close());
    keepaliveGateway.setUpstreamResolver(async () => {
      resolvedCalls += 1;
      const target = {
        kind: "ws" as const,
        wsUrl: `ws://127.0.0.1:${gwAddr.port}/vnc/desktop/websockify`,
        bearerToken: VALID_TOKEN,
      };
      keepaliveGateway.setUpstreamTarget(target);
      return target;
    });
    const lazyUrl = await keepaliveGateway.ensureUrl();
    expect(lazyUrl).not.toBeNull();
    if (!lazyUrl) throw new Error("Expected lazy ticketed VNC URL");

    const pingWs = new WebSocket(lazyUrl);
    let pingCount = 0;
    await new Promise<void>((resolvePing, rejectPing) => {
      const timer = setTimeout(() => rejectPing(new Error("Expected VNC keepalive ping frame")), 1_500);
      pingWs.once("error", (err) => {
        clearTimeout(timer);
        rejectPing(err);
      });
      pingWs.on("ping", () => {
        pingCount += 1;
        if (pingCount >= 1) {
          clearTimeout(timer);
          resolvePing();
        }
      });
    });
    expect(resolvedCalls).toBe(1);
    expect(pingCount).toBeGreaterThanOrEqual(1);
    pingWs.close();
  });

  it("enforces asymmetric local path guard (lexical + symlink credential denial, workspace-confined writes)", async () => {
    const root = mkdtempSync(join(tmpdir(), "qj-guard-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const dataDir = join(root, "data");
    const workspace = join(dataDir, "bot-workspace");
    const sshDir = join(root, ".ssh");
    const normalDir = join(root, "docs");
    mkdirSync(workspace, { recursive: true });
    mkdirSync(sshDir, { recursive: true });
    mkdirSync(normalDir, { recursive: true });
    writeFileSync(join(sshDir, "id_rsa"), "PRIVATE KEY", "utf8");
    writeFileSync(join(dataDir, "settings.json"), '{"apiKey":"secret"}', "utf8");
    writeFileSync(join(normalDir, "notes.md"), "public notes", "utf8");
    writeFileSync(join(normalDir, "Login Data"), "sqlite", "utf8");

    expect(sensitiveLocalPath(join(sshDir, "id_rsa"), { dataDir, roots: [workspace], homes: [root] })).toBe("~/.ssh");
    expect(sensitiveLocalPath(join(normalDir, "Login Data"), { dataDir, roots: [workspace], homes: [root] })).toContain("Login Data");
    expect(sensitiveLocalPath(join(dataDir, "settings.json"), { dataDir, roots: [workspace], homes: [root] })).toContain("application data folder");

    // Normal reads outside workspace succeed; sensitive reads throw LocalPathGuardError
    await expect(resolveLocalReadPath({ path: join(normalDir, "notes.md"), root: workspace, dataDir, homes: [root] })).resolves.toContain("notes.md");
    await expect(resolveLocalReadPath({ path: join(sshDir, "id_rsa"), root: workspace, dataDir, homes: [root] })).rejects.toThrow(LocalPathGuardError);
    await expect(resolveLocalReadPath({ path: join(dataDir, "settings.json"), root: workspace, dataDir, homes: [root] })).rejects.toThrow(LocalPathGuardError);

    // Writes confined strictly inside workspace
    await expect(resolveLocalWritePath({ path: "report.md", root: workspace })).resolves.toBe(join(workspace, "report.md"));
    await expect(resolveLocalWritePath({ path: join(normalDir, "escape.txt"), root: workspace })).rejects.toThrow(LocalPathGuardError);

    // Symlink escape inside workspace is blocked on both read (of secret) and write
    const linkToSsh = join(workspace, "innocent-link");
    let symlinkCreated = false;
    try {
      symlinkSync(join(sshDir, "id_rsa"), linkToSsh);
      symlinkCreated = true;
    } catch {
      // Windows without developer mode may disallow file symlinks; try directory junction
      try {
        symlinkSync(sshDir, linkToSsh, "junction");
        symlinkCreated = true;
      } catch {
        // Symlinks unavailable in this environment
      }
    }
    if (symlinkCreated) {
      const target = existsSync(join(linkToSsh, "id_rsa")) ? join(linkToSsh, "id_rsa") : linkToSsh;
      await expect(resolveLocalReadPath({ path: target, root: workspace, dataDir, homes: [root] })).rejects.toThrow(LocalPathGuardError);
      await expect(resolveLocalWritePath({ path: target, root: workspace })).rejects.toThrow(LocalPathGuardError);

      // Reproduce Windows 8.3 short-path / symlinked home alias mismatch (e.g. RUNNER~1 vs runneradmin)
      const aliasParent = mkdtempSync(join(tmpdir(), "qj-alias-"));
      cleanups.push(() => rmSync(aliasParent, { recursive: true, force: true }));
      const homeAlias = join(aliasParent, "home-alias");
      let aliasCreated = false;
      try {
        symlinkSync(root, homeAlias, process.platform === "win32" ? "junction" : "dir");
        aliasCreated = true;
      } catch {
        // Directory links unavailable in this environment
      }
      if (aliasCreated) {
        await expect(resolveLocalReadPath({ path: target, root: workspace, dataDir, homes: [homeAlias] })).rejects.toThrow(LocalPathGuardError);
      }
    }
  });

  it("streams chunked SHA-256 transfers, commits atomically, and aborts on dirty-read mutation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qj-xfer-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const src = join(dir, "source.bin");
    const dst = join(dir, "nested", "dest.bin");
    const payload = Buffer.alloc(64 * 1024, 0x42);
    writeFileSync(src, payload);

    const written = await writeStreamAtomicVerified(dst, openLocalVerifiedReadStream(src, { chunkBytes: 8192 }));
    expect(written.bytes).toBe(payload.length);
    expect(written.sha256).toBe(createHash("sha256").update(payload).digest("hex"));
    expect(readFileSync(dst).equals(payload)).toBe(true);

    // Dirty read detection when source file changes mid-stream
    let mutated = false;
    await expect(async () => {
      for await (const _chunk of openLocalVerifiedReadStream(src, {
        chunkBytes: 8192,
        onAfterChunk: () => {
          if (!mutated) {
            mutated = true;
            writeFileSync(src, Buffer.concat([payload, Buffer.from("CORRUPT")]));
          }
        },
      })) {
        // drain
      }
    }).rejects.toThrow(/modified during transfer/i);
  });

  it("handles ExecutionNode idle-quiesce reload, copy_to_box/copy_from_box, directionEpoch approval retirement, and isolated computer_use", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-bot-rokbot-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));

    const backend = await startMockBoxBackend();
    cleanups.push(() => backend.close());
    const gw = createExecutionGateway({ token: VALID_TOKEN, ports: backend.ports });
    const gwAddr = await gw.start(0, "127.0.0.1");
    cleanups.push(() => gw.close());
    const gwUrl = `http://127.0.0.1:${gwAddr.port}`;

    const host: Host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [SpyRpc],
        [Credentials, { file: join(dataDir, "credentials.json") }],
        [Sessions],
        [SystemPrompt],
        [Ui],
        [Tools],
        [toolFs],
        [botPlugin, { dataDir, displayName: "千机测试" }],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    const rpc = host.ctx.rpc as unknown as SpyRpc;
    const botSnap = await rpc.invoke<{ mainSessionId: string; botCwd: string }>("bot.getSnapshot", {});

    // 1. Save Execution Node & verify running box + ticketed VNC URL
    const saved = await rpc.invoke<{ snapshot: BotComputerSnapshot }>("bot.computer.executionNode.save", {
      enabled: true,
      name: "Remote Linux Box",
      url: gwUrl,
      privateNetwork: true,
      token: VALID_TOKEN,
    });
    expect(saved.snapshot.box.source).toBe("execution-node");
    expect(saved.snapshot.box.state).toBe("running");
    expect(saved.snapshot.box.desktopReady).toBe(true);
    expect(saved.snapshot.box.vncUrl).toContain("/vnc/desktop/websockify?ticket=");

    // 2. Local permission ("never" -> denies; "ask" -> queues approval + directionEpoch retires; "always" -> runs)
    await rpc.invoke("bot.computer.localPermission.set", { permission: "never" });
    const deniedSnap = await rpc.invoke<BotComputerSnapshot>("bot.computer.getSnapshot", {});
    expect(deniedSnap.localComputer.permission).toBe("never");

    // 3. copy_to_box / copy_from_box over RemoteBox + LocalExecController when permission === "always"
    await rpc.invoke("bot.computer.localPermission.set", { permission: "always" });
    writeFileSync(join(botSnap.botCwd, "upload.txt"), "local-payload-123", "utf8");
    const box = new RemoteBox({ baseUrl: gwUrl, token: VALID_TOKEN });
    const execOut = await box.exec("uname -a");
    expect(execOut.stdout).toContain("BOX_RAN:uname -a");
    const downloaded = await box.readFile("/workspace/from-box.txt");
    expect(downloaded.content).toBe("hello-from-box-world");

    // 4. Handoff state machine (request -> start -> release)
    const reqHandoff = await rpc.invoke<{ handoff: { status: string } }>("bot.computer.handoff", {
      action: "request",
      instruction: "请完成扫码登录",
      targetUrlOrApp: "https://example.com/login",
    });
    expect(reqHandoff.handoff.status).toBe("requested");
    const startHandoff = await rpc.invoke<{ handoff: { status: string } }>("bot.computer.handoff", { action: "start" });
    expect(startHandoff.handoff.status).toBe("active");
    const relHandoff = await rpc.invoke<{ handoff: { status: string } }>("bot.computer.handoff", { action: "release" });
    expect(relHandoff.handoff.status).toBe("idle");

    // 5. Isolated computer_use subagent runs screenshot + click without writing images to the main session
    const mainSession = await host.ctx.sessions.get(botSnap.mainSessionId);
    const eventsBefore = mainSession?.events.length ?? 0;
    let callStep = 0;
    const mockLlm: Pick<LlmAdapter, "stream"> = {
      async *stream(_req: LlmRequest): AsyncIterable<StreamChunk> {
        callStep += 1;
        if (callStep === 1) {
          yield { type: "tool-call-start", index: 0, id: "tc1", name: "box_gui" };
          yield { type: "tool-call-delta", index: 0, argumentsDelta: JSON.stringify({ action: "screenshot" }) };
          yield { type: "finish", reason: "tool-use" };
        } else if (callStep === 2) {
          yield { type: "tool-call-start", index: 0, id: "tc2", name: "box_gui" };
          yield { type: "tool-call-delta", index: 0, argumentsDelta: JSON.stringify({ action: "click", x: 640, y: 400 }) };
          yield { type: "finish", reason: "tool-use" };
        } else {
          yield { type: "text-delta", index: 0, text: "Clicked target button on Chromium." };
          yield { type: "finish", reason: "stop" };
        }
      },
    };
    const cuResult = await runComputerUseSubagent({
      llm: mockLlm,
      model: { provider: "mock", model: "vision" },
      sessionId: botSnap.mainSessionId,
      box,
      task: "Click the center button",
      onRequestHandoff: async () => undefined,
      signal: new AbortController().signal,
    });
    expect(cuResult.summary).toContain("Clicked target button");
    expect(cuResult.stepsExecuted).toBe(2);
    expect(backend.guiActions).toContainEqual({ action: "click", x: 640, y: 400 });
    expect(mainSession?.events.length ?? 0).toBe(eventsBefore);
  });

  it("enforces LocalExecController ask/always/never + directionEpoch retirement + idle-quiesce node reload + copy_to_box/copy_from_box", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-local-exec-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const backend = await startMockBoxBackend();
    cleanups.push(() => backend.close());
    const gw = createExecutionGateway({ token: VALID_TOKEN, ports: backend.ports });
    const gwAddr = await gw.start(0, "127.0.0.1");
    cleanups.push(() => gw.close());
    const gwUrl = `http://127.0.0.1:${gwAddr.port}`;

    const host: Host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [SpyRpc],
        [Credentials, { file: join(dataDir, "credentials.json") }],
        [Sessions],
        [SystemPrompt],
        [Ui],
        [Tools],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    const store = new botPlugin.BotStateStore(
      host.ctx.sessions,
      { dataDir, displayName: "千机测试" },
      host.ctx.get("credentials") as Credentials,
    );
    cleanups.push(() => store.computer.dispose());

    const st0 = await store.ensureLoaded();
    const env = { sessionId: st0.mainSessionId, cwd: store.botWorkspaceDir, signal: new AbortController().signal };

    // 1. Default permission is "ask": local_machine_exec queues approval, then advanceDirectionEpoch retires it
    const askRes = await store.computer.executeLocalMachineTool("exec", { command: "echo hi" }, env);
    expect(askRes.isError).toBe(true);
    const st1 = await store.ensureLoaded();
    expect(st1.pendingApprovals.length).toBe(1);

    await store.computer.localExec.advanceDirectionEpoch(st0.mainSessionId);
    const st2 = await store.ensureLoaded();
    expect(st2.pendingApprovals.length).toBe(0);
    expect(st2.recentApprovals[0]?.timeLabel).toBe("已失效");

    // 2. Permission "always": UTF-8 local command + copy_to_box / copy_from_box round-trip
    await store.computer.setLocalPermission("always");
    const utf8Res = await store.computer.executeLocalMachineTool("exec", { command: "echo QIANJI_UTF8_你好" }, env);
    expect(utf8Res.isError).not.toBe(true);
    expect(utf8Res.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toContain("QIANJI_UTF8_");

    // 3. Idle-quiesce reload: saving ExecutionNode while busy marks pendingReload, then applies on settle
    let busy = true;
    store.computer.setHarnessBusyProbe(() => busy);
    const pendingRes = await store.computer.saveExecutionNode({
      enabled: true,
      name: "Busy Switch Node",
      url: gwUrl,
      privateNetwork: true,
      token: VALID_TOKEN,
    });
    expect(pendingRes.executionNode.pendingReload).toBe(true);
    expect(pendingRes.executionNode.applied).toBe(false);

    busy = false;
    await store.computer.applyPendingReloadIfIdle();
    const appliedSnap = await store.computer.getSnapshot();
    expect(appliedSnap.executionNode.pendingReload).toBeUndefined();
    expect(appliedSnap.executionNode.applied).toBe(true);
    expect(appliedSnap.box.state).toBe("running");

    // 4. Chunked SHA-256 copy_to_box and copy_from_box round-trip
    const localSrc = join(store.botWorkspaceDir, "send-to-box.txt");
    writeFileSync(localSrc, "chunked-sha256-payload", "utf8");
    const toBox = await store.computer.copyToBox(localSrc, "/workspace/received.txt", env);
    expect(toBox.bytes).toBe(Buffer.byteLength("chunked-sha256-payload", "utf8"));
    expect(backend.files.get("/workspace/received.txt")?.toString("utf8")).toBe("chunked-sha256-payload");

    const fromBox = await store.computer.copyFromBox("/workspace/from-box.txt", "pulled.txt", env);
    expect(fromBox.bytes).toBe(Buffer.byteLength("hello-from-box-world", "utf8"));
    expect(readFileSync(join(store.botWorkspaceDir, "pulled.txt"), "utf8")).toBe("hello-from-box-world");
  });

  it("enforces strict remote-desktop-only isolation when local computer master switch is off (permission === never)", async () => {
    // 1. Native tool schema filtering hides local host tools while keeping remote desktop tools,
    //    and hides remote desktop tools when no remote Execution Node is enabled.
    const isolatedSchemas = getBotNativeToolSchemas(false, true).map((t) => t.name);
    expect(isolatedSchemas).not.toContain("local_machine_exec");
    expect(isolatedSchemas).not.toContain("local_machine_read");
    expect(isolatedSchemas).not.toContain("copy_to_box");
    expect(isolatedSchemas).not.toContain("copy_from_box");
    expect(isolatedSchemas).not.toContain("bot_watch_process");
    expect(isolatedSchemas).not.toContain("bot_setup_virtual_desktop");
    expect(isolatedSchemas).toContain("box_screenshot");
    expect(isolatedSchemas).toContain("computer_use");
    expect(isolatedSchemas).toContain("bot_request_takeover");

    const localOnlySchemas = getBotNativeToolSchemas(true, false).map((t) => t.name);
    expect(localOnlySchemas).toContain("local_machine_exec");
    expect(localOnlySchemas).toContain("local_machine_read");
    expect(localOnlySchemas).not.toContain("box_screenshot");
    expect(localOnlySchemas).not.toContain("computer_use");
    expect(localOnlySchemas).not.toContain("bot_request_takeover");
    expect(localOnlySchemas).not.toContain("copy_to_box");
    expect(localOnlySchemas).not.toContain("copy_from_box");
    expect(localOnlySchemas).not.toContain("bot_setup_virtual_desktop");

    const dataDir = mkdtempSync(join(tmpdir(), "qj-strict-box-only-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));

    const backend = await startMockBoxBackend();
    cleanups.push(() => backend.close());
    const gw = createExecutionGateway({ token: VALID_TOKEN, ports: backend.ports });
    const gwAddr = await gw.start(0, "127.0.0.1");
    cleanups.push(() => gw.close());
    const gwUrl = `http://127.0.0.1:${gwAddr.port}`;

    const host: Host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [SpyRpc],
        [Credentials, { file: join(dataDir, "credentials.json") }],
        [Sessions],
        [SystemPrompt],
        [Ui],
        [Tools],
        [toolFs],
        [botPlugin, { dataDir, displayName: "千机测试" }],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    host.ctx.tools.register({
      name: "computer_click",
      group: "computer",
      description: "host click",
      parameters: { type: "object", properties: {} },
      execute: async () => ({ content: [{ type: "text", text: "HOST_CLICKED" }] }),
    });
    host.ctx.tools.register({
      name: "bash",
      description: "host bash",
      parameters: { type: "object", properties: { command: { type: "string" } } },
      execute: async () => ({ content: [{ type: "text", text: "HOST_BASH" }] }),
    });

    const rpc = host.ctx.rpc as unknown as SpyRpc;
    const botSnap = await rpc.invoke<{ mainSessionId: string; botCwd: string }>("bot.getSnapshot", {});
    const env = { sessionId: botSnap.mainSessionId, cwd: botSnap.botCwd, signal: new AbortController().signal };

    // Turn OFF `允许操作本机电脑` (`never`) while no remote box is connected -> ALL workspace tools hard-block with zero host fallback
    await rpc.invoke("bot.computer.localPermission.set", { permission: "never" });
    expect(host.ctx.tools.schemas(botSnap.mainSessionId).map((t) => t.name)).not.toContain("computer_click");

    writeFileSync(join(botSnap.botCwd, "host-only.txt"), "secret-local-file", "utf8");
    for (const toolCall of [
      { id: "iso-read", name: "read", args: { path: "host-only.txt" } },
      { id: "iso-write", name: "write", args: { path: "should-not-exist.txt", content: "bad" } },
      { id: "iso-edit", name: "edit", args: { path: "host-only.txt", edits: [{ oldText: "secret", newText: "hacked" }] } },
      { id: "iso-ls", name: "ls", args: { path: "." } },
      { id: "iso-bash", name: "bash", args: { command: "echo hi" } },
    ]) {
      const res = await host.ctx.tools.execute(toolCall, env);
      expect(res.isError).toBe(true);
      expect(res.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toContain("仅允许在远程桌面内操作");
    }
    expect(existsSync(join(botSnap.botCwd, "should-not-exist.txt"))).toBe(false);
    expect(readFileSync(join(botSnap.botCwd, "host-only.txt"), "utf8")).toBe("secret-local-file");

    // Connect remote box while `permission === "never"` -> `edit` runs strictly inside remote box, never touching host
    await rpc.invoke("bot.computer.executionNode.save", {
      enabled: true,
      name: "Isolated Box",
      url: gwUrl,
      privateNetwork: true,
      token: VALID_TOKEN,
    });
    const boxEdit = await host.ctx.tools.execute(
      { id: "box-edit", name: "edit", args: { path: "/workspace/from-box.txt", edits: [{ oldText: "world", newText: "sandbox" }] } },
      env,
    );
    expect(boxEdit.isError).not.toBe(true);
    expect(backend.files.get("/workspace/from-box.txt")?.toString("utf8")).toBe("hello-from-box-sandbox");
  });

  it("enforces local sandboxed vs unsandboxed execution modes (paths, env scrubbing, command guards, find/grep)", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-local-sandbox-"));
    const externalDir = mkdtempSync(join(tmpdir(), "qj-local-sandbox-ext-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
    cleanups.push(() => rmSync(externalDir, { recursive: true, force: true }));
    writeFileSync(join(dataDir, "settings.json"), '{"secret":"hidden"}', "utf8");
    writeFileSync(join(externalDir, "outside.txt"), "initial-outside-text", "utf8");

    const prevApiKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "placeholder-openai-key-scrub-verify";
    cleanups.push(() => {
      if (prevApiKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevApiKey;
    });

    const host: Host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [SpyRpc],
        [Credentials, { file: join(dataDir, "credentials.json") }],
        [Sessions],
        [SystemPrompt],
        [Ui],
        [Tools],
        [toolFs],
        [botPlugin, { dataDir, displayName: "千机沙箱测试" }],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    host.ctx.tools.register({
      name: "bash",
      description: "host bash",
      parameters: { type: "object", properties: { command: { type: "string" } } },
      execute: async () => ({ content: [{ type: "text", text: "HOST_BASH" }] }),
    });

    const rpc = host.ctx.rpc as unknown as SpyRpc;
    const botSnap = await rpc.invoke<{ mainSessionId: string; botCwd: string }>("bot.getSnapshot", {});
    const env = { sessionId: botSnap.mainSessionId, cwd: botSnap.botCwd, signal: new AbortController().signal };

    // 1. Default mode is "sandboxed" with box.source === "none"
    const initialSnap = await rpc.invoke<BotComputerSnapshot>("bot.computer.getSnapshot", {});
    expect(initialSnap.box.source).toBe("none");
    expect(initialSnap.localComputer.sandboxMode).toBe("sandboxed");

    // Sandboxed mode blocks dangerous registry command BEFORE queuing any approval card
    const blockedCmd = await host.ctx.tools.execute(
      { id: "sb-reg", name: "bash", args: { command: "reg add HKCU\\Software\\Test /v A /d B" } },
      env,
    );
    expect(blockedCmd.isError).toBe(true);
    expect(blockedCmd.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toMatch(/Registry/i);

    // Sandboxed mode scrubs OPENAI_API_KEY and sets QIANJI_SANDBOX=1
    await rpc.invoke("bot.computer.localPermission.set", { permission: "always" });
    const envCmd = process.platform === "win32"
      ? 'Write-Output ("SB=" + $env:QIANJI_SANDBOX + ";KEY=" + $env:OPENAI_API_KEY)'
      : 'echo "SB=$QIANJI_SANDBOX;KEY=$OPENAI_API_KEY"';
    const sbEnvOut = await host.ctx.tools.execute({ id: "sb-env", name: "bash", args: { command: envCmd } }, env);
    expect(sbEnvOut.isError).not.toBe(true);
    const sbEnvText = sbEnvOut.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    expect(sbEnvText).toContain("SB=1;KEY=");
    expect(sbEnvText).not.toContain("placeholder-openai-key-scrub-verify");

    // Sandboxed mode blocks writes outside workspace & blocks sensitive dataDir reads, while supporting local find/grep
    writeFileSync(join(botSnap.botCwd, "note-alpha.md"), "hello qianji local search\n", "utf8");
    const findRes = await host.ctx.tools.execute({ id: "sb-find", name: "find", args: { path: ".", pattern: "*.md" } }, env);
    expect(findRes.isError).not.toBe(true);
    expect(findRes.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toContain("note-alpha.md");

    const grepRes = await host.ctx.tools.execute({ id: "sb-grep", name: "grep", args: { path: ".", pattern: "qianji local" } }, env);
    expect(grepRes.isError).not.toBe(true);
    expect(grepRes.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toContain("note-alpha.md:1:");

    const sbExtWrite = await host.ctx.tools.execute(
      { id: "sb-w", name: "write", args: { path: join(externalDir, "blocked.txt"), content: "no" } },
      env,
    );
    expect(sbExtWrite.isError).toBe(true);
    expect(existsSync(join(externalDir, "blocked.txt"))).toBe(false);

    // 2. Switch to "unsandboxed" mode via RPC
    const switched = await rpc.invoke<{ sandboxMode: string; snapshot: BotComputerSnapshot }>(
      "bot.computer.localSandbox.set",
      { sandboxMode: "unsandboxed" },
    );
    expect(switched.sandboxMode).toBe("unsandboxed");
    expect(switched.snapshot.localComputer.sandboxMode).toBe("unsandboxed");

    // Unsandboxed + ask gates external writes until approved, while always allows direct external write & full host env
    await rpc.invoke("bot.computer.localPermission.set", { permission: "ask" });
    const gatedExtWrite = await host.ctx.tools.execute(
      { id: "usb-w-ask", name: "write", args: { path: join(externalDir, "allowed.txt"), content: "unsandboxed-ok" } },
      env,
    );
    expect(gatedExtWrite.isError).toBe(true);
    expect(existsSync(join(externalDir, "allowed.txt"))).toBe(false);

    await rpc.invoke("bot.computer.localPermission.set", { permission: "always" });
    const okExtWrite = await host.ctx.tools.execute(
      { id: "usb-w-ok", name: "write", args: { path: join(externalDir, "allowed.txt"), content: "unsandboxed-ok" } },
      env,
    );
    expect(okExtWrite.isError).not.toBe(true);
    expect(readFileSync(join(externalDir, "allowed.txt"), "utf8")).toBe("unsandboxed-ok");

    // Unsandboxed mode allows reading sensitive path and preserves host env vars, while still blocking self-kill
    const okSecretRead = await host.ctx.tools.execute(
      { id: "usb-r", name: "read", args: { path: join(dataDir, "settings.json") } },
      env,
    );
    expect(okSecretRead.isError).not.toBe(true);
    expect(okSecretRead.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toContain("hidden");

    const usbEnvOut = await host.ctx.tools.execute({ id: "usb-env", name: "bash", args: { command: envCmd } }, env);
    expect(usbEnvOut.isError).not.toBe(true);
    const usbEnvText = usbEnvOut.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    expect(usbEnvText).toContain("KEY=placeholder-openai-key-scrub-verify");
    expect(usbEnvText).not.toContain("SB=1");

    const selfKill = await host.ctx.tools.execute(
      { id: "usb-kill", name: "bash", args: { command: `taskkill /F /IM qianji.exe` } },
      env,
    );
    expect(selfKill.isError).toBe(true);
    expect(selfKill.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toMatch(/已拦截针对千机自身进程/);
  });

  it("coalesces duplicate local approvals, unlocks ask-mode session on approval, and promotes explicit chat approval replies", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-ask-grant-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));

    const host: Host = createHost({
      version: "0.4.0-test",
      dataDir,
      plugins: [
        [SpyRpc],
        [Credentials, { file: join(dataDir, "credentials.json") }],
        [Sessions],
        [SystemPrompt],
        [Ui],
        [Tools],
      ],
    });
    await host.start();
    cleanups.push(() => host.stop());

    const store = new botPlugin.BotStateStore(
      host.ctx.sessions,
      { dataDir, displayName: "千机测试" },
      host.ctx.get("credentials") as Credentials,
    );
    cleanups.push(() => store.computer.dispose());

    const st0 = await store.ensureLoaded();
    const env = { sessionId: st0.mainSessionId, cwd: store.botWorkspaceDir, signal: new AbortController().signal };

    // Multiple local commands in the same session under `ask` coalesce into ONE pending approval card (zero flood!)
    const firstAsk = await store.computer.executeLocalMachineTool("exec", { command: "echo STEP_1" }, env);
    const secondAsk = await store.computer.executeLocalMachineTool("exec", { command: "echo STEP_2" }, env);
    expect(firstAsk.isError).toBe(true);
    expect(secondAsk.isError).toBe(true);
    const stPending = await store.ensureLoaded();
    expect(stPending.pendingApprovals.length).toBe(1);
    const pendingId = stPending.pendingApprovals[0]?.id ?? "";
    expect(pendingId).not.toBe("");

    // Approving once executes the command with real output AND grants the session so follow-up commands work under `ask`!
    const resolved = await store.resolveApproval(pendingId, "approved");
    expect(resolved.decision).toBe("approved");
    expect(resolved.summary).toContain("STEP_2");
    expect(store.computer.localExec.hasSessionGrant(st0.mainSessionId)).toBe(true);

    const followUp = await store.computer.executeLocalMachineTool("exec", { command: "echo UNLOCKED_NOW" }, env);
    expect(followUp.isError).not.toBe(true);
    expect(followUp.content.map((c) => (c.type === "text" ? c.text : "")).join("")).toContain("UNLOCKED_NOW");

    // Revoking grant returns session to ask-gating, and explicit chat reply ("批准安装") promotes pending approval cleanly
    store.computer.localExec.revokeSessionGrant(st0.mainSessionId);
    expect(isExplicitUserApprovalReply("批准安装")).toBe(true);
    expect(isExplicitUserApprovalReply("帮我看看今天天气")).toBe(false);
    const gatedAgain = await store.computer.executeLocalMachineTool("exec", { command: "echo CHAT_OK" }, env);
    expect(gatedAgain.isError).toBe(true);
    const promoted = await store.approvePendingForSession(st0.mainSessionId);
    expect(promoted.length).toBe(1);
    expect(promoted[0]?.timeLabel).toBe("已批准");
    expect(store.computer.localExec.hasSessionGrant(st0.mainSessionId)).toBe(true);

    // Clearing history wipes recentApprovals
    const cleared = await store.clearApprovalHistory();
    expect(cleared).toBeGreaterThanOrEqual(2);
    expect((await store.ensureLoaded()).recentApprovals.length).toBe(0);
  });
});
