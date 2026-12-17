import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { readPluginManifest } from "../src/plugin-manifest.ts";
import { verifyPluginDirectory } from "../src/plugin-verify.ts";
import { scaffoldPluginFiles } from "../src/plugin-scaffold.ts";
import { PluginManager } from "../src/plugin-manager.ts";
import { setup } from "./bot-feature-fixture.ts";

const id = "work-journal";
const connect = { pluginId: id, connectorId: "work_journal" };
const example = resolve("examples/plugins/work-journal");
async function prepare() {
  const h = await setup();
  const source = join(h.botDataDir, "fixture");
  const dir = join(h.botDataDir, "journal");
  const file = join(dir, "qianji-journal.md");
  mkdirSync(dir);
  cpSync(example, source, { recursive: true });
  const pkg = join(source, "package.json");
  const worker = join(source, "journal.mjs");
  const manifest = JSON.parse(readFileSync(pkg, "utf8"));
  const install = async () => {
    await h.manager.install({ channel: "local", spec: source, link: true, watch: false });
    await h.manager.configure(id, { directory: dir });
    expect((await h.manager.list()).find(item => item.id === id)).toMatchObject({ status: "active", scopes: { agent: false, bot: true } });
  };
  return { h, source, dir, file, pkg, worker, manifest, install };
}

