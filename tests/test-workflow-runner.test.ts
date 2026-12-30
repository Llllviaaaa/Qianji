import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { AgentLoop } from "@qianji/agent-loop";
import { Permissions } from "@qianji/permissions";
import { Pricing } from "@qianji/pricing";
import type { RpcHandler } from "@qianji/rpc";
import * as storage from "@qianji/session-jsonl";
import * as subagents from "@qianji/subagents";
import { ScriptedProvider, textReply, toolReply, useScriptedProvider } from "@qianji/testkit";
import { textOutput, type ToolCall } from "@qianji/tools";
import { corePlugins } from "../packages/host/src/agent-plugins.ts";
import { createHost, type Host } from "../packages/host/src/host.ts";
import { RpcGateway } from "../packages/host/src/rpc.ts";
import { WebServer } from "../packages/host/src/web-server.ts";
import workflow from "../plugins/workflow-runner/host.ts";
import { nextStage, type Flow, type Listing, type LaunchPreview, type SavedTemplate } from "../plugins/workflow-runner/shared.ts";

let host: Host | undefined;
let dataDir: string;
const template = {
  goal: "fix example", criteria: "example.ts returns true", path: "change",
  focus: { review: "review-note", change: "change-note", verify: "verify-note" },
};
const initial = { revision: null, template, stage: "review" };
const read = toolReply([{ id: "one", name: "read", args: { path: "example.ts" } }]);
const write = toolReply([{ id: "two", name: "write", args: { path: "example.ts", text: "true" } }]);
const report = (ok: boolean) => textReply(JSON.stringify({ ok, evidence: "example.ts line 1" }));

afterEach(async () => {
  await host?.stop();
  host = undefined;
  if (dataDir) rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
});

async function boot(sessionId?: string, enabled = true) {
  if (host) await host.stop();
  else dataDir = mkdtempSync(join(tmpdir(), "qj-flow-"));
  host = createHost({
    version: "test", dataDir,
    plugins: [...corePlugins(), [WebServer, { pageOrigins: [] }], [RpcGateway, { token: "x".repeat(48) }],
      [storage, { dir: join(dataDir, "sessions") }], [AgentLoop], [Permissions, { defaultPermission: "workspace-write" }],
      [Pricing, { customPricing: () => ({ input: 1, output: 1 }) }], [workflow]],
  });
  await host.start();
  const { ctx } = host;
  if (enabled) await ctx.plugin(subagents);
  const provider = new ScriptedProvider();
  useScriptedProvider(ctx, provider);
  const calls: ToolCall[] = [];
  const writeOptions: boolean[] = [];
  ctx.on("tools/result", (call, env) => {
    if (call.name === "write") writeOptions.push(env.skipWorkspaceDiagnostics === true);
  });
  ctx.on("tools/pre-execute", (tool) => { calls.push(tool); return undefined; });
  for (const name of ["read", "write", "bash", "web_fetch"]) {
    ctx.tools.register({ name, readOnly: name === "read" || name === "web_fetch", description: name, parameters: { type: "object" },
      execute: () => textOutput("ok") });
  }
  const session = sessionId ? await ctx.sessions.get(sessionId)
    : ctx.sessions.create({ cwd: dataDir, model: { provider: "scripted", model: "test" } });
  if (!session) throw new Error("Missing session");
  const rpc = async (action: string, params: object = {}) => {
    const handler = (ctx.rpc as unknown as { handlers: Map<string, RpcHandler> }).handlers.get("workflow." + action);
    if (!handler) throw new Error("Missing workflow RPC");
    return handler({ sessionId: session.id, ...params }, {} as Parameters<RpcHandler>[1]);
  };
  const get = async () => await rpc("get") as Listing;
  const preview = async (params: object = initial) => await rpc("preview", params) as LaunchPreview;
  const run = async (params: object) => {
    if (!("template" in params)) return rpc("run", params);
    const { template: _draft, ...request } = params;
    const plan = await preview(params);
    return rpc("run", { ...request, previewKey: plan.key, confirmed: true });
  };
  async function wait(): Promise<Flow> {
    return await vi.waitFor(async () => {
      const { flow } = await get();
      if (!flow || flow.attempts.at(-1)?.status === "running") throw new Error("still running");
      return flow;
    }, { timeout: 6000, interval: 10 });
  }
  return { session, ctx, provider, calls, writeOptions, run, get, rpc, wait, preview };
}

