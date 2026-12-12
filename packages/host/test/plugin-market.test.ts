import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginChangedNotification, PluginClientBundleResult, PluginMarketListResult, PluginMutationResult } from "@qianji/protocol";
import { createHost } from "../src/host.ts";
import { PluginManager } from "../src/plugin-manager.ts";
import { ClientBundleRegistry } from "../src/client-bundles.ts";
import { atomicReplaceDir } from "../src/plugin-files.ts";
import { readPluginsStore } from "../src/plugin-store.ts";
import * as pluginsRpc from "../src/plugins-rpc.ts";
import { RpcGateway } from "../src/rpc.ts";
import { WebServer } from "../src/web-server.ts";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0).reverse()) await close();
});

async function harness() {
  const dataDir = mkdtempSync(join(tmpdir(), "qj-plugin-market-"));
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
  const host = createHost({
    version: "0.4.0", dataDir,
    plugins: [[WebServer, { pageOrigins: ["http://tauri.localhost"] }], [RpcGateway, { token: "a".repeat(32) }]],
  });
  await host.start();
  cleanups.push(() => host.stop());
  const changes: PluginChangedNotification[] = [];
  const manager = new PluginManager(host.ctx, {
    dataDir, version: "0.4.0", hostMode: "agent", onChanged: (event) => changes.push(event),
  });
  cleanups.push(() => manager.dispose());
  await host.ctx.plugin(pluginsRpc, { manager });
  await manager.sync();
  const handlers = (host.ctx.rpc as unknown as {
    handlers: Map<string, (params: unknown, call: unknown) => unknown>;
  }).handlers;
  async function rpc<T>(method: string, params: unknown = {}): Promise<T> {
    const handler = handlers.get(method);
    if (!handler) throw new Error("Missing " + method);
    return (await handler(params, { signal: new AbortController().signal, notify: () => {} })) as T;
  }
  return {
    dataDir, manager, changes, rpc,
    list: async () => (await rpc<PluginMarketListResult>("plugin.market.list")).items,
    install: (id: string, version = "1.0.0") => rpc<PluginMutationResult>("plugin.market.install", { id, version }),
  };
}

describe("packaged plugin marketplace", () => {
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
    const updated = await install(id);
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
    const stage = join(dataDir, "staged");
    mkdirSync(stage);
    expect(() => atomicReplaceDir(stage, dir, () => { throw new Error("disk full"); })).toThrow("disk full");
    expect(readFileSync(client, "utf8")).toBe(before);
  });
});
