import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { AgentLoop } from "@qianji/agent-loop";
import * as hooks from "@qianji/hooks";
import * as storage from "@qianji/session-jsonl";
import { ScriptedProvider, errorReply, textReply, toolReply, useScriptedProvider, type ScriptedReply } from "@qianji/testkit";
import { textOutput } from "@qianji/tools";
import type { RpcHandler } from "@qianji/rpc";
import { corePlugins } from "../packages/host/src/agent-plugins.ts";
import { createHost, type Host } from "../packages/host/src/host.ts";
import { RpcGateway } from "../packages/host/src/rpc.ts";
import { WebServer } from "../packages/host/src/web-server.ts";
import recovery from "../plugins/task-recovery/host.ts";
import { Journal } from "../plugins/task-recovery/journal.ts";
import type { RecoveryItem } from "../plugins/task-recovery/shared.ts";

const model = { provider: "scripted", model: "test" };
const content = [{ type: "text" as const, text: "check the docs" }];
let host: Host | undefined;
let dataDir: string;
const write = vi.fn(() => textOutput("changed"));

afterEach(async () => {
  vi.useRealTimers();
  await host?.stop();
  host = undefined;
  write.mockClear();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
});

async function boot(replies: ScriptedReply[] = [], auto = false) {
  if (host) await host.stop();
  else dataDir = mkdtempSync(join(tmpdir(), "qj-task-recovery-"));
  host = createHost({
    version: "test", dataDir,
    plugins: [...corePlugins(), [WebServer, { pageOrigins: [] }], [RpcGateway, { token: "x".repeat(48) }],
      [storage, { dir: join(dataDir, "sessions") }], [AgentLoop, { maxTurns: 4 }],
      [recovery, { autoResumeReadOnly: auto }]],
  });
  await host.start();
  const { ctx } = host;
  const provider = new ScriptedProvider(replies);
  useScriptedProvider(ctx, provider);
  ctx.tools.register({ name: "write", description: "write", parameters: { type: "object" }, execute: write });
  ctx.tools.register({ name: "read", readOnly: true, description: "read", parameters: { type: "object" }, execute: () => textOutput("ok") });
  const call = async (action: string, params: unknown = {}) => {
    const method = (ctx.rpc as unknown as { handlers: Map<string, RpcHandler> }).handlers.get("taskRecovery." + action);
    if (!method) throw new Error("RPC unavailable");
    return method(params, {} as Parameters<RpcHandler>[1]);
  };
  const list = async () => (await call("list") as { items: RecoveryItem[] }).items;
  return { ctx, list, call, provider, journal: new Journal(dataDir) };
}

function start(ctx: Host["ctx"], cwd = dataDir) {
  const session = ctx.sessions.create({ cwd, model });
  session.append("user", { content });
  session.delta({ type: "agent-start" });
  return session;
}

it("opens the real JSONL session after restart, rejects duplicate requests and confines the recovery turn", async () => {
  const first = await boot();
  const session = start(first.ctx);
  session.append("tool-call", { callId: "old", name: "write", args: {} });
  await session.flush();
  const { ctx, list, call, provider } = await boot([
    toolReply([{ id: "try-again", name: "write", args: {} }]), textReply("reviewed"),
    toolReply([{ id: "normal", name: "write", args: {} }]), textReply("ok"),
  ]);
  const [item] = await list();
  expect(item).toMatchObject({ unknown: 1, completed: 0, writesPossible: true, sessionId: session.id });
  await expect(call("resume", item)).rejects.toThrow("核对");
  const req = { ...item, reviewed: true };
  const results = await Promise.allSettled([call("resume", req), call("resume", req)]);
  expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  await ctx.agents.idle(session.id);
  expect(write).not.toHaveBeenCalled();
  expect(provider.requests[0]?.tools?.map((t) => t.name)).toEqual(["read"]);
  expect(await list()).toEqual([]);
  const target = await ctx.sessions.get(session.id);
  if (!target) throw new Error("missing original session");
  ctx.agents.prompt(target, content);
  await ctx.agents.idle(session.id);
  expect(write).toHaveBeenCalledTimes(1);
  expect(await (await boot()).list()).toEqual([]);
});

it("keeps other tool limits intact and clears stopped, deleted, completed and archived tasks", async () => {
  const { ctx, list, journal } = await boot([textReply("ok")]);
  const session = start(ctx);
  const release = ctx.tools.restrict(session.id, ["write"]);
  ctx.agents.promptReadOnly?.(session, content, ["read", "write"]);
  expect(ctx.tools.allows(session.id, "write")).toBe(false);
  expect(ctx.tools.allows(session.id, "read")).toBe(false);
  await ctx.agents.idle(session.id);
  expect(ctx.tools.allows(session.id, "read")).toBe(false);
  expect(ctx.tools.allows(session.id, "write")).toBe(true);
  release();
  expect(ctx.tools.allows(session.id, "read")).toBe(true);
  const stopped = start(ctx);
  stopped.delta({ type: "agent-end", outcome: "aborted" });
  const deleted = start(ctx);
  await ctx.sessions.delete(deleted.id);
  expect(journal.listIds()).toEqual([]);
  start(ctx).append("label", { archived: true });
  expect(await list()).toEqual([]);
});

