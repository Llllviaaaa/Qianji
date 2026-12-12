import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { PluginMarketItem, PluginMarketListResult, PluginMarketUpdatePreview, PluginMutationResult } from "@qianji/protocol";
import { harness } from "./plugin-market-fixture.ts";
import * as network from "../src/plugin-market-network.ts";
import * as installer from "../src/plugin-installer.ts";
import { marketDigest, parseMarketIndex } from "../src/plugin-market-index.ts";
import { readPluginsStore } from "../src/plugin-store.ts";

const official = network.OFFICIAL_INDEX;
const custom = "https://example.org/index.json";
const other = "https://raw.githubusercontent.com/foo/other/main/tools/index.json";

function make(id: string, version = "1.0.0", kind = "market", client = "export function apply() {}") {
  const manifest = { name: id, version, qianji: { id, client: "./client.ts", targets: ["agent"] } };
  const files = { "package.json": JSON.stringify(manifest), "client.ts": client };
  const bytes = Buffer.from(JSON.stringify({ files }));
  const item = {
    id, name: id, version, author: "test", description: "test", kind, minHostVersion: "0.4.1",
    source: { type: "bundle", url: "./" + id + ".json", sha256: marketDigest(bytes) },
    screenshots: ["./example.png"], usage: "Usage", changelog: "Changelog", downloadCount: 15,
  };
  return { item, bytes, files };
}

async function setup() {
  const { manager, rpc, dataDir, install } = await harness("0.4.2");
  const pages = new Map<string, Buffer>();
  const request = vi.spyOn(network, "downloadMarketDocument").mockImplementation(async (url) => {
    const data = pages.get(url);
    if (!data) throw new Error("offline");
    return data;
  });
  const publish = (url: string, ...fixtures: ReturnType<typeof make>[]) => {
    pages.set(url, Buffer.from(JSON.stringify({ schemaVersion: 1, name: "示例目录", items: fixtures.map((f) => f.item) })));
    for (const { item, bytes } of fixtures) pages.set(new URL(item.source.url, url).href, bytes);
  };
  const list = (refresh = true) => rpc<PluginMarketListResult>("plugin.market.list", { refresh });
  const get = async (id: string) => {
    const found = (await list()).items.find((e) => e.id === id);
    if (!found) throw new Error("Missing entry " + id);
    return found;
  };
  const preview = ({ id, version, revision, sourceId }: PluginMarketItem) =>
    rpc<PluginMarketUpdatePreview>("plugin.market.previewUpdate", { id, version, revision, sourceId });
  const confirm = ({ id, version, revision, sourceId }: PluginMarketItem, updateKey?: string) =>
    rpc<PluginMutationResult>("plugin.market.install", { id, version, revision, sourceId, updateKey });
  const source = (method: string, key: string) => rpc<PluginMarketListResult>("plugin.market." + method + "Source",
    method === "add" ? { url: key } : { sourceId: key });
  return { manager, request, pages, publish, list, dataDir, get, preview, confirm, source, local: install };
}

