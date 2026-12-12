import { Context } from "@deepseek-ai/cordis";
import { Commands } from "@qianji/commands";
import { Permissions } from "@qianji/permissions";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import * as toolFs from "@qianji/tool-fs";
import { Tools, type ToolOutput } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importExternalModule } from "../src/plugin-bridge.ts";
import { loadEngine } from "../../../plugins/code-insights/workspace.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => { for (const fn of cleanups.splice(0)) await fn(); });

const textOf = (result: ToolOutput) => result.content.map((c) => c.type === "text" ? c.text : "").join(" ");
const a = "export const score = 5;\r\n";
const b = "import { score } from './a';\nconsole.log(score);\n";
async function setup(mode: "ask" | "read-only" = "ask") {
  const cwd = mkdtempSync(join(tmpdir(), "qj-symbol-"));
  const put = (path: string, text: string) => writeFileSync(join(cwd, path), text);
  const read = (path: string) => readFileSync(join(cwd, path), "utf8");
  const ctx = new Context();
  cleanups.push(async () => {
    await ctx.fiber.dispose();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  put("a.ts", a);
  put("b.js", b);
  const fake = join(cwd, "node_modules", "typescript");
  mkdirSync(fake, { recursive: true });
  writeFileSync(join(fake, "index.js"), 'throw Error("untrusted workspace compiler");');
  await ctx.plugin(Sessions);
  await ctx.plugin(Commands);
  await ctx.plugin(Tools, { requirePolicy: true });
  await ctx.plugin(Ui);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(Permissions, { defaultPermission: mode });
  await ctx.plugin(toolFs);
  const entry = resolve("plugins/code-insights/host.ts");
  const plugin = await importExternalModule(entry, 1) as typeof import("../../../plugins/code-insights/host.ts");
  const fiber = await ctx.plugin(plugin);
  const approvals: string[] = [];
  const control = { approve: (_file: string) => true };
  ctx.ui.attach({ request: () => {}, cancel: () => {}, notify: () => {} });
  ctx.permissions.registerConfirmHandler(({ toolName, args }) => {
    if (toolName === "edit") {
      const path = String(args.path);
      approvals.push(path);
      return Promise.resolve(control.approve(path));
    }
    return Promise.resolve(true);
  });
  const env = { cwd, signal: new AbortController().signal, sessionId: ctx.sessions.create({ cwd }).id };
  const run = (name: string, args: Record<string, unknown>, sessionId = env.sessionId) =>
    ctx.tools.execute({ name, args, id: "call" }, { ...env, sessionId });
  const preview = async () => {
    const out = await run("code_symbol", { action: "rename", path: "a.ts", line: 1, column: 14, newName: "tally" });
    expect(out.isError, textOf(out)).toBeFalsy();
    const { previewId, files, newName } = out.details as { previewId: string; files: string[]; newName: string };
    expect(files.sort()).toEqual(["a.ts", "b.js"]);
    return { previewId, files, newName };
  };
  return { ctx, env, fiber, approvals, control, read, put, run, preview };
}

describe("code-insights bundled Host plugin", () => {
  it("loads through the Host bridge, queries TS + JS without importing project code and unloads", async () => {
    const { ctx, env, fiber, run } = await setup();
    const result = await ctx.commands.run("symbol", "definition b.js:2:13", env);
    expect(result.output).toContain("a.ts:1:14");
    const refs = await run("code_symbol", { action: "references", path: "a.ts", line: 1, column: 14 });
    expect(refs.details).toMatchObject({ total: 3 });
    expect((await run("code_symbol", { action: "references", path: "../a.ts", line: 1, column: 1 })).isError).toBe(true);
    expect(() => loadEngine(env.cwd)).toThrow("缺少 TypeScript");
    await fiber.dispose();
    expect(ctx.tools.get("code_symbol")).toBeUndefined();
    expect(ctx.tools.get("symbol_rename_apply")).toBeUndefined();
    expect((await ctx.commands.run("symbol", "", env)).handled).toBe(false);
  }, 20000);

  it("uses the session's real file observations and stops if a required read is denied", async () => {
    const { ctx, run, preview, read, env, approvals } = await setup();
    const direct = await run("edit", { path: "a.ts", edits: [{ oldText: "score", newText: "tally" }] });
    expect(textOf(direct)).toContain("FS_NOT_OBSERVED");
    approvals.length = 0;
    const observed: string[] = [];
    ctx.on("tools/result", (call, _env, output) => {
      if (call.name === "read" && !output.isError) observed.push(String(call.args.path));
    });
    const off = ctx.on("tools/pre-execute", (call) => {
      if (call.name === "read" && call.args.path === "b.js") return { deny: true, reason: "blocked read" };
    });
    const denied = await run("symbol_rename_apply", await preview());
    expect(textOf(denied)).toContain("blocked read");
    expect(observed).toEqual(["a.ts"]);
    expect(approvals).toEqual([]);
    expect(read("a.ts")).toBe(a);
    expect(read("b.js")).toBe(b);
    off();
    observed.length = 0;
    const approved = await run("symbol_rename_apply", await preview(), env.sessionId);
    expect(approved.isError, textOf(approved)).toBeFalsy();
    expect(observed).toEqual(["a.ts", "b.js"]);
    expect(approvals).toEqual(["a.ts", "b.js"]);
  }, 20000);

  it("holds writes until every normal edit permission succeeds and binds the preview to one session", async () => {
    const { run, preview, read, approvals, control, ctx, env } = await setup();
    const args = await preview();
    expect(read("a.ts")).toBe(a);
    expect((await run("symbol_rename_apply", args, ctx.sessions.create({ cwd: env.cwd }).id)).isError).toBe(true);
    expect((await run("symbol_rename_apply", { ...args, files: ["a.ts"] })).isError).toBe(true);
    control.approve = (path) => path !== "b.js";
    expect((await run("symbol_rename_apply", args)).isError).toBe(true);
    expect(approvals).toEqual(["a.ts", "b.js"]);
    expect(read("a.ts")).toBe(a);
    expect(read("b.js")).toBe(b);
    control.approve = () => true;
    const valid = await preview();
    const applied = await run("symbol_rename_apply", valid);
    expect(applied.isError, textOf(applied)).toBeFalsy();
    expect(read("a.ts")).toBe(a.replace("score", "tally"));
    expect(read("b.js")).toBe(b.replaceAll("score", "tally"));
    expect((await run("symbol_rename_apply", valid)).isError).toBe(true);
  }, 20000);

  it("does not launch a workspace TypeScript executable through post-edit diagnostics", async () => {
    const { env, run, preview, put, read } = await setup();
    const marker = join(env.cwd, "compiler-ran");
    const bin = join(env.cwd, "node_modules", "typescript", "bin");
    mkdirSync(bin, { recursive: true });
    put("tsconfig.json", '{"compilerOptions":{"allowJs":true}}');
    writeFileSync(join(bin, "tsc"), 'require("node:fs").writeFileSync("compiler-ran", "yes");');
    const applied = await run("symbol_rename_apply", await preview());
    expect(applied.isError, textOf(applied)).toBeFalsy();
    expect(read("a.ts")).toContain("tally");
    expect(read("b.js")).toContain("tally");
    expect(existsSync(marker)).toBe(false);
    // Positive control: the ordinary file plugin discovers the test executable for this project.
    await run("diagnostics", { paths: ["a.ts"] });
    expect(existsSync(marker)).toBe(true);
  }, 20000);

  it("rechecks all sources after the last prompt and before the first edit", async () => {
    const { run, preview, read, put, control } = await setup();
    const stale = await preview();
    put("b.js", b + "// changed");
    expect((await run("symbol_rename_apply", stale)).isError).toBe(true);
    expect(read("a.ts")).toBe(a);
    const current = await preview();
    control.approve = (path) => {
      if (path === "b.js") put("a.ts", a + "// changed during approval");
      return true;
    };
    expect((await run("symbol_rename_apply", current)).isError).toBe(true);
    expect(read("a.ts")).toBe(a + "// changed during approval");
    expect(read("b.js")).toBe(b + "// changed");
  }, 20000);

  it("permits preview and denies application in read-only mode", async () => {
    const { run, preview, read } = await setup("read-only");
    expect((await run("symbol_rename_apply", await preview())).isError).toBe(true);
    expect(read("a.ts")).toBe(a);
    expect(read("b.js")).toBe(b);
  }, 20000);
});