it("delegates through the real tool pipeline, persists progress and retries only the failed independent check", async () => {
  const first = await boot();
  first.provider.push(read, report(true));
  const claims = await Promise.allSettled([first.run(initial), first.run(initial)]);
  expect(claims.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  const review = await first.wait();
  expect(review.attempts[0]).toMatchObject({ stage: "review", status: "passed", tools: ["read"], turns: 2 });
  expect(first.provider.requests[0]?.tools?.map((t) => t.name)).toEqual(["read"]);
  const firstTask = first.calls.find(t => t.name === "delegate_task")?.args.task;
  expect(firstTask).toContain("review-note");
  expect(firstTask).not.toContain("change-note");
  const again = await boot(first.session.id);
  const approvals: string[] = [];
  again.ctx.ui.attach({
    request({ requestId, request }) {
      approvals.push(request.title);
      again.ctx.ui.respond(requestId, true);
    },
    cancel() {}, notify() {},
  });
  expect((await again.get()).flow).toEqual(review);
  const change = { revision: review.revision, stage: "change" };
  await expect(again.run(change)).rejects.toThrow("确认");
  again.provider.push(write, report(true), read, report(false), read, report(true));
  await again.run({ ...change, confirmChange: true });
  const changed = await again.wait();
  expect(approvals).toContain("允许子代理修改这个工作区？");
  expect(changed.attempts[1]).toMatchObject({ status: "passed", tools: ["write"] });
  await expect(again.run({ ...change, confirmChange: true })).rejects.toThrow("流程已改变");
  await again.run({ revision: changed.revision, stage: "verify" });
  const failed = await again.wait();
  expect(failed.attempts[2]?.status).toBe("failed");
  await again.run({ revision: failed.revision, stage: "verify" });
  const result = await again.wait();
  expect(nextStage(result)).toBeUndefined();
  expect(new Set(result.attempts.map((item) => item.child)).size).toBe(4);
  expect(again.calls.filter((t) => t.name === "write")).toHaveLength(1);
  expect(again.writeOptions).toEqual([true]);
  const delegations = again.calls.filter((t) => t.name === "delegate_task").map((t) => t.args);
  expect(delegations.map((t) => t.permission)).toEqual(["workspace-write", "read-only", "read-only"]);
  for (const args of delegations) {
    expect(args).toMatchObject({ allowShell: false, forkContext: false, applyChanges: false });
    expect(args.task).toContain(template.criteria);
  }
  expect(delegations[1]).toEqual(delegations[2]);
  expect(delegations[0]?.task).toContain("change-note");
  expect(delegations[1]?.task).toContain("verify-note");
  expect(delegations[1]?.task).not.toContain("change-note");
  expect(delegations[1]?.task).not.toContain("example.ts line 1");
});

it("requires objective evidence and respects the parent read-only mode", async () => {
  const app = await boot();
  app.provider.push(report(true), read, report(true));
  await app.run(initial);
  const failed = await app.wait();
  expect(failed.attempts[0]).toMatchObject({ status: "failed", tools: [] });
  await app.run({ revision: failed.revision, stage: "review" });
  const reviewed = await app.wait();
  app.ctx.permissions.set(app.session, { permission: "read-only" });
  await app.run({ revision: reviewed.revision, stage: "change", confirmChange: true });
  expect((await app.wait()).attempts[2]?.status).toBe("failed");
  expect(app.provider.requests).toHaveLength(3);
});

it("stops before the next model turn when the usage estimate reaches the budget", async () => {
  const app = await boot();
  app.provider.push(read, report(true));
  await app.run({ ...initial, template: { ...template, budget: 0.000001 } });
  const result = await app.wait();
  expect(result.attempts[0]?.note).toContain("预算");
  await expect(app.run({ revision: result.revision, stage: "review" })).rejects.toThrow("预算");
  expect(app.provider.requests).toHaveLength(1);
});

it("exposes missing dependencies, and never auto-replays a half-completed step", async () => {
  const app = await boot(undefined, false);
  expect((await app.get()).missingFeature).toBe("subagents");
  await expect(app.run(initial)).rejects.toThrow("在设置中启用「子智能体」");
  app.session.append("custom", { ns: "workflow-runner", data: {
    goal: template.goal, criteria: template.criteria, reviewOnly: false, revision: "v1", budget: null, id: "example",
    attempts: [{ callId: "old", stage: "review", status: "running", turns: 0, cost: 0, tools: [], note: "" }],
  } });
  expect((await app.get()).flow?.attempts[0]?.status).toBe("interrupted");
  expect(app.provider.requests).toHaveLength(0);
});

it("scopes reusable templates to the canonical project, checks revisions and keeps corrupt files untouched", async () => {
  const app = await boot();
  const same = app.ctx.sessions.create({ cwd: dataDir });
  const otherDir = join(dataDir, "other-project");
  mkdirSync(otherDir);
  const other = app.ctx.sessions.create({ cwd: otherDir });
  const recipe = { ...template, budget: 0.85, focus: { review: "Type narrowing", verify: "File evidence" } };
  const first = await app.rpc("saveTemplate", { title: "交付检查", recipe, cwd: otherDir }) as SavedTemplate;
  expect(await app.rpc("templates", { sessionId: same.id })).toEqual([first]);
  expect(await app.rpc("templates", { sessionId: other.id, cwd: dataDir })).toEqual([]);
  await expect(app.rpc("deleteTemplate", { sessionId: other.id, source: first })).rejects.toThrow("不属于");
  await expect(app.rpc("saveTemplate", { title: first.title, recipe })).rejects.toThrow("同名");
  const updated = await app.rpc("saveTemplate", { title: "交付复核", recipe, source: first }) as SavedTemplate;
  expect(updated.id).toBe(first.id);
  expect(updated.revision).not.toBe(first.revision);
  await expect(app.rpc("saveTemplate", { title: "旧窗口覆盖", recipe, source: first })).rejects.toThrow("请刷新");
  await expect(app.rpc("deleteTemplate", { source: first })).rejects.toThrow("请刷新");
  expect(app.provider.requests).toEqual([]);
  await app.session.flush();
  const restarted = await boot(app.session.id);
  expect(await restarted.rpc("templates")).toEqual([updated]);
  const copy = await restarted.rpc("saveTemplate", { title: "单独复核", recipe: { ...recipe, path: "verify", focus: {} } }) as SavedTemplate;
  await restarted.rpc("deleteTemplate", { source: updated });
  expect(await restarted.rpc("templates")).toEqual([copy]);
  const dir = join(dataDir, "workflow-runner");
  const file = join(dir, readdirSync(dir)[0]);
  writeFileSync(file, "{corrupt");
  await expect(restarted.rpc("saveTemplate", { title: "无法保存", recipe })).rejects.toThrow("未覆盖");
  expect(readFileSync(file, "utf8")).toBe("{corrupt");
  expect(restarted.provider.requests).toEqual([]);
});

it("requires an unmodified, session-bound preview, rejects executable steps and invalidates a changed template", async () => {
  const app = await boot();
  const other = app.ctx.sessions.create({ cwd: dataDir, model: { provider: "scripted", model: "test" } });
  const save = { title: "只读审查", recipe: { ...template, path: "inspect", focus: {} } };
  for (const invalid of [{ command: "echo 1" }, { path: "bash" }, { path: "constructor" }, { tools: ["bash"] },
    { path: "inspect", focus: { change: "write" } }, { budget: 0 }, { budget: Infinity }, { focus: { review: "x".repeat(801) } }]) {
    const recipe = { ...save.recipe, ...invalid };
    await expect(app.preview({ ...initial, template: recipe })).rejects.toThrow();
    await expect(app.rpc("saveTemplate", { ...save, recipe })).rejects.toThrow();
  }
  const source = await app.rpc("saveTemplate", save) as SavedTemplate;
  const plan = await app.preview({ revision: null, template: source.recipe, source });
  const start = { revision: null, stage: "review", previewKey: plan.key, confirmed: true };
  await expect(app.rpc("run", initial)).rejects.toThrow("预览");
  await expect(app.rpc("run", { ...start, confirmed: false })).rejects.toThrow("确认");
  await expect(app.rpc("run", { ...start, template })).rejects.toThrow("预览");
  await expect(app.rpc("run", { ...start, sessionId: other.id })).rejects.toThrow("当前会话");
  await app.rpc("deleteTemplate", { source });
  await expect(app.rpc("run", start)).rejects.toThrow("删除");
  await expect(app.rpc("run", start)).rejects.toThrow("预览");
  const expiring = await app.preview();
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
  try {
    await expect(app.rpc("run", { ...start, previewKey: expiring.key })).rejects.toThrow("过期");
  } finally {
    clock.mockRestore();
  }
  const fresh = await app.preview();
  app.session.setModel({ provider: "scripted", model: "another" });
  await expect(app.rpc("run", { ...start, previewKey: fresh.key })).rejects.toThrow("重新预览");
  expect(app.provider.requests).toHaveLength(0);
  expect((await app.get()).flow).toBeUndefined();
});

it("does not restart a saved workflow automatically or exceed the original total retry limit", async () => {
  const app = await boot();
  const source = await app.rpc("saveTemplate", { title: "审查重试", recipe: template }) as SavedTemplate;
  const preview = await app.preview({ ...initial, source });
  const record: Flow = {
    ...source.recipe, revision: "limited", id: "limited", sourceName: source.title, reviewOnly: false,
    attempts: Array.from({ length: 12 }, (_, i) => ({
      stage: "review", callId: "call-" + i, status: "failed", cost: 0, turns: 1, note: "not met", tools: [],
    })),
  };
  app.session.append("custom", { ns: "workflow-runner", data: record });
  await app.session.flush();
  const resumed = await boot(app.session.id);
  expect((await resumed.get()).flow).toEqual(record);
  await expect(resumed.run({ revision: record.revision, stage: "review" })).rejects.toThrow("重试次数");
  await expect(resumed.rpc("run", { revision: record.revision, stage: "review", confirmed: true, previewKey: preview.key }))
    .rejects.toThrow("预览");
  expect(resumed.provider.requests).toHaveLength(0);
});

it.each([["inspect", "review"], ["verify", "verify"]])("runs only the selected %s step with frozen inputs and no write tools", async (path, stage) => {
  const app = await boot();
  const recipe = { ...template, path, focus: { [stage]: "Confirm UTF-8 bytes" } };
  const source = await app.rpc("saveTemplate", { title: "编码检查", recipe }) as SavedTemplate;
  const plan = await app.preview({ revision: null, template: source.recipe, source });
  expect(plan).toMatchObject({ model: "scripted / test", sourceName: "编码检查" });
  expect(app.provider.requests).toHaveLength(0);
  app.provider.push(read, report(false), read, report(true));
  await app.rpc("run", { revision: null, previewKey: plan.key, confirmed: true, stage });
  const failed = await app.wait();
  expect(nextStage(failed)).toBe(stage);
  await app.rpc("deleteTemplate", { source });
  await app.run({ revision: failed.revision, stage });
  const result = await app.wait();
  expect(result.attempts.map(item => item.stage)).toEqual([stage, stage]);
  expect(nextStage(result)).toBeUndefined();
  const commands = app.calls.filter(c => c.name === "delegate_task");
  expect(commands).toHaveLength(2);
  for (const command of commands) {
    expect(command.args).toMatchObject({ permission: "read-only", allowShell: false, forkContext: false });
    expect(command.args.task).toContain("Confirm UTF-8 bytes");
  }
});