describe("online plugin catalogs", () => {
  it("normalizes GitHub directory and file links, blocks unsafe origins and invalid artifact pins", () => {
    expect(network.normalizeMarketUrl("https://github.com/foo/other/tree/main/tools")).toBe(other);
    expect(network.normalizeMarketUrl("https://github.com/foo/other/blob/main/tools/index.json")).toBe(other);
    expect(network.normalizeMarketUrl("https://github.com/foo/other")).toBe(other.replace("tools/", ""));
    for (const url of ["http://host.io", "https://localhost", "https://127.1", "https://[::1]", "https://x@y.com/",
      "https://internal.local", "file:///secret", "https://x.y/path#hash", "https://site.xyz?signed=1"]) {
      expect(() => network.normalizeMarketUrl(url)).toThrow();
    }
    for (const ip of ["127.0.0.1", "10.2.0.1", "172.20.0.4", "192.168.0.1", "169.254.169.254", "100.66.2.1"]) {
      expect(network.isPublicIPv4(ip)).toBe(false);
    }
    expect(network.isPublicIPv4("8.8.8.8")).toBe(true);
    const { item } = make("one");
    for (const source of [{ type: "npm", package: "file:foo" }, { type: "git", spec: "local-path" },
      { type: "github", repository: "org/repo", commit: "main" }, { ...item.source, sha256: "" },
      { type: "github", repository: "org/repo", commit: "1".repeat(40), path: "../elsewhere" },
      { type: "shell", command: "invalid" }]) {
      expect(() => parseMarketIndex({ schemaVersion: 1, items: [{ ...item, source }] }, "one", custom)).toThrow();
    }
  });

  it("keeps the last good snapshot on invalid or offline refresh and never contacts an unselected source", async () => {
    const { publish, pages, list, request, source, manager } = await setup();
    publish(official, make("a"));
    publish(other, make("b"));
    const first = await list();
    expect(first.sources[0]).toMatchObject({ id: "official", count: 1, status: "ready" });
    expect((await list(false)).items).toEqual(first.items);
    expect(request).toHaveBeenCalledTimes(1);
    pages.set(official, Buffer.from("invalid"));
    const cached = await list();
    expect(cached.sources[0]).toMatchObject({ status: "cached" });
    expect(cached.items).toEqual(first.items);
    const next = await source("add", "https://github.com/foo/other/tree/main/tools");
    expect(next.items.map((v) => v.id)).toEqual(["b"]);
    await expect(source("add", other)).rejects.toThrow(/已经添加/);
    pages.clear();
    expect((await list()).sources[1]).toMatchObject({ status: "cached" });
    const offline = await source("select", "local");
    expect(offline.items.some((v) => v.sourceId)).toBe(false);
    expect(offline.sources.every((s) => s.status === "idle" && !s.error)).toBe(true);
    const calls = request.mock.calls.length;
    await list();
    await manager.marketCatalog({ cacheOnly: true });
    expect(request).toHaveBeenCalledTimes(calls);
    const removed = await source("remove", next.activeSourceId);
    expect(removed.sources).toHaveLength(1);
    await expect(source("remove", "official")).rejects.toThrow();
  });

  it("deduplicates local and official copies, enforces host range, and preserves disabled state during migration", async () => {
    const { publish, list, local, get, preview, confirm, manager } = await setup();
    const newer = make("future");
    newer.item.minHostVersion = "0.10.0";
    publish(official, make("quick-notes"), newer);
    const catalog = await list();
    expect(catalog.items.filter((v) => v.id === "quick-notes")).toHaveLength(1);
    const localItem = await get("quick-notes");
    expect(localItem.sourceId).toBeUndefined();
    expect(localItem.screenshots?.[0]).toBe(new URL("example.png", official).href);
    await expect(confirm(await get("future"))).rejects.toThrow(/兼容/);
    await local("quick-notes");
    await manager.setEnabled("quick-notes", false);
    await manager.configure("quick-notes", { keep: true });
    publish(official, make("quick-notes", "1.0.10"));
    const updated = await get("quick-notes");
    expect(updated).toMatchObject({ status: "update", sourceId: "official" });
    await expect(confirm(updated)).rejects.toThrow("先查看更新差异");
    const comparison = await preview(updated);
    expect(comparison.current.source).toBe("千机随附安装包");
    expect(comparison.next.source).toContain("示例目录");
    expect(comparison.next.client).toBe("client.ts");
    expect((await confirm(updated, comparison.key)).plugin).toMatchObject({
      version: "1.0.10", enabled: false, config: { keep: true }, origin: { spec: "quick-notes", sourceId: "official" },
    });
    await expect(local("quick-notes")).rejects.toThrow();
    await expect(manager.update("quick-notes")).rejects.toThrow(/确认/);
    publish(official, make("quick-notes", "1.0.2"));
    expect((await get("quick-notes")).version).toBe("1.0.10");
  });

  it("does not let a higher version in a custom catalog replace an official item in all sources", async () => {
    const { publish, source } = await setup();
    publish(official, make("official-tool"));
    publish(custom, make("official-tool", "9.0.0"));
    const chosen = await source("add", custom);
    expect(chosen.items[0]).toMatchObject({ version: "9.0.0", sourceId: chosen.activeSourceId });
    const merged = await source("select", "all");
    expect(merged.items.filter((v) => v.id === "official-tool")).toMatchObject([{ version: "1.0.0", sourceId: "official" }]);
  });

  it("binds source, version and digest to the exact confirmation and rejects path traversal and wrong manifests", async () => {
    const { get, confirm, publish, pages, list, dataDir } = await setup();
    const same = make("pin");
    publish(official, same);
    const before = await get("pin");
    await expect(confirm({ ...before, revision: undefined })).rejects.toThrow();
    await expect(confirm({ ...before, version: "9.9.9" })).rejects.toThrow();
    pages.set(new URL(same.item.source.url, official).href, Buffer.from("changed"));
    await expect(confirm(before)).rejects.toThrow(/SHA-256/);
    const changed = make("pin", "1.0.0", "market", "export const apply = () => {}");
    publish(official, changed);
    await list();
    await expect(confirm(before)).rejects.toThrow(/重新确认/);
    changed.bytes = Buffer.from(JSON.stringify({ files: { ...same.files, "../escape.ts": "ignored" } }));
    changed.item.source.sha256 = marketDigest(changed.bytes);
    publish(official, changed);
    await expect(confirm(await get("pin"))).rejects.toThrow(/路径/);
    changed.bytes = make("different").bytes;
    changed.item.source.sha256 = marketDigest(changed.bytes);
    publish(official, changed);
    await expect(confirm(await get("pin"))).rejects.toThrow(/不一致/);
    expect(existsSync(join(dataDir, "plugins", "pin"))).toBe(false);
  });

  it("keeps an installed community plugin when its source disappears and rejects another source impersonating it", async () => {
    const { publish, source, confirm, get, manager } = await setup();
    publish(custom, make("from-custom"));
    const saved = await source("add", custom);
    const selected = await get("from-custom");
    await source("select", "local");
    await expect(confirm(selected)).rejects.toThrow(/已切换/);
    await source("select", saved.activeSourceId);
    await confirm(selected);
    publish(official, make("from-custom", "1.1.0"));
    const after = await source("remove", saved.activeSourceId);
    expect(after.items.find((e) => e.id === selected.id)).toMatchObject({ status: "installed", sourceId: saved.activeSourceId });
    await expect(confirm(selected)).rejects.toThrow();
    await source("select", "official");
    await expect(confirm(await get(selected.id))).rejects.toThrow(/来源/);
    await manager.remove(selected.id);
    expect((await get(selected.id)).status).toBe("available");
  });

  it("preserves the previous theme if compilation fails, restores it after a client fault, and supports default", async () => {
    const { publish, manager, dataDir, get, confirm } = await setup();
    publish(official, make("day", "1.0.0", "theme"), make("night", "1.0.0", "theme"));
    const active = () => Object.entries(readPluginsStore(dataDir).plugins).filter(([, v]) => v.enabled).map(([id]) => id);
    await confirm(await get("day"));
    await confirm(await get("night"));
    expect(active()).toEqual(["night"]);
    await manager.reportClientError("night", { phase: "render", message: "out of date", etag: "old" });
    expect(active()).toEqual(["night"]);
    await manager.reportClientError("night", { phase: "render", message: "simulated client error" });
    expect(active()).toEqual(["day"]);
    const path = join(dataDir, "plugins/night/client.ts");
    const original = readFileSync(path);
    writeFileSync(path, "export const = ;");
    await expect(manager.setEnabled("night", true)).rejects.toThrow();
    expect(active()).toEqual(["day"]);
    writeFileSync(path, original);
    await manager.setEnabled("night", true);
    expect(active()).toEqual(["night"]);
    await manager.setScope("day", "agent", true);
    expect(active()).toEqual(["day"]);
    await manager.setEnabled("day", false);
    expect(active()).toEqual([]);
  });

  it("uses an exact npm pin and a detached GitHub commit, ignores catalog commands and restores a failed activation", async () => {
    const { publish, pages, get, preview, confirm, dataDir } = await setup();
    const makePage = (version: string, source: unknown) => {
      publish(official);
      pages.set(official, Buffer.from(JSON.stringify({
        schemaVersion: 1, items: [{ ...make("pin", version).item, source, command: "untrusted" }],
      })));
    };
    const fixture = (dir: string, version: string, fail = false) => {
      mkdirSync(dir, { recursive: true });
      const pkg = { name: "pin", version, qianji: { id: "pin", host: "./host.js", targets: ["agent"] } };
      writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
      writeFileSync(join(dir, "host.js"), fail ? 'export function apply(){throw new Error("simulated")}' : "export function apply() {}");
      return dir;
    };
    const npm = vi.spyOn(installer, "stageNpmPlugin").mockImplementation(async (dir, spec) =>
      fixture(join(dir, "npm"), spec.split("@")[1], spec === "pin@1.1.0"));
    makePage("1.0.0", { type: "npm", package: "pin" });
    await confirm(await get("pin"));
    expect(npm).toHaveBeenCalledWith(expect.any(String), "pin@1.0.0", "pin");
    makePage("1.1.0", { type: "npm", package: "pin" });
    const candidate = await get("pin");
    const registry = "https://registry.npmjs.org/pin/1.1.0";
    const manifest = { name: "pin", version: "1.1.0", qianji: { id: "pin", host: "./host.js", targets: ["agent"] } };
    pages.set(registry, Buffer.from(JSON.stringify({ ...manifest, dependencies: { different: "^3" } })));
    const drifted = await preview(candidate);
    expect(npm).toHaveBeenCalledTimes(1);
    expect(drifted.next.dependencies).toHaveLength(1);
    await expect(confirm(candidate, drifted.key)).rejects.toThrow("重新确认");
    pages.set(registry, Buffer.from(JSON.stringify(manifest)));
    const checked = await preview(candidate);
    await expect(confirm(candidate, checked.key)).rejects.toThrow(/simulated|正常加载/);
    const path = join(dataDir, "plugins/pin/package.json");
    expect(JSON.parse(readFileSync(path, "utf8")).version).toBe("1.0.0");
    expect(readPluginsStore(dataDir).plugins.pin.origin?.sourceSpec).toBe("npm:pin");
    await setupGit();
    async function setupGit() {
      const git = await setup();
      const commit = "f".repeat(40);
      git.pages.set(official, Buffer.from(JSON.stringify({
        schemaVersion: 1, items: [{ ...make("pin").item, source: { type: "github", repository: "org/repo", commit, path: "a/pin" } }],
      })));
      const run = vi.spyOn(installer, "runChecked").mockImplementation(async (_cmd, args, opts) => {
        if (args.includes("checkout")) fixture(join(opts.cwd ?? "", "a/pin"), "1.0.0");
        return commit;
      });
      await git.confirm(await git.get("pin"));
      expect(run.mock.calls.find(([, args]) => args.includes("fetch"))?.[1]).toContain("https://github.com/org/repo.git");
      expect(run.mock.calls.find(([, args]) => args.includes("checkout"))?.[1]).toContain(commit);
      const nextCommit = "b".repeat(40);
      const source = { type: "github", repository: "org/repo", commit: nextCommit, path: "a/pin" };
      git.pages.set(official, Buffer.from(JSON.stringify({
        schemaVersion: 1, items: [{ ...make("pin", "1.2.0").item, source, targets: ["agent", "bot"] }],
      })));
      const raw = "https://raw.githubusercontent.com/org/repo/" + nextCommit + "/a/pin/package.json";
      git.pages.set(raw, Buffer.from(JSON.stringify({
        name: "pin", version: "1.2.0", qianji: { id: "pin", client: "./ui.js", targets: ["agent", "bot"], inject: ["rpc"] },
        dependencies: { demo: "~1.2.3" }, optionalDependencies: { optional: "file:local-secret" }, peerDependencies: { peer: "*" },
      })));
      const commandCount = run.mock.calls.length;
      const update = await git.get("pin");
      expect(git.request.mock.calls.map(args => args[0])).not.toContain(raw);
      const preview = await git.preview(update);
      expect(git.request.mock.calls.at(-1)?.[0]).toBe(raw);
      expect(run).toHaveBeenCalledTimes(commandCount);
      expect(preview.current.host).toBe("host.js");
      expect(preview.next).toMatchObject({ client: "ui.js", targets: ["agent", "bot"], inject: ["rpc"] });
      expect(preview.next.host).toBeUndefined();
      expect(preview.notes.join(" ")).toContain("未显式指定");
      expect(preview.next.dependencies).toHaveLength(3);
      expect(JSON.stringify(preview)).not.toContain("local-secret");
      git.pages.delete(raw);
      await expect(git.preview(update)).rejects.toThrow("offline");
      expect(run).toHaveBeenCalledTimes(commandCount);
    }
  });
});

