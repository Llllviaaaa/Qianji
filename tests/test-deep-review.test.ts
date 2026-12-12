import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentLoop } from "@qianji/agent-loop";
import { Permissions } from "@qianji/permissions";
import type { RpcHandler } from "@qianji/rpc";
import * as subagents from "@qianji/subagents";
import * as guards from "@qianji/tool-guards";
import { ScriptedProvider, textReply, toolReply, useScriptedProvider } from "@qianji/testkit";
import { textOutput } from "@qianji/tools";
import { corePlugins } from "../packages/host/src/agent-plugins.ts";
import { createHost, type Host } from "../packages/host/src/host.ts";
import { RpcGateway } from "../packages/host/src/rpc.ts";
import { WebServer } from "../packages/host/src/web-server.ts";
import review from "../plugins/code-review/host.ts";
import deep from "../plugins/deep-review/host.ts";
import { busy, type Preview, type State } from "../plugins/deep-review/shared.ts";

const scope = { mode: "staged" };
const read = toolReply([{ id: "look", name: "code_review_diff", args: scope }]);
const report = (...items: object[]) => textReply(JSON.stringify({ items }));
const issue = { file: "sample.ts", line: 2, side: "new", quote: "return 5;", reason: "returns a constant" };
const verified = { id: 1, verdict: "confirmed", evidence: "sample(0) now returns 5" };
let host: Host | undefined;
let dataDir: string;
afterEach(async () => {
  await host?.stop();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
});

async function setup() {
  dataDir = mkdtempSync(join(tmpdir(), "qj-dr-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dataDir, windowsHide: true });
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  const change = (v: string) => {
    writeFileSync(join(dataDir, "sample.ts"), "function sample(i) {\n  return " + v + ";\n}\n");
    git("add", "sample.ts");
  };
  change("5");
  host = createHost({
    version: "test", dataDir,
    plugins: [...corePlugins(), [WebServer, { pageOrigins: [] }], [RpcGateway, { token: "x".repeat(48) }],
      [AgentLoop], [Permissions, { defaultPermission: "read-only" }], [guards], [review], [deep], [subagents]],
  });
  await host.start();
  const { ctx } = host;
  const provider = new ScriptedProvider();
  useScriptedProvider(ctx, provider);
  const session = ctx.sessions.create({ cwd: dataDir, model: { provider: "scripted", model: "test" } });
  const tools: string[] = [];
  ctx.on("tools/pre-execute", call => { tools.push(call.name); return undefined; });
  ctx.tools.register({ name: "web_fetch", readOnly: true, description: "network", parameters: { type: "object" }, execute: () => textOutput("ok") });
  const rpc = async (action: string, params: object = {}) => {
    const handler = (ctx.rpc as unknown as { handlers: Map<string, RpcHandler> }).handlers.get("deepReview." + action);
    if (!handler) throw new Error("Missing deep review RPC");
    return handler({ sessionId: session.id, ...params }, {} as Parameters<RpcHandler>[1]);
  };
  const wait = () => vi.waitFor(async () => {
    const { last } = await rpc("get") as State;
    if (!last || busy(last)) throw new Error("review still running");
    return last;
  }, { timeout: 10000, interval: 20 });
  const preview = await rpc("preview", scope) as Preview;
  const start = () => rpc("start", { ...scope, previous: null, key: preview.key });
  return { provider, start, rpc, change, wait, tools, preview };
}

it("two independent readers share one scoped patch, deduplicate and verify in a fresh third session", async () => {
  const app = await setup();
  app.provider.push(read, read, report(issue), report(issue), read, report(verified));
  expect(app.preview.files).toEqual(["sample.ts"]);
  // A third consecutive call adds an advisory block. It does not change the patch.
  expect(await app.rpc("preview", scope)).toEqual(app.preview);
  await app.start();
  const item = await app.wait();
  expect(item.warnings).toEqual([]);
  expect(item.status).toBe("done");
  expect(item.issues).toHaveLength(1);
  expect(item.issues[0]).toMatchObject({ channel: "staged", verdict: "confirmed", evidence: verified.evidence });
  expect(item.issues[0].reports).toHaveLength(2);
  expect(new Set(item.children.map(child => child.id)).size).toBe(3);
  expect(app.tools.filter(name => name === "delegate_task")).toHaveLength(2);
  for (const request of app.provider.requests) expect(request.tools?.map(tool => tool.name)).toEqual(["code_review_diff"]);
  await expect(app.start()).rejects.toThrow("已变化");
}, 15000);

it("excludes invented quotes and rejects self-reported work without matching tools", async () => {
  const app = await setup();
  app.provider.push(read, report(issue), report({ ...issue, quote: "return 42;" }));
  await app.start();
  const item = await app.wait();
  expect(item.status).toBe("partial");
  expect(item.issues).toEqual([]);
  expect(item.warnings).toHaveLength(2);
  expect(item.children).toHaveLength(2);
});

it("prevents scope drift before launch and invalidates a result if Git changed during verification", async () => {
  const app = await setup();
  app.change("6");
  await expect(app.start()).rejects.toThrow("已变化");
  expect(app.provider.requests).toHaveLength(0);
  app.change("5");
  app.provider.push(() => { app.change("NEW_PRIVATE_MARKER"); return read; }, read, report(issue), report(), read, report(verified));
  await app.start();
  const item = await app.wait();
  expect(item.status).toBe("stale");
  expect(JSON.stringify(app.provider.requests)).not.toContain("NEW_PRIVATE_MARKER");
  expect(item.issues[0].verdict).toBe("unknown");
});

it("rejects reads beyond the selected scope and preserves cancellation", async () => {
  const app = await setup();
  const broader = toolReply([{ id: "diff", name: "code_review_diff", args: {} }]);
  app.provider.push(broader, broader, report(issue), report(issue));
  await app.start();
  const failed = await app.wait();
  expect(failed.status).toBe("failed");
  expect(failed.issues).toHaveLength(0);
  const block = async function* (_: unknown, signal: AbortSignal) {
    if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    yield* report();
  };
  app.provider.push(block, block);
  const next = await app.rpc("start", { ...scope, key: app.preview.key, previous: failed.id }) as { id: string };
  await vi.waitFor(() => expect(app.provider.requests).toHaveLength(6));
  await expect(app.rpc("cancel", { id: failed.id })).rejects.toThrow("已变化");
  await app.rpc("cancel", next);
  expect((await app.wait()).status).toBe("cancelled");
});
