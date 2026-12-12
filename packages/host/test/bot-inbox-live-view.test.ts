import { once } from "node:events";
import { createServer } from "node:http";
import type { LlmRequest, StreamChunk } from "@qianji/llm";
import { describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { deferred, setup } from "./bot-feature-fixture.ts";

function githubItem(id: string) {
  return {
    id, repo: "example/project", number: 7, title: id, isPullRequest: false, author: "test",
    url: "https://example.test/ticket", updatedAt: Date.now(),
  };
}

async function remoteNode() {
  const screenshot = deferred<void>();
  const release = deferred<void>();
  let delay = false;
  let online = true;
  const server = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/health") {
      res.end(JSON.stringify({
        protocol: "rokbot-execution/v1", ready: online, services: { exec: true, windows: true, desktop: true },
      }));
    } else if (req.url === "/exec/shell") {
      res.end(JSON.stringify({ stdout: "remote", stderr: "", exitCode: 0 }));
    } else if (req.url === "/windows/screenshot") {
      if (delay) {
        screenshot.resolve();
        await release.promise;
      }
      res.end(JSON.stringify({ dataBase64: "c2hvdA==", mimeType: "image/png", width: 1, height: 1 }));
    } else res.writeHead(404).end();
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) => socket.send("frame"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Missing test node address");
  return {
    config: { enabled: true, token: "a".repeat(36), name: "Test", url: "http://127.0.0.1:" + addr.port },
    offline() { online = false; },
    delayCapture() { delay = true; return screenshot.promise; },
    release() { release.resolve(); },
    close() {
      release.resolve();
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      server.closeAllConnections();
      server.close();
    },
  };
}

