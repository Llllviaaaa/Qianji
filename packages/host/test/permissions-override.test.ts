import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { textOutput } from "@qianji/tools";
import { builtinPluginDefinitions, corePlugins } from "../src/agent-plugins.ts";
import { readHarnessConfig } from "../src/harness-config.ts";
import { createHost } from "../src/host.ts";
import { PluginManager } from "../src/plugin-manager.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0)) await fn(); });

const replacement = (register: boolean) => String.raw`
import { Service } from "@deepseek-ai/cordis";
export default class CustomPolicy extends Service {
  static provide = "permissions";
  static inject = ["tools"];
  rules = { blockWriteOutsideWorkspace: true };
  constructor(ctx) {
    super(ctx, "permissions");
    ${register ? 'ctx.tools.registerPolicy(call => call.name === "read" ? {allow:true} : {deny:true,reason:"custom policy"});' : ''}
  }
  modes() { return this.defaultModes(); }
  defaultModes() { return { permission: "read-only", agentMode: "agent", effective: "read-only" }; }
  set() { return 1; }
  registerConfirmHandler() { return () => {}; }
}
`;

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "qj-guard-"));
  const host = createHost({
    version: "test", dataDir, plugins: corePlugins(dataDir, { requireToolPolicy: true }),
  });
  const ctx = host.ctx;
  const manager = new PluginManager(ctx, {
    version: "test", dataDir, hostMode: "agent",
    builtins: () => builtinPluginDefinitions(dataDir, readHarnessConfig(join(dataDir, "harness.json")).config, {
      permission: "read-only",
    }).filter((p) => ["permissions", "tool-fs", "tool-bash"].includes(p.id)),
  });
  cleanup.push(async () => {
    await manager.dispose();
    await host.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  await host.start();
  const session = ctx.sessions.create({ cwd: dataDir });
  const target = join(dataDir, "should-not-exist.txt");
  const run = async (name: string, args: Record<string, unknown>) => {
    const result = await ctx.tools.execute({ id: "probe", name, args }, {
      cwd: dataDir, sessionId: session.id, signal: new AbortController().signal,
    });
    expect(result.isError).toBe(true);
    expect(existsSync(target)).toBe(false);
    return result.content.map((p) => p.type === "text" ? p.text : "").join(" ");
  };
  const write = () => run("write", { path: target, content: "unsafe" });
  const override = (source: string, targets: string[] = ["agent"]) => {
    const dir = join(dataDir, "plugins", "permissions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      name: "custom-policy", version: "1.0.0",
      qianji: { id: "permissions", name: "Custom policy", targets, host: "./host.ts", inject: ["tools"], provides: ["permissions"] },
    }));
    writeFileSync(join(dir, "host.ts"), source);
  };
  return { ctx, manager, override, write, run, dataDir };
}

describe("Agent permission policy lifecycle", () => {
  it("rejects stored and live disables and keeps the real write and shell tools guarded", async () => {
    const { ctx, manager, dataDir, write, run } = await setup();
    writeFileSync(join(dataDir, "plugins.json"), JSON.stringify({
      plugins: { permissions: { enabled: false, scopes: { agent: false } } },
    }));
    await manager.sync();
    expect(manager.getCandidate("permissions")).toMatchObject({
      enabled: true, canDisable: false, canOverride: true, scopes: { agent: true },
    });
    await expect(manager.setEnabled("permissions", false)).rejects.toThrow("cannot be disabled");
    await expect(manager.setScope("permissions", "agent", false)).rejects.toThrow("cannot be disabled");
    expect(ctx.tools.hasPolicy()).toBe(true);
    expect(await write()).toContain("read-only");
    expect(await run("bash", { command: "echo blocked" })).toContain("read-only");
  });

  it("rolls back an override with a fake service, accepts a real replacement and recovers on removal", async () => {
    const { manager, override, write } = await setup();
    override(replacement(false));
    await manager.sync();
    expect((await manager.list()).find((p) => p.id === "permissions")?.error).toContain("register a tool policy");
    expect(await write()).toContain("read-only");
    override(replacement(true));
    await manager.reload("permissions");
    expect(await write()).toContain("custom policy");
    override("export function apply(){throw Error('broken policy')}");
    await manager.reload("permissions");
    expect(await write()).toContain("custom policy");
    await manager.remove("permissions");
    expect(await write()).toContain("read-only");
  });

  it("keeps the builtin when an override targets only Bot", async () => {
    const { manager, override, write } = await setup();
    override(replacement(true), ["bot"]);
    await manager.sync();
    expect(await write()).toContain("read-only");
  });

  it("blocks execution during a gap and rejects in-flight approval from an unloaded provider", async () => {
    const { ctx, run } = await setup();
    ctx.tools.register({
      name: "sensitive", description: "probe", parameters: { type: "object" }, execute: () => textOutput("ran"),
    });
    expect(await run("sensitive", {})).toContain("policy is unavailable");
    const remove = ctx.tools.registerPolicy(() => {
      remove();
      return { allow: true };
    });
    expect(await run("sensitive", {})).toContain("policy changed");
  });
});