describe("out-of-process connectors", () => {
  it.each([true, false])("propagates desktop installs, updates and removals without a second Bot install (link=%s)", async link => {
    const { h, source, dir, manifest, pkg } = await prepare();
    const desktop = new PluginManager(h.parent.ctx, {
      dataDir: h.dataDir, version: "0.4.2", hostMode: "agent",
      onCatalogMutation: async change => h.manager.sync(change),
    });
    try {
      await desktop.install({ channel: "local", spec: source, link, watch: false });
      expect(desktop.getCandidate(id)).toMatchObject({ enabled: false, targets: ["bot"] });
      expect(h.ctx.tools.get("journal_append")).toBeDefined();
      await h.manager.configure(id, { directory: dir });
      await h.call("bot.connector.pluginConnect", connect);
      expect(JSON.stringify(await h.invoke("journal_recent", {}))).toContain("还没有工作记录");
      await h.toggle(id, false);
      manifest.version = "1.1.0";
      writeFileSync(pkg, JSON.stringify(manifest));
      await desktop.update(id);
      expect((await h.manager.list()).find(p => p.id === id)).toMatchObject({ version: "1.1.0", status: "disabled" });
      await h.toggle(id, true);
      await h.restart();
      expect(JSON.stringify(await h.invoke("journal_recent", {}))).toContain("还没有工作记录");
      await desktop.remove(id);
      expect(h.ctx.tools.get("journal_append")).toBeUndefined();
      expect(h.ctx.connectors.get("work_journal")).toBeUndefined();
      expect(existsSync(source)).toBe(true);
    } finally { await desktop.dispose(); }
  });

  it("scaffolds a usable standalone connector without modifying any host files", async () => {
    const h = await setup();
    const dir = join(h.botDataDir, "scaffold");
    scaffoldPluginFiles({ template: "connector-process", targetDir: dir, pluginId: "test-account" });
    expect((await verifyPluginDirectory(dir)).errors).toEqual([]);
    await h.manager.install({ channel: "local", spec: dir, link: true });
    await h.call("bot.connector.pluginConnect", { pluginId: "test-account", connectorId: "app_test_account" });
    expect(JSON.stringify(await h.invoke("app_test_account_status", {}))).toContain("test-account");
  });

  it("requires a new connection after changing the journal location", async () => {
    const { h, install, file } = await prepare();
    await install();
    await h.call("bot.connector.pluginConnect", connect);
    await h.manager.configure(id, { directory: h.botDataDir });
    expect((await h.invoke("journal_recent", {})).isError).toBe(true);
    expect((await h.invoke("journal_append", { note: "should not queue" })).isError).toBe(true);
    expect((await h.store.ensureLoaded()).pendingApprovals).toHaveLength(0);
    await h.call("bot.connector.pluginConnect", connect);
    expect(JSON.stringify(await h.invoke("journal_recent", {}))).toContain("还没有工作记录");
    expect(existsSync(file)).toBe(false);
  });

  it("asks once for manual MCP writes with no policy and does not grant local access", async () => {
    const h = await setup();
    const run = vi.fn(() => ({ content: [] }));
    h.ctx.tools.register({ name: "fixture_mcp_post", group: "mcp_manual", parameters: { type: "object" },
      description: "mock outbound call", readOnly: false, execute: run });
    const grant = vi.spyOn(h.store.computer.localExec, "grantSession");
    const state = await h.store.ensureLoaded();
    await h.invoke("fixture_mcp_post", { text: "draft" });
    expect(run).not.toHaveBeenCalled();
    const draft = state.pendingApprovals[0];
    expect(draft.kind).toBe("connector-tool");
    await h.store.resolveApproval(draft.id, "approved");
    expect(run).toHaveBeenCalledTimes(1);
    expect(grant).not.toHaveBeenCalled();
    await h.store.configureProactive({ appPolicies: { manual: { connected: false, policy: "low-risk-auto" } } });
    expect((await h.invoke("fixture_mcp_post", {})).isError).toBe(true);
    expect(state.pendingApprovals).toHaveLength(0);
  });

  it("verifies, installs, reads, approves one write, patrols, updates and removes an independent plugin", async () => {
    const { h, source, file, pkg, manifest, install } = await prepare();
    expect((await verifyPluginDirectory(source)).errors).toEqual([]);
    await install();
    const catalog = await h.call("bot.connector.pluginCatalog");
    // The plugin reports the canonical directory; the journal itself does not exist yet.
    const reported = join(realpathSync.native(dirname(file)), basename(file));
    expect(catalog).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({
      pluginId: id, runtimeConnected: true,
      runtimeAccountLabel: reported,
    })]) });
    expect((await h.invoke("journal_recent", {})).isError).toBe(true);
    await h.call("bot.connector.pluginConnect", connect);
    expect(JSON.stringify(await h.invoke("journal_recent", {}))).toContain("还没有工作记录");
    const denied = await h.invoke("journal_append", { note: "reviewed entry" });
    expect(denied.isError).toBe(true);
    expect(existsSync(file)).toBe(false);
    const state = await h.store.ensureLoaded();
    const item = state.pendingApprovals[0];
    expect(item).toMatchObject({ kind: "connector-tool", recipient: reported });
    expect(await h.store.approvePendingForSession(state.mainSessionId)).toEqual([]);
    const grant = vi.spyOn(h.store.computer.localExec, "grantSession");
    const local = vi.spyOn(h.store.computer.localExec, "exec");
    await h.store.resolveApproval(item.id, "approved");
    expect(local).not.toHaveBeenCalled();
    expect(grant).not.toHaveBeenCalled();
    await expect(h.store.resolveApproval(item.id, "approved")).rejects.toThrow();
    expect(readFileSync(file, "utf8").split("reviewed entry")).toHaveLength(2);
    expect(JSON.stringify(await h.invoke("journal_recent", {}))).toContain("reviewed entry");
    await h.call("bot.patrol.runNow");
    expect(JSON.stringify((await h.store.snapshot()).feed)).toContain("工作日志有更新");
    manifest.version = "1.1.0";
    writeFileSync(pkg, JSON.stringify(manifest));
    await h.manager.update(id);
    expect((await h.manager.list()).find(item => item.id === id)?.version).toBe("1.1.0");
    expect(JSON.stringify(await h.invoke("journal_recent", {}))).toContain("reviewed entry");
    await h.call("bot.connector.pluginDisconnect", connect);
    expect((await h.invoke("journal_recent", {})).isError).toBe(true);
    await h.manager.remove(id);
    expect(h.ctx.connectors.get(connect.connectorId)).toBeUndefined();
    expect(h.ctx.tools.get("journal_append")).toBeUndefined();
    expect(existsSync(file)).toBe(true);
  });

  it("invalidates queued calls on policy, owner and session lifetime changes", async () => {
    const { h, install, file } = await prepare();
    await install();
    await h.call("bot.connector.pluginConnect", connect);
    const state = await h.store.ensureLoaded();
    for (const change of ["policy", "owner", "restart"]) {
      await h.invoke("journal_append", { note: "must not write" });
      const item = state.pendingApprovals[0];
      expect(item.kind).toBe("connector-tool");
      if (change === "policy") {
        await h.store.configureProactive({ appPolicies: { work_journal: { connected: true, policy: "strict-read-only" } } });
      } else if (change === "owner") {
        await h.toggle(id, false);
        await h.toggle(id, true);
      } else await h.restart();
      await expect(h.store.resolveApproval(item.id, "approved")).rejects.toThrow();
      expect(existsSync(file)).toBe(false);
      await h.store.resolveApproval(item.id, "denied");
      if (change === "policy") await h.call("bot.connector.pluginConnect", connect);
    }
  });

  it("rejects incompatible packages before launch", async () => {
    const { source, pkg, manifest } = await prepare();
    for (const patch of [{ version: 2 }, { timeoutMs: 0 }, { tools: [{ name: "bad" }] }]) {
      manifest.qianji.connectorProcess = { version: 1, ...patch };
      writeFileSync(pkg, JSON.stringify(manifest));
      expect(() => readPluginManifest(source, "user")).toThrow();
    }
  });

  it("shares one run among status checks, so a connect is not turned away while they are slow", async () => {
    const { h, worker, install } = await prepare();
    writeFileSync(worker, `export default async ({ method }) => {
      if (method === "status") await new Promise(resolve => setTimeout(resolve, 400));
      return { connected: true, accountLabel: method };
    }`);
    await install();
    const reg = h.ctx.connectors.get("work_journal");
    const checks = [reg?.status?.(), reg?.status?.(), reg?.status?.(AbortSignal.timeout(5000))];
    const connected = reg?.connect?.({ config: {} });
    expect(await connected).toMatchObject({ connected: true, accountLabel: "connect" });
    for (const check of await Promise.all(checks)) expect(check).toMatchObject({ connected: true, accountLabel: "status" });
    // An abandoned check does not hold the others up.
    await expect(reg?.status?.(AbortSignal.timeout(50))).rejects.toThrow();
    expect(await reg?.status?.()).toMatchObject({ connected: true });
  });

  it("bounds a hanging, crashing or noisy child, pauses repeat failures and recovers after reload", async () => {
    const { h, pkg, worker, manifest, install } = await prepare();
    manifest.qianji.connectorProcess.timeoutMs = 1200;
    writeFileSync(pkg, JSON.stringify(manifest));
    writeFileSync(worker, `export default ({params}) => {
      if (params.args?.mode === "crash") process.exit(2);
      if (params.args?.mode === "noise") return "a".repeat(270000);
      if (params.args?.mode === "hang") for (;;) {}
      return { connected: true, accountLabel: "fixture" };
    }`);
    await install();
    await h.call("bot.connector.pluginConnect", connect);
    for (const [mode, expected] of [["crash", "异常退出"], ["noise", "超过"], ["hang", "超时"], ["crash", "暂停"]]) {
      const output = await h.invoke("journal_recent", { mode });
      expect(JSON.stringify(output)).toContain(expected);
    }
    await h.manager.reload(id);
    const pending = h.invoke("journal_recent", { mode: "hang" });
    await new Promise(resolve => setTimeout(resolve, 100));
    await h.toggle(id, false);
    expect((await pending).isError).toBe(true);
    await h.toggle(id, true);
    expect(await h.ctx.connectors.get("work_journal")?.status?.()).toMatchObject({ connected: true });
  });
});
