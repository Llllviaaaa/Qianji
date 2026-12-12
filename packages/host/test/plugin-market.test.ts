import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { PluginClientBundleResult, PluginMarketUpdatePreview } from "@qianji/protocol";
import { ClientBundleRegistry } from "../src/client-bundles.ts";
import * as pluginStore from "../src/plugin-store.ts";
import { readPluginsStore } from "../src/plugin-store.ts";
import { harness } from "./plugin-market-fixture.ts";

describe("packaged plugin marketplace", () => {
  it("preserves new files written to the installed version while an update is compiling", async () => {
    const { install, manager, dataDir, rpc } = await harness();
    const id = "quick-notes";
    await install(id);
    const dir = join(dataDir, "plugins", id);
    const manifest = join(dir, "package.json");
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), version: "0.9.9" }));
    const params = { id, version: "1.0.0" };
    const preview = await rpc<PluginMarketUpdatePreview>("plugin.market.previewUpdate", params);
    const local = join(dir, "local.txt");
    const compile = ClientBundleRegistry.prototype.compile;
    vi.spyOn(ClientBundleRegistry.prototype, "compile").mockImplementationOnce(function (this: ClientBundleRegistry, ...args) {
      writeFileSync(local, "keep");
      return compile.apply(this, args);
    });
    await expect(manager.install({ ...params, updateKey: preview.key })).rejects.toThrow("原目录已变化");
    expect(readFileSync(local, "utf8")).toBe("keep");
  });

  it("lists optional plugins without enabling them and classifies bundled official entries", async () => {
    const { list, manager } = await harness();
    manager.addBundledPluginsDir(resolve("plugins"));
    await manager.sync();
    const items = await list();
    expect(items.filter((item) => item.kind === "market").map((item) => item.id)).toEqual(["text-workshop", "quick-notes"]);
    const repo = "https://github.com/Llllviaaaa/Qianji";
    expect(items.filter((item) => item.kind === "market").every((item) => item.sourceUrl === repo)).toBe(true);
    expect(items.find((item) => item.id === "quick-prompts")).toMatchObject({
      status: "builtin", kind: "builtin", sourceUrl: repo + "/tree/master/plugins/quick-prompts",
    });
    expect(items.every((item) => item.name && item.capabilities.length >= 2 && item.author === "千机")).toBe(true);
    expect((await manager.list()).some((plugin) => plugin.id === "text-workshop")).toBe(false);
  });

  it.each(["text-workshop", "quick-notes"])("installs, compiles, updates, removes and reinstalls %s", async (id) => {
    const { install, list, manager, dataDir, changes, rpc } = await harness();
    expect((await list()).find((item) => item.id === id)?.status).toBe("available");
    const result = await install(id);
    expect(result.plugin).toMatchObject({
      id, version: "1.0.0", tier: "user", enabled: true, status: "active",
      targets: ["agent"], scopes: { agent: true, bot: false },
      origin: { channel: "market", spec: id }, hasHost: false, hasClient: true, removable: true,
    });
    expect(result.plugin?.error).toBeUndefined();
    expect(result.plugin?.clientError).toBeUndefined();
    expect(changes.some((event) => event.reason === "installed" && event.changedIds.includes(id))).toBe(true);
    const client = await rpc<PluginClientBundleResult>("plugin.clientBundle", { id });
    expect(client.code).toContain(id + "-panel");
    expect(client.code).toContain("menubar.tools");
    expect((await list()).find((item) => item.id === id)?.status).toBe("installed");

    const folder = join(dataDir, "plugins", id);
    const manifestPath = join(folder, "package.json");
    const original = JSON.parse(readFileSync(manifestPath, "utf8"));
    await manager.configure(id, { sample: "preserved" });
    await manager.setEnabled(id, false);
    writeFileSync(manifestPath, JSON.stringify({ ...original, version: "0.9.9" }));
    expect((await list()).find((item) => item.id === id)?.status).toBe("update");
    const params = { id, version: "1.0.0" };
    await expect(install(id)).rejects.toThrow("先查看更新差异");
    await expect(manager.update(id)).rejects.toThrow("先查看更新差异");
    await manager.update();
    expect(JSON.parse(readFileSync(manifestPath, "utf8")).version).toBe("0.9.9");
    const preview = () => rpc<PluginMarketUpdatePreview>("plugin.market.previewUpdate", params);
    const first = await preview();
    expect(first.current).toMatchObject({ version: "0.9.9", host: null, client: "client.tsx" });
    expect(first.next).toMatchObject({ version: "1.0.0", host: null, client: "client.tsx", dependencies: [], targets: ["agent"] });
    writeFileSync(manifestPath, JSON.stringify({ ...original, version: "0.9.9", dependencies: { example: "^1" } }));
    await expect(manager.install({ ...params, updateKey: first.key })).rejects.toThrow("重新确认");
    const second = await preview();
    expect(second.current.dependencies).toEqual([{ kind: "dependencies", name: "example", range: "^1" }]);
    const updated = await manager.install({ ...params, updateKey: second.key });
    expect(updated.plugin).toMatchObject({ status: "disabled", enabled: false, version: "1.0.0" });
    expect(readPluginsStore(dataDir).plugins[id]?.config).toEqual({ sample: "preserved" });
    expect(updated.plugin?.origin?.installedAt).toEqual(result.plugin?.origin?.installedAt);
    expect(updated.plugin?.origin?.updatedAt).toBeDefined();
    await manager.setEnabled(id, true);
    expect((await manager.update(id)).plugin?.status).toBe("active");
    await rpc("plugin.remove", { id });
    expect(existsSync(folder)).toBe(false);
    expect(readPluginsStore(dataDir).plugins[id]).toBeUndefined();
    expect((await list()).find((item) => item.id === id)?.status).toBe("available");
    expect((await install(id)).plugin?.status).toBe("active");
  });

  it("rejects arbitrary sources, stale versions and an unrelated local plugin with the same ID", async () => {
    const { list, install, manager, dataDir } = await harness();
    await expect(install("../text-workshop")).rejects.toThrow(/官方市场/);
    await expect(install("https://example.invalid/tool")).rejects.toThrow(/官方市场/);
    await expect(install("quick-notes", "9.9.9")).rejects.toThrow(/版本/);
    const folder = join(dataDir, "manual");
    mkdirSync(folder);
    writeFileSync(join(folder, "package.json"), JSON.stringify({
      name: "text-workshop", version: "0.1.0", qianji: { id: "text-workshop", client: "./client.js" },
    }));
    writeFileSync(join(folder, "client.js"), "export function apply() {}");
    await manager.install({ channel: "local", spec: folder, link: true });
    expect((await list()).find((item) => item.id === "text-workshop")?.status).toBe("blocked");
    await expect(install("text-workshop")).rejects.toThrow(/同名插件/);
    expect(readFileSync(join(folder, "client.js"), "utf8")).toBe("export function apply() {}");
    expect(existsSync(join(dataDir, "plugins", "text-workshop"))).toBe(false);
  });

  it("keeps the current files on compile errors or metadata write failures", async () => {
    const { install, dataDir } = await harness();
    await install("quick-notes");
    const dir = join(dataDir, "plugins", "quick-notes");
    const client = join(dir, "client.tsx");
    const before = readFileSync(client, "utf8");
    vi.spyOn(ClientBundleRegistry.prototype, "compile").mockRejectedValueOnce(new Error("fixture compilation failed"));
    await expect(install("quick-notes")).rejects.toThrow("fixture compilation failed");
    expect(readFileSync(client, "utf8")).toBe(before);
    vi.spyOn(pluginStore, "writePluginsStore").mockImplementationOnce(() => { throw new Error("disk full"); });
    await expect(install("quick-notes")).rejects.toThrow("disk full");
    expect(readFileSync(client, "utf8")).toBe(before);
  });
});