const isolatedIndex = process.env.QIANJI_E2E_MARKET_INDEX;
if (isolatedIndex) {
  it("validates the selected release artifacts, theme switches and reset via an isolated E2E host", async () => {
    const { manager, rpc } = await harness("0.0.0-e2e");
    if (isolatedIndex !== "online") expect(existsSync(resolve(isolatedIndex))).toBe(true);
    const list = await manager.marketCatalog({ refresh: true });
    expect(list.sources[0]).toMatchObject({ status: "ready" });
    const remote = list.items.filter((item) => item.sourceId === "official" && item.source?.type === "bundle");
    expect(remote.length).toBeGreaterThanOrEqual(3);
    for (const item of remote) {
      const { id, version, sourceId, revision } = item;
      const result = await manager.install({ id, version, sourceId, revision });
      expect(result.plugin?.status).toBe("active");
    }
    const themes = remote.filter((e) => e.kind === "theme").map((e) => e.id);
    expect(themes).toHaveLength(2);
    const active = async () => (await manager.list()).filter((e) => e.origin?.kind === "theme" && e.enabled).map((e) => e.id);
    expect(await active()).toEqual([themes[1]]);
    await rpc("plugin.enable", { id: themes[0] });
    expect(await active()).toEqual([themes[0]]);
    await rpc("plugin.disable", { id: themes[0] });
    expect(await active()).toEqual([]);
    await rpc("plugin.enable", { id: themes[1] });
    expect(await active()).toEqual([themes[1]]);
    expect((await manager.marketCatalog({ cacheOnly: true })).items.filter((item) => item.kind === "theme")
      .map((item) => item.status)).toEqual(["installed", "installed"]);
  }, 90_000);
}
