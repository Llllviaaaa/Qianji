import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginMutationResult, PluginSwitchParams, PluginSwitchPlan } from "@qianji/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { builtinPluginDefinitions, corePlugins } from "../src/agent-plugins.ts";
import { readHarnessConfig } from "../src/harness-config.ts";
import { createHost } from "../src/host.ts";
import { PluginManager } from "../src/plugin-manager.ts";
import { pluginsStorePath, readPluginsStore, updatePluginsStore } from "../src/plugin-store.ts";
import { setup as setupBot } from "./bot-feature-fixture.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const change = (id: string, enabled = true) => ({ id, enabled });
const agent = (...changes: PluginSwitchParams["changes"]): PluginSwitchParams => ({ changes, mode: "agent" });

async function setupAgent() {
  const dataDir = mkdtempSync(join(tmpdir(), "qj-switch-"));
  const version = "0.4.2";
  const host = createHost({ version, dataDir, plugins: corePlugins() });
  const manager = new PluginManager(host.ctx, {
    dataDir, version, hostMode: "agent",
    bundledPluginsDirs: [join(dataDir, "bundled")],
    builtins: () => builtinPluginDefinitions(dataDir, readHarnessConfig(join(dataDir, "harness.json")).config, {
      gateway: { token: "test", pageOrigins: [] },
    }),
  });
  cleanup.push(async () => {
    await manager.dispose();
    await host.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  await host.start();
  const external = (id: string, manifest: Record<string, unknown>, body = "export function apply() {}", workspace?: string) => {
    const dir = join(workspace ? join(workspace, ".qianji") : dataDir, "plugins", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      name: id, version: "1.0.0", qianji: { id, name: id, host: "./index.ts", ...manifest },
    }));
    writeFileSync(join(dir, "index.ts"), body);
    if (!workspace) updatePluginsStore(dataDir, draft => { draft.plugins[id] = { enabled: false }; });
    return dir;
  };
  const apply = async (params: PluginSwitchParams) => {
    const plan = await manager.planSwitch(params);
    expect(plan.blockers).toEqual([]);
    return manager.applySwitch({ ...params, key: plan.key });
  };
  return { host, manager, dataDir, external, apply };
}