describe("Bot inbox and desktop boundaries", () => {
  it("retains inbox history across restart and isolates a remount from late connector deliveries", async () => {
    const h = await setup();
    const state = await h.store.ensureLoaded();
    await h.call("bot.inbox.enable");
    const policy = { connected: true, backgroundSync: true, authKind: "oauth" as const, policy: "always-ask" as const };
    await h.store.configureProactive({
      github: { enabled: true, watchedRepos: ["example/project"], permission: "ask-write" },
      appPolicies: { github: policy, gmail: policy }, processSensor: { enabled: false },
    });
    const github = h.store.connectorsHub.native.github;
    if (!github) throw new Error("Missing GitHub connector");
    const began = deferred<void>();
    const delayed = deferred<Awaited<ReturnType<typeof github.syncGitHubRepos>>>();
    const sync = vi.spyOn(github, "syncGitHubRepos")
      .mockResolvedValueOnce({ items: [githubItem("original"), githubItem("original")], totalCount: 2 })
      .mockImplementationOnce(() => { began.resolve(); return delayed.promise; })
      .mockResolvedValueOnce({ items: [githubItem("transient")], totalCount: 1 })
      .mockResolvedValue({ items: [githubItem("restored"), githubItem("original")], totalCount: 2 });
    await h.store.collectConnectorDelta();
    h.store.persist();
    expect(state.inboxItems.map((m) => m.id)).toEqual(["original"]);
    const inFlight = h.store.collectConnectorDelta();
    await began.promise;
    await h.toggle("bot-inbox", false);
    expect(h.ctx.rpc.methods()).not.toContain("bot.inbox.enable");
    await expect(h.store.enableInbox()).rejects.toThrow("bot-inbox");
    expect(await h.store.snapshot()).toMatchObject({
      inboxEnabled: false, inboxItems: [], inboxAddress: "", features: { inbox: false },
      connectorConfigs: { appPolicies: { github: policy, gmail: policy } },
    });
    expect(h.ctx.rpc.methods()).toContain("bot.connector.githubOAuthStatus");
    expect(h.ctx.connectors.list().map((entry) => entry.id)).toEqual(expect.arrayContaining(["github", "gmail"]));
    const host = h.ctx.botFeatureRuntime.harnessHost;
    expect(host.forPrompt?.(state).inboxItems).toEqual([]);
    const current = await host.senseApps("github");
    expect(current).toContain("transient");
    expect(current).not.toContain("original");
    await h.toggle("bot-inbox", true);
    delayed.resolve({ items: [githubItem("late")], totalCount: 1 });
    expect((await inFlight).newGitHubItems[0]?.id).toBe("late");
    expect((await h.store.snapshot()).inboxItems.map((m) => m.id)).toEqual(["original"]);
    await h.store.collectConnectorDelta();
    expect(sync).toHaveBeenCalledTimes(4);
    h.store.persist();
    await h.toggle("bot-inbox", false);
    await h.restart();
    expect(await h.store.snapshot()).toMatchObject({
      features: { inbox: false }, inboxItems: [], connectorConfigs: { appPolicies: { github: policy } },
    });
    await h.toggle("bot-inbox", true);
    expect((await h.store.snapshot()).inboxItems.map((m) => m.id)).toEqual(["restored", "original"]);
  });

  it("disconnects VNC, revokes unused tickets and cancels capture while keeping remote execution enabled", async () => {
    const h = await setup();
    const node = await remoteNode();
    try {
      await h.ctx.webServer.listen(0);
      const state = await h.store.ensureLoaded();
      const local = vi.spyOn(h.store.computer.localExec, "exec");
      await h.call("bot.computer.executionNode.save", node.config);
      await h.call("bot.computer.localPermission.set", { permission: "never" });
      const schemas = () => h.ctx.tools.schemas(state.mainSessionId).map((tool) => tool.name);
      expect(schemas()).toEqual(expect.arrayContaining(["computer_use", "box_screenshot", "bot_request_takeover"]));
      expect(schemas()).not.toContain("copy_from_box");
      const session = await h.ctx.sessions.get(state.mainSessionId);
      if (!session) throw new Error("Missing Bot session");
      session.setModel({ provider: "fixture", model: "test" });
      let steps = 0;
      h.ctx.llm.registerAdapter({ id: "fixture", name: "GUI fixture", api: "fixture", baseUrl: "http://mock.local" }, {
        async *stream(request: LlmRequest): AsyncIterable<StreamChunk> {
          if (++steps === 1) {
            yield { type: "tool-call-start", index: 0, id: "shot", name: "box_gui" };
            yield { type: "tool-call-delta", index: 0, argumentsDelta: JSON.stringify({ action: "screenshot" }) };
            yield { type: "finish", reason: "tool-use" };
          } else {
            expect(JSON.stringify(request.messages)).toContain("c2hvdA==");
            yield { type: "text-delta", index: 0, text: "remote control" };
            yield { type: "finish", reason: "stop" };
          }
        },
      });
      expect((await h.invoke("computer_use", { task: "check" })).content[0]).toMatchObject({ text: "remote control" });
      expect(steps).toBe(2);
      expect(state.pendingApprovals).toHaveLength(0);
      expect((await h.invoke("box_screenshot", {})).content[1]).toMatchObject({ type: "image" });
      await h.call("bot.computer.handoff", { action: "request", instruction: "Hello" });
      expect((await h.store.snapshot()).virtualServer.takeoverRequired).toBe(true);
      const studio = await h.store.computer.getSnapshot();
      if (!studio.box.vncUrl) throw new Error("Missing live ticket");
      const client = new WebSocket(studio.box.vncUrl);
      const [frame] = await once(client, "message");
      expect(String(frame)).toBe("frame");
      const staleTicket = (await h.store.computer.getSnapshot()).box.vncUrl;
      if (!staleTicket) throw new Error("Missing second ticket");
      const closed = once(client, "close");
      const pending = node.delayCapture();
      const result = h.invoke("box_screenshot", {});
      await pending;
      await h.toggle("bot-live-view", false);
      await closed;
      expect((await result).isError).toBe(true);
      node.release();
      expect(h.ctx.rpc.methods().filter((m) => m.startsWith("bot.liveView.") || m === "bot.computer.handoff")).toEqual([]);
      for (const tool of ["computer_use", "box_screenshot", "bot_request_takeover"]) expect(h.ctx.tools.get(tool)).toBeUndefined();
      await expect(h.store.computer.handoff({ action: "start" })).rejects.toThrow("bot-live-view");
      expect((await h.store.snapshot()).virtualServer.takeoverRequired).toBe(false);
      const hidden = await h.store.computer.getSnapshot();
      expect(hidden).toMatchObject({
        box: { state: "running", desktopReady: false, vncUrl: null }, executionNode: { enabled: true },
        handoff: { status: "idle" }, localComputer: { permission: "never" },
      });
      expect(hidden.latestScreenshotBase64).toBeUndefined();
      const shell = await h.invoke("bash", { command: "echo test" });
      expect(shell.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("remote") });
      await h.toggle("bot-live-view", true);
      const rejected = new WebSocket(staleTicket);
      await once(rejected, "error");
      expect(await h.store.computer.getSnapshot()).toMatchObject({
        box: { desktopReady: true }, handoff: { status: "idle" },
      });
      expect(await h.call("bot.liveView.execDiag", { command: "echo test" })).toMatchObject({ stdout: "remote", exitCode: 0 });
      await h.call("bot.computer.localPermission.set", { permission: "always" });
      node.offline();
      expect((await h.store.computer.getSnapshot()).box.state).toBe("error");
      await expect(h.call("bot.liveView.snapshot")).rejects.toThrow("远程");
      expect(await h.call("bot.liveView.execDiag", { command: "echo test" })).toMatchObject({ exitCode: 1 });
      await h.toggle("bot-live-view", false);
      expect((await h.invoke("bash", { command: "echo test" })).isError).toBe(true);
      expect(local).not.toHaveBeenCalled();
    } finally { node.close(); }
  });

  it("does not grant local command access through a diagnostic or revive the route on restart", async () => {
    const h = await setup();
    const local = vi.spyOn(h.store.computer.localExec, "exec");
    const command = { command: "echo test" };
    await expect(h.call("bot.liveView.execDiag", command)).rejects.toThrow("授权");
    const controller = h.store.liveView;
    if (!controller) throw new Error("Missing live view");
    const started = deferred<void>();
    const waiting = deferred<never>();
    vi.spyOn(controller, "getSnapshot").mockImplementation(() => {
      started.resolve();
      return waiting.promise;
    });
    const stopped = expect(h.call("bot.liveView.snapshot")).rejects.toMatchObject({ name: "AbortError" });
    await started.promise;
    await h.toggle("bot-live-view", false);
    await stopped;
    expect(() => controller.getBrowserSessionForInput()).toThrow();
    await h.toggle("bot-live-view", true);
    await h.call("bot.computer.localPermission.set", { permission: "never" });
    await expect(h.call("bot.liveView.execDiag", command)).rejects.toThrow("授权");
    await expect(h.call("bot.liveView.snapshot")).rejects.toThrow("本机");
    expect(local).not.toHaveBeenCalled();
    await h.toggle("bot-live-view", false);
    await h.restart();
    expect((await h.store.snapshot()).features?.liveView).toBe(false);
    expect(h.ctx.rpc.methods()).not.toContain("bot.liveView.execDiag");
    expect(h.store.liveView).toBeUndefined();
    await h.toggle("bot-live-view", true);
    expect(h.ctx.rpc.methods()).toContain("bot.liveView.execDiag");
    expect((await h.store.computer.getSnapshot()).localComputer.permission).toBe("never");
  });
});