it("never silently replays a failed tool and invalidates stale controls or a replaced workspace", async () => {
  const { ctx, list, call } = await boot();
  const cwd = join(dataDir, "repo");
  mkdirSync(cwd);
  const session = start(ctx, cwd);
  session.append("tool-call", { name: "read", callId: "a", args: {} });
  session.append("tool-result", { name: "read", callId: "a", content: [], isError: true });
  session.delta({ type: "agent-end", outcome: "error" });
  const [old] = await list();
  expect(old).toMatchObject({ failed: 1, unknown: 0, outcome: "error" });
  session.append("label", { title: "changed" });
  await expect(call("dismiss", old)).rejects.toThrow("刷新");
  rmSync(cwd, { recursive: true });
  const [item] = await list();
  expect(item?.blocked).toContain("工作目录");
  await expect(call("resume", item)).rejects.toThrow();
  await call("dismiss", item);
  expect(await list()).toEqual([]);
  expect(await ctx.sessions.get(session.id)).toBeDefined();
});

it("preflights real hook conflicts without starting any command, and rechecks tool identity", async () => {
  const { ctx, list, call, provider } = await boot();
  const session = start(ctx);
  const [before] = await list();
  const plugin = await ctx.plugin(hooks, { hooks: [{
    id: "external", name: "test hook", enabled: true, event: "tool_call",
    command: "echo test", timeoutSeconds: 5, blocking: true,
  }] });
  expect((await list())[0]?.blocked).toContain("外部命令");
  await expect(call("resume", before)).rejects.toThrow();
  expect(provider.requests).toHaveLength(0);
  await plugin.dispose();
  expect((await list())[0]?.blocked).toBeUndefined();
  const dispose = ctx.tools.restrict(session.id, ["search"], { readOnly: true });
  const remove = ctx.tools.register({
    name: "search", readOnly: true, description: "", parameters: { type: "object" }, execute: () => textOutput("ok"),
  });
  expect(ctx.tools.allows(session.id, "search")).toBe(true);
  remove();
  ctx.tools.register({ name: "search", description: "", parameters: { type: "object" }, execute: write });
  expect(ctx.tools.allows(session.id, "search")).toBe(false);
  dispose();
  expect(ctx.tools.allows(session.id, "search")).toBe(true);
});

it("auto-resumes only opted-in interrupted reads from an earlier process and only once", async () => {
  const { ctx, journal } = await boot([], true);
  for (const [name, hasResult] of [["read", true], ["read", false], ["write", true]] as const) {
    const session = start(ctx);
    session.append("tool-call", { name, callId: "a", args: {} });
    if (hasResult) session.append("tool-result", { name, callId: "a", content: [], isError: false });
    const ticket = journal.read(session.id);
    if (!ticket) throw new Error("journal not saved");
    journal.save({ ...ticket, started: Date.now() - 3600000 });
    await session.flush();
  }
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const next = await boot([textReply("done")], true);
  await vi.advanceTimersByTimeAsync(2100);
  expect(next.provider.requests).toHaveLength(1);
  expect(await next.list()).toHaveLength(2);
  const again = await boot([], true);
  await vi.advanceTimersByTimeAsync(2100);
  expect(again.provider.requests).toHaveLength(0);
});

it("keeps the objective and unresolved write visible when a read-only retry also fails", async () => {
  const first = await boot([errorReply({ kind: "unknown", message: "offline", retryable: false })]);
  const session = start(first.ctx);
  session.append("tool-call", { name: "write", callId: "pending", args: {} });
  const [initial] = await first.list();
  await first.call("resume", { ...initial, reviewed: true });
  await first.ctx.agents.idle(session.id);
  expect(first.provider.requests).toHaveLength(1);
  const next = await boot([textReply("checked")]);
  const [after] = await next.list();
  expect(after).toMatchObject({
    objective: "check the docs", started: initial?.started, outcome: "error",
    unknown: 1, writesPossible: true, steps: [{ name: "write", status: "unknown" }],
  });
  await expect(next.call("resume", after)).rejects.toThrow("核对");
  await expect(next.call("resume", { ...initial, reviewed: true })).rejects.toThrow("刷新");
  await next.call("resume", { ...after, reviewed: true });
  await next.ctx.agents.idle(session.id);
  expect(write).not.toHaveBeenCalled();
  expect(await next.list()).toEqual([]);
});

it("distinguishes a final refusal from an empty reply and a pending agent continuation", async () => {
  const { ctx, list } = await boot();
  const base = { model, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  const refused = start(ctx);
  refused.append("assistant", { ...base, content: [{ type: "text", text: "Cannot do this." }], stop: "refusal" });
  const empty = start(ctx);
  empty.append("assistant", { ...base, content: [], stop: "stop" });
  const nudged = start(ctx);
  nudged.append("assistant", { ...base, content: [{ type: "text", text: "First result" }], stop: "stop" });
  nudged.append("custom", { ns: "qianji-continuation", data: { reason: "before-stop", text: "Continue" } });
  const done = start(ctx);
  done.append("assistant", { ...base, content: [{ type: "text", text: "Done" }], stop: "stop" });
  done.append("label", { title: "Renamed" });
  expect((await list()).map(item => item.sessionId).sort()).toEqual([empty.id, nudged.id].sort());
});
