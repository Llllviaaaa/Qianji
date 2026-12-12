import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BotPluginConnectorCatalogItem } from "@qianji/protocol";
import { describe, expect, it, vi } from "vitest";
import { scaffoldPluginFiles } from "../src/plugin-scaffold.ts";
import { deferred, setup } from "./bot-feature-fixture.ts";

const pluginId = "resource-fixture", connectorId = "app_resource_fixture";
type Fixture = Awaited<ReturnType<typeof setup>>;

async function fixture(code: string) {
  const h = await setup();
  const dir = join(h.botDataDir, pluginId);
  scaffoldPluginFiles({ template: "connector-process", targetDir: dir, pluginId });
  writeFileSync(join(dir, "worker.mjs"), code);
  await h.manager.install({ channel: "local", spec: dir, link: true, watch: false });
  return { h, dir };
}

async function catalog(h: Fixture) {
  const response = await h.call("bot.connector.pluginCatalog") as { items: BotPluginConnectorCatalogItem[] };
  return response.items;
}

const checkOnly = { force: false };

describe("connector process resources and directory ownership", () => {
  it("stops a live worker tree even if a grandchild inherits stdout and allows another call", async () => {
    const { h, dir } = await fixture(`
      import { spawn } from "node:child_process";
      export default async ({ method }) => {
        if (method !== "patrol") return { connected: true };
        spawn(process.execPath, ["-e", "require('node:fs').writeFileSync('started',String(process.pid));setTimeout(()=>{},8000)"],
          { windowsHide: true, stdio: ["ignore", "inherit", "ignore"] });
        await new Promise(resolve => setTimeout(resolve, 8000));
        return [];
      };`);
    const reg = h.ctx.connectors.get(connectorId);
    if (!reg?.patrol || !reg.status) throw new Error("Missing test connector");
    const cancel = new AbortController();
    const pending = reg.patrol(cancel.signal).catch(error => String(error));
    const path = join(dir, "started");
    await vi.waitFor(() => expect(existsSync(path)).toBe(true), { timeout: 4000 });
    const pid = Number(readFileSync(path, "utf8"));
    cancel.abort();
    expect(await pending).toContain("取消");
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 2000 });
    expect(await reg.status()).toMatchObject({ connected: true });
  }, 20_000);

  it("bounds pipe drain after direct worker exit when a child keeps the stream open", async () => {
    const { h } = await fixture(`
      import { spawn } from "node:child_process";
      export default ({ method }) => {
        if (method !== "patrol") return { connected: true };
        const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},4000)"],
          { windowsHide: true, stdio: ["ignore", "inherit", "ignore"] });
        child.unref();
        process.exit(2);
      };`);
    const reg = h.ctx.connectors.get(connectorId);
    if (!reg?.patrol || !reg.status) throw new Error("Missing test connector");
    const start = Date.now();
    await expect(reg.patrol()).rejects.toThrow(/异常退出|未关闭输出/);
    expect(Date.now() - start).toBeLessThan(3000);
    expect(await reg.status()).toMatchObject({ connected: true });
  }, 20_000);

  it("remembers patrol items once per mount and hides account information after a configuration change", async () => {
    const { h } = await fixture(`
      export default ({method, config}) => {
        const item = { title: "Fixture update", summary: "unchanged" };
        return method === "patrol" ? [item, item] : { connected: true, accountLabel: config.label || "initial" };
      };`);
    await h.store.configureProactive({ processSensor: { enabled: false } });
    await h.call("bot.connector.pluginConnect", { pluginId, connectorId });
    const publish = vi.spyOn(h.store, "createFeedItem");
    await h.call("bot.patrol.runNow", checkOnly);
    await h.call("bot.patrol.runNow", checkOnly);
    expect(publish).toHaveBeenCalledTimes(1);
    await h.manager.reload(pluginId);
    await h.call("bot.patrol.runNow", checkOnly);
    expect(publish).toHaveBeenCalledTimes(2);
    await h.manager.configure(pluginId, { label: "changed" });
    const item = (await catalog(h)).find(entry => entry.pluginId === pluginId);
    expect(item).toMatchObject({ runtimeConnected: false, runtimeError: "插件或配置已变更，请重新连接" });
    expect(item?.runtimeAccountLabel).toBeUndefined();
    await h.call("bot.patrol.runNow", checkOnly);
    expect(publish).toHaveBeenCalledTimes(2);
    await h.call("bot.connector.pluginConnect", { pluginId, connectorId });
    expect((await catalog(h)).find(entry => entry.pluginId === pluginId))
      .toMatchObject({ runtimeConnected: true, runtimeAccountLabel: "changed" });
  }, 30_000);

  it("never reads a different owner's status through a colliding manifest and drops stale registrations", async () => {
    const h = await setup();
    const sample = (await h.manager.list())[0];
    const template = { ...sample, enabled: true, scopes: { agent: false, bot: true } };
    vi.spyOn(h.manager, "list").mockResolvedValue([
      { ...template, id: "collision", connectors: [{ id: "shared", name: "Wrong", tagline: "Wrong" }] },
      { ...template, id: "owner", connectors: [] },
    ]);
    const started = deferred<AbortSignal | undefined>();
    const pending = deferred<{ connected: boolean; accountLabel: string }>();
    const remove = h.ctx.connectors.register({
      id: "shared", pluginId: "owner", status: signal => { started.resolve(signal); return pending.promise; },
    });
    const stale = catalog(h);
    const signal = await started.promise;
    remove();
    h.ctx.connectors.register({ id: "shared", pluginId: "owner", status: () => ({ connected: true, accountLabel: "new" }) });
    expect(signal?.aborted).toBe(true);
    expect(await stale).toEqual([]);
    pending.resolve({ connected: true, accountLabel: "stale" });
    expect(await catalog(h)).toEqual([expect.objectContaining({ pluginId: "owner", runtimeAccountLabel: "new" })]);
  }, 20_000);

  it("bounds noncooperative status and patrol hooks independently and discards late feed entries", async () => {
    const h = await setup();
    const sample = (await h.manager.list())[0];
    vi.spyOn(h.manager, "list").mockResolvedValue([
      { ...sample, id: "owner", enabled: true, scopes: { agent: false, bot: true }, connectors: [] },
    ]);
    const pending = deferred<{ title: string; summary: string }[]>();
    let query: AbortSignal | undefined, poll: AbortSignal | undefined;
    h.ctx.connectors.register({
      id: "slow", pluginId: "owner",
      status(signal) { query = signal; return new Promise(() => {}); },
      patrol(signal) { poll = signal; return pending.promise; },
    });
    h.ctx.connectors.register({
      id: "fast", pluginId: "owner", status: () => ({ connected: true, accountLabel: "healthy" }),
      patrol: async () => [{ title: "Valid", summary: "ok" }],
    });
    await h.store.configureProactive({
      appPolicies: { slow: { connected: true, backgroundSync: true }, fast: { connected: true, backgroundSync: true } },
      processSensor: { enabled: false },
    });
    const publish = vi.spyOn(h.store, "createFeedItem");
    const [items] = await Promise.all([catalog(h), h.call("bot.patrol.runNow", checkOnly)]);
    expect(items).toEqual([
      expect.objectContaining({ runtimeConnected: false, runtimeError: "连接器状态查询超时" }),
      expect.objectContaining({ runtimeConnected: true, runtimeAccountLabel: "healthy" }),
    ]);
    expect(query?.aborted).toBe(true);
    expect(poll?.aborted).toBe(true);
    pending.resolve([{ title: "Stale", summary: "too late" }]);
    await Promise.resolve();
    expect(publish.mock.calls.map(([title]) => title)).toEqual(["Valid"]);
  }, 20_000);
});