describe("preview and commit Host plugin switches", () => {
  it("uses declared client slots and target modes without hardcoded consumer IDs or loading their code", async () => {
    const { manager, dataDir, external, apply } = await setupAgent();
    const bundled = (id: string, target: "agent" | "bot") => {
      const dir = join(dataDir, "bundled", id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({
        name: id, version: "1.0.0", qianji: { id, client: "./client.ts", targets: [target] },
      }));
      writeFileSync(join(dir, "client.ts"), "export function apply() {}");
    };
    bundled("web-preview", "agent");
    bundled("custom-bot-only", "bot");
    const add = (id: string, slots: string[]) => {
      const dir = external(id, { host: false, client: "./client.ts", contributes: { slots } });
      writeFileSync(join(dir, "client.ts"), "throw new Error('not evaluated during preview')");
    };
    add("capture-a", ["webPreview.review"]);
    add("capture-b", ["webPreview.review", "hub.pages"]);
    await manager.sync();
    expect((await manager.list()).some(p => p.id === "custom-bot-only")).toBe(false);
    await apply(agent(change("web-preview", false)));
    const request = agent(change("capture-a"));
    const plan = await manager.planSwitch(request);
    expect(plan.blockers).toEqual([]);
    expect(plan.steps).toMatchObject([{ id: "web-preview", automatic: true }, { id: "capture-a", automatic: false }]);
    expect(plan.warnings.join()).toContain("capture-a");
    const optional = await manager.planSwitch(agent(change("capture-b")));
    expect(optional.steps.map(p => p.id)).toEqual(["capture-b"]);
    expect(optional.warnings.join()).toContain("webPreview.review");
    await apply(request);
    const disable = await manager.planSwitch(agent(change("web-preview", false)));
    expect(disable.impacts.map(p => p.id)).toContain("capture-a");
    add("other", ["webPreview.review"]);
    await expect(manager.applySwitch({ ...agent(change("web-preview", false)), key: disable.key })).rejects.toThrow();
  });

  it("blocks incompatible disk plugins on cold boot and legacy enables, including lazy client bundles", async () => {
    const { manager, dataDir, external } = await setupAgent();
    const marker = join(dataDir, "ran.txt");
    const id = "too-new";
    const dir = external(id, { minHostVersion: "2.0.0", client: "./client.js" }, `
      import { writeFileSync } from "node:fs";
      writeFileSync(${JSON.stringify(marker)}, "ran");
      export function apply() {}
    `);
    writeFileSync(join(dir, "client.js"), "export function apply() {}");
    updatePluginsStore(dataDir, draft => { draft.plugins[id] = { enabled: true }; });
    await manager.sync();
    expect((await manager.list()).find(p => p.id === id)).toMatchObject({
      status: "errored", error: expect.stringContaining("不兼容"), hasClient: false,
    });
    await expect(manager.clientBundle(id)).rejects.toThrow();
    expect((await manager.setEnabled(id, false)).plugin?.status).toBe("disabled");
    expect((await manager.setEnabled(id, true)).plugin?.status).toBe("errored");
    await manager.setScope(id, "agent", false);
    expect((await manager.setScope(id, "agent", true)).plugin?.status).toBe("errored");
    expect(existsSync(marker)).toBe(false);
    const manifest = join(dir, "package.json");
    const write = (maxHostVersion: string) => writeFileSync(manifest, JSON.stringify({
      name: id, version: "1.0.0", qianji: { maxHostVersion, host: "./index.ts", client: "./client.js" },
    }));
    write("0.4.2");
    expect((await manager.reload(id)).plugin?.status).toBe("active");
    expect(existsSync(marker)).toBe(true);
    expect((await manager.clientBundle(id)).code).toBeTruthy();
    write("0.3.0");
    await expect(manager.clientBundle(id)).rejects.toThrow();
    writeFileSync(join(dir, "index.ts"), 'throw new Error("wrong version");');
    const hmr = await manager.reload(id);
    expect(hmr.plugin).toMatchObject({ status: "active", error: expect.stringContaining("保留原有"), hasClient: false });
    await expect(manager.clientBundle(id)).rejects.toThrow();
  }, 30000);

  it("refuses incompatible local links and updates before replacing a working install, then accepts a fixed update", async () => {
    const { manager, dataDir } = await setupAgent();
    await manager.sync();
    const dir = join(dataDir, "source");
    const marker = join(dataDir, "revision.txt");
    mkdirSync(dir);
    const write = (version: string, minHostVersion: string) => {
      writeFileSync(join(dir, "package.json"), JSON.stringify({
        name: "compat", version, qianji: { host: "./index.ts", minHostVersion },
      }));
      writeFileSync(join(dir, "index.ts"), `import { writeFileSync } from "node:fs";
        writeFileSync(${JSON.stringify(marker)}, "${version}"); export function apply() {}`);
    };
    write("1.0.0", "5.0.0");
    await expect(manager.install({ channel: "local", spec: dir, link: true })).rejects.toThrow("不兼容");
    expect(existsSync(marker)).toBe(false);
    write("1.0.0", "0.4.0");
    await manager.install({ channel: "local", spec: dir, link: false });
    write("2.0.0", "5.0.0");
    await expect(manager.update("compat")).rejects.toThrow("不兼容");
    expect((await manager.reload("compat")).plugin?.version).toBe("1.0.0");
    expect(readFileSync(marker, "utf8")).toBe("1.0.0");
    write("2.0.1", "0.4.2");
    expect((await manager.update("compat")).plugin?.status).toBe("active");
    expect(readFileSync(marker, "utf8")).toBe("2.0.1");
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { windowsHide: true, stdio: "pipe" });
    const commit = () => {
      git("add", "index.ts", "package.json");
      git("-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-m", "fixture");
    };
    git("init");
    commit();
    await manager.install({ channel: "git", spec: dir });
    write("3.0.0", "5.0.0");
    commit();
    await expect(manager.update("compat")).rejects.toThrow("不兼容");
    expect((await manager.reload("compat")).plugin?.version).toBe("2.0.1");
    write("3.0.1", "0.4.2");
    commit();
    expect((await manager.update("compat")).plugin?.version).toBe("3.0.1");
    expect(readFileSync(marker, "utf8")).toBe("3.0.1");
  }, 30000);

  it("explains swarm suspension, resumes the still-enabled RPC and protects required gateways", async () => {
    const { manager, host, apply, dataDir } = await setupAgent();
    await manager.sync();
    const swarmMethods = () => host.ctx.rpc.methods().filter(method => method.startsWith("swarm."));
    const before = swarmMethods();
    expect(before.length).toBeGreaterThan(0);
    const stop = agent(change("swarm", false));
    const plan = await manager.planSwitch(stop);
    expect(plan.blockers).toEqual([]);
    expect(plan.steps.map(p => p.id)).toEqual(["swarm"]);
    expect(plan.impacts).toContainEqual(expect.objectContaining({ id: "swarm-rpc" }));
    expect(swarmMethods()).toEqual(before);
    expect(readPluginsStore(dataDir).plugins.swarm).toBeUndefined();
    const paused = await manager.applySwitch({ ...stop, key: plan.key });
    const dependent = paused.plugins.find(p => p.id === "swarm-rpc");
    expect(dependent).toMatchObject({ enabled: true, status: "pending", missingInject: ["swarm"] });
    expect(dependent?.dependencies).toContainEqual(expect.objectContaining({ id: "swarm", required: true }));
    expect(swarmMethods()).toEqual([]);
    const resume = agent(change("swarm-rpc"));
    expect((await manager.planSwitch(resume)).steps).toMatchObject([{ id: "swarm", automatic: true }]);
    expect((await apply(resume)).plugin?.status).toBe("active");
    expect(swarmMethods()).toEqual(before);
    await expect(manager.applySwitch({ ...stop, key: plan.key })).rejects.toThrow(/重新预览/);
    for (const id of ["agent-loop", "rpc-gateway", "web-server"]) {
      const bad = agent(change("swarm", false), change(id, false));
      const blocked = await manager.planSwitch(bad);
      expect(blocked.blockers.join()).toContain("受保护");
      await expect(manager.applySwitch({ ...bad, key: blocked.key })).rejects.toThrow();
      expect(swarmMethods()).toEqual(before);
    }
    expect((await manager.planSwitch(agent(change("swarm", false), change("swarm-rpc")))).blockers.join()).toContain("同时");
    await manager.setScope("swarm", "agent", false);
    await manager.setScope("swarm", "agent", true);
    expect(swarmMethods()).toEqual(before);
  }, 30000);

  it("resolves Bot's functional dependency through real RPCs without coupling inbox and connector lifetimes", async () => {
    const h = await setupBot();
    const request = { mode: "bot", changes: [change("bot-process-sensor"), change("bot-email")] };
    await h.toggle("bot-inbox", false);
    await h.toggle("bot-process-sensor", false);
    await h.toggle("bot-patrol", false);
    await h.toggle("bot-email", false);
    const plan = await h.call("plugin.planSwitch", request) as PluginSwitchPlan;
    expect(plan.blockers).toEqual([]);
    expect(plan.steps).toMatchObject([
      { id: "bot-patrol", automatic: true }, { id: "bot-process-sensor", automatic: false }, { id: "bot-email", automatic: false },
    ]);
    expect(h.ctx.tools.get("bot_watch_process")).toBeUndefined();
    const result = await h.call("plugin.applySwitch", { ...request, key: plan.key }) as PluginMutationResult;
    expect(result.plugins.find(p => p.id === "bot-inbox")?.enabled).toBe(false);
    expect(h.ctx.tools.get("bot_watch_process")).toBeDefined();
    await h.restart();
    expect(h.ctx.tools.get("bot_watch_process")).toBeDefined();
    expect(h.ctx.rpc.methods()).toContain("bot.connector.email.test");
    const disable = { mode: "bot", changes: [change("bot-patrol", false)] };
    const stop = await h.call("plugin.planSwitch", disable) as PluginSwitchPlan;
    expect(stop.impacts.map(p => p.id)).toContain("bot-process-sensor");
    await h.call("plugin.applySwitch", { ...disable, key: stop.key });
    expect(h.ctx.tools.get("bot_watch_process")).toBeUndefined();
    expect(h.ctx.rpc.methods()).toContain("bot.connector.processes.test");
    await expect(h.call("plugin.planSwitch", { mode: "bot", changes: [{ id: "bot-patrol", enabled: "no" }] })).rejects.toThrow();
    await expect(h.call("plugin.applySwitch", request)).rejects.toThrow();
    const cross = await h.call("plugin.planSwitch", { ...request, mode: "agent" }) as PluginSwitchPlan;
    expect(cross.blockers.length).toBeGreaterThan(0);
  }, 30000);

  it("does not import external providers for preview and rechecks entries, grants and requested changes before applying", async () => {
    const { manager, host, dataDir, external, apply } = await setupAgent();
    const marker = join(dataDir, "loaded.txt");
    const dir = external("z-external", { provides: ["switchFixture"] }, `
      import { writeFileSync } from "node:fs";
      import { Service } from "@deepseek-ai/cordis";
      writeFileSync(${JSON.stringify(marker)}, "loaded");
      export default class Fixture extends Service {
        static provide = "switchFixture";
        constructor(ctx) { super(ctx, "switchFixture"); }
      }
    `);
    external("a-consumer", { inject: ["switchFixture", "rpc"] }, `
      export function apply(ctx) { ctx.rpc.method("fixture.available", async () => true); }
    `);
    await manager.sync();
    const request = agent(change("a-consumer"));
    const preview = await manager.planSwitch(request);
    expect(preview.blockers).toEqual([]);
    expect(preview.steps).toMatchObject([{ id: "z-external", automatic: true }, { id: "a-consumer", automatic: false }]);
    expect(preview.warnings.join()).toContain("z-external");
    expect(preview.warnings.join()).toContain("完全信任");
    expect(existsSync(marker)).toBe(false);
    const entry = join(dir, "index.ts");
    writeFileSync(entry, readFileSync(entry, "utf8") + "\n// changed\n");
    await expect(manager.applySwitch({ ...request, key: preview.key })).rejects.toThrow(/重新预览/);
    const next = await manager.planSwitch(request);
    await expect(manager.applySwitch({ ...agent(change("z-external")), key: next.key })).rejects.toThrow(/重新预览/);
    expect(existsSync(marker)).toBe(false);
    expect((await apply(request)).plugin?.status).toBe("active");
    expect(existsSync(marker)).toBe(true);
    expect(host.ctx.rpc.methods()).toContain("fixture.available");
    await apply(agent(change("z-external", false)));
    expect(host.ctx.rpc.methods()).not.toContain("fixture.available");
    const restart = await manager.planSwitch(agent(change("z-external")));
    expect(restart.impacts.map(item => item.id)).toContain("a-consumer");
    expect(restart.warnings.join()).toContain("a-consumer");
  }, 30000);

  it("remembers runtime-only service declarations until their entry changes, and never imports a replacement to infer metadata", async () => {
    const { manager, dataDir, external, apply } = await setupAgent();
    const dir = external("legacy-provider", {}, `
      import { Service } from "@deepseek-ai/cordis";
      export default class Legacy extends Service {
        static provide = "legacySwitchService";
        constructor(ctx) { super(ctx, "legacySwitchService"); }
      }
    `);
    external("legacy-consumer", {}, 'export const inject = ["legacySwitchService"]; export function apply() {}');
    await manager.sync();
    await manager.setEnabled("legacy-provider", true);
    await manager.setEnabled("legacy-consumer", true);
    const stop = agent(change("legacy-provider", false), change("legacy-consumer", false));
    await apply(stop);
    const restart = agent(change("legacy-consumer"));
    const plan = await manager.planSwitch(restart);
    expect(plan.steps).toMatchObject([{ id: "legacy-provider", automatic: true }, { id: "legacy-consumer" }]);
    expect((await apply(restart)).plugin?.status).toBe("active");
    await apply(stop);
    const marker = join(dataDir, "unexpected-import.txt");
    writeFileSync(join(dir, "index.ts"), `import { writeFileSync } from "node:fs";
      writeFileSync(${JSON.stringify(marker)}, "ran"); export function apply() {}`);
    expect((await manager.planSwitch(restart)).blockers.join()).toContain("legacySwitchService");
    expect(existsSync(marker)).toBe(false);
  }, 30000);

  it("keeps dialogue rewind usable when optional code checkpoints are disabled", async () => {
    const { manager, dataDir, apply } = await setupAgent();
    const dir = join(dataDir, "bundled", "smart-rewind");
    mkdirSync(dir, { recursive: true });
    const { qianji } = JSON.parse(readFileSync(join("plugins", "smart-rewind", "package.json"), "utf8"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      name: "smart-rewind", version: "0.1.0", qianji: { builtinDependencies: qianji.builtinDependencies },
    }));
    writeFileSync(join(dir, "index.ts"), "export function apply() {}");
    await manager.sync();
    const disable = agent(change("checkpoints", false));
    expect((await manager.planSwitch(disable)).impacts).toContainEqual(expect.objectContaining({ id: "smart-rewind" }));
    await apply(disable);
    await apply(agent(change("smart-rewind", false)));
    const request = agent(change("smart-rewind"));
    const plan = await manager.planSwitch(request);
    expect(plan.warnings.join()).toContain("回退对话");
    expect(plan.steps.map(p => p.id)).toEqual(["smart-rewind"]);
    expect((await apply(request)).plugin?.status).toBe("active");
    expect((await manager.list()).find(p => p.id === "checkpoints")?.enabled).toBe(false);
  }, 30000);

  it("rejects ambiguous, cyclic, unavailable, wrong-mode and incompatible providers before any write", async () => {
    const { manager, dataDir, external } = await setupAgent();
    external("one", { provides: ["dup"] });
    external("two", { provides: ["dup"] });
    external("consumer", { inject: ["dup"] });
    external("host-collision", { provides: ["tools"] });
    external("alpha", { inject: ["b"], provides: ["a"] });
    external("beta", { inject: ["a"], provides: ["b"] });
    external("missing", { inject: ["absent"] });
    external("future", { minHostVersion: "9.0.0" });
    external("bot-only", { targets: ["bot"] });
    await manager.sync();
    const before = readFileSync(pluginsStorePath(dataDir), "utf8");
    for (const [id, message] of Object.entries({
      consumer: "多个提供方", alpha: "循环依赖", missing: "缺少服务", future: "不兼容", "bot-only": "不支持",
      "host-collision": "重复注册",
    })) {
      const params = agent(change(id));
      const plan = await manager.planSwitch(params);
      expect(plan.blockers.join(), id).toContain(message);
      await expect(manager.applySwitch({ ...params, key: plan.key })).rejects.toThrow();
    }
    expect(readFileSync(pluginsStorePath(dataDir), "utf8")).toBe(before);
  }, 30000);

  it("reverts a failed batch and never treats an untrusted workspace as a service source", async () => {
    const { manager, dataDir, external } = await setupAgent();
    const workspace = join(dataDir, "project");
    external("broken", {}, 'throw new Error("startup failure"); export function apply() {}');
    external("local", {}, "export function apply() {}", workspace);
    await manager.sync({ workspace });
    const scoped = { ...agent(change("local")), workspace };
    expect((await manager.planSwitch(scoped)).blockers.join()).toContain("信任");
    const batch = agent(change("swarm", false), change("broken"));
    const plan = await manager.planSwitch(batch);
    expect(plan.blockers).toEqual([]);
    await expect(manager.applySwitch({ ...batch, key: plan.key })).rejects.toThrow("已还原");
    expect((await manager.list()).find(p => p.id === "swarm")?.status).toBe("active");
    expect(readPluginsStore(dataDir).plugins.broken?.enabled).toBe(false);
    await manager.workspaceTrustSet(workspace, true);
    await manager.setScope("local", "agent", false, workspace);
    const trusted = await manager.planSwitch(scoped);
    expect(trusted.blockers).toEqual([]);
    await manager.workspaceTrustSet(workspace, false);
    await expect(manager.applySwitch({ ...scoped, key: trusted.key })).rejects.toThrow(/重新预览/);
    expect((await manager.list(workspace)).find(p => p.id === "local")?.status).toBe("untrusted");
  }, 30000);
});
