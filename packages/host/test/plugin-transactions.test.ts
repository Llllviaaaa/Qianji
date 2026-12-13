import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { corePlugins } from "../src/agent-plugins.ts";
import { createHost } from "../src/host.ts";
import { PluginManager, type PluginManagerOptions } from "../src/plugin-manager.ts";
import { pluginsStorePath, readPluginsStore } from "../src/plugin-store.ts";
import * as pluginStore from "../src/plugin-store.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setup(onCatalogMutation?: PluginManagerOptions["onCatalogMutation"]) {
  // The Host stores canonical paths; a runner's temp directory may be an 8.3 name.
  const dataDir = realpathSync.native(mkdtempSync(join(tmpdir(), "qj-install-")));
  const version = "0.4.2";
  const host = createHost({ version, dataDir, plugins: corePlugins() });
  const options: PluginManagerOptions = {
    dataDir, version, onCatalogMutation,
    extraUserPluginsDirs: [join(dataDir, "shared", "plugins")],
    builtins: () => [{ id: "builtin", name: "builtin", description: "fixture", enabled: true,
      hasHost: true, hasClient: false, plugin: { apply() {} } }],
  };
  const manager = new PluginManager(host.ctx, options);
  cleanup.push(async () => {
    await manager.dispose();
    await host.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  await host.start();
  await manager.sync();
  const source = (id: string, version = "1.0.0", body = "", folder = id) => {
    const dir = join(dataDir, "sources", folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: id, version, qianji: { id, host: "./index.ts" } }));
    writeFileSync(join(dir, "index.ts"), `export function apply() { ${body} }`);
    return dir;
  };
  const copy = (id: string) => manager.install({ channel: "local", spec: source(id), link: false });
  const disk = (name: string) => join(dataDir, "plugins", name);
  const patch = (name: string) => readPluginsStore(dataDir).plugins[name];
  const versionOnDisk = (name: string) => JSON.parse(readFileSync(join(disk(name), "package.json"), "utf8")).version;
  return { dataDir, manager, source, copy, disk, patch, versionOnDisk };
}

describe("plugin file, metadata and activation transactions", () => {
  it("never deletes a manually added copy hidden by an existing link", async () => {
    const { manager, source, disk, patch } = await setup();
    const spec = source("demo");
    await manager.install({ channel: "local", spec, link: true, watch: false });
    renameSync(source("demo", "2.0.0", "", "manual"), disk("demo"));
    await expect(manager.remove("demo")).rejects.toThrow("同名");
    expect(patch("demo")?.linkedDir).toBe(spec);
    expect(existsSync(join(disk("demo"), "index.ts"))).toBe(true);
  });

  it("preserves both copies if another writer replaces the directory during activation", async () => {
    let replace: (() => void) | undefined;
    const { manager, copy, source, disk, versionOnDisk } = await setup(async () => {
      if (replace) {
        const other = replace;
        replace = undefined;
        other();
        throw new Error("catalog failed");
      }
    });
    await copy("demo");
    const other = source("demo", "3.0.0", "", "other");
    replace = () => {
      renameSync(disk("demo"), disk(".elsewhere"));
      renameSync(other, disk("demo"));
    };
    source("demo", "2.0.0");
    await expect(manager.update("demo")).rejects.toThrow("目录");
    expect(versionOnDisk("demo")).toBe("3.0.0");
    const backup = readdirSync(disk("")).find(d => d.startsWith(".backup-"));
    expect(backup && versionOnDisk(backup)).toBe("1.0.0");
    expect((await manager.list()).find(p => p.id === "demo")?.version).toBe("3.0.0");
  });

  it("never activates a disabled scoped install under an inferred or changed id", async () => {
    const { manager, copy, disk } = await setup();
    const id = "@demo/one";
    await copy(id);
    await manager.setEnabled(id, false);
    const dir = disk("at-demo__one");
    const manifest = join(dir, "package.json");
    rmSync(manifest);
    await manager.sync();
    expect(manager.getCandidate("at-demo__one")).toBeUndefined();
    expect(manager.getCandidate(id)?.manifestError).toContain("标识");
    writeFileSync(manifest, JSON.stringify({ name: "different", version: "1.0.0" }));
    await manager.sync();
    expect(manager.getCandidate("different")).toBeUndefined();
    expect(manager.getCandidate(id)?.manifestError).toContain("标识");
  });

  it("does not enable a disabled plugin or lose its settings on update", async () => {
    const { manager, copy, source, patch } = await setup();
    await copy("asleep");
    await manager.configure("asleep", { note: "kept" });
    await manager.setEnabled("asleep", false);
    const old = patch("asleep");
    source("asleep", "1.1.0", "throw new Error('must stay asleep');");
    expect((await manager.update("asleep")).plugin).toMatchObject({ status: "disabled", version: "1.1.0" });
    expect(patch("asleep")).toMatchObject({ ...old, origin: { ...old.origin, updatedAt: expect.any(String) } });
  });

  it("does not resurrect a previous managed copy when a development link is removed", async () => {
    const { manager, source, copy, disk, patch } = await setup();
    await copy("demo");
    const spec = source("demo", "2.0.0", "", "different");
    await manager.install({ channel: "local", spec, link: true, watch: false });
    expect((await manager.remove("demo")).plugin).toBeUndefined();
    await manager.sync();
    expect(manager.getCandidate("demo")).toBeUndefined();
    expect(existsSync(disk("demo"))).toBe(false);
    expect(existsSync(join(spec, "index.ts"))).toBe(true);
    expect(patch("demo")).toBeUndefined();
  });

  it("refuses a renamed update before replacing any other installed plugin", async () => {
    const { manager, source, copy, versionOnDisk, patch } = await setup();
    await copy("one");
    await copy("two");
    const original = patch("two");
    source("two", "2.0.0", "", "one");
    await expect(manager.update("one")).rejects.toThrow(/标识/);
    expect(versionOnDisk("two")).toBe("1.0.0");
    expect(patch("two")).toEqual(original);
  });

  it("restores files, metadata and runtime after a failed upgrade or source change", async () => {
    const { dataDir, manager, copy, source, patch, disk, versionOnDisk } = await setup();
    await copy("demo");
    const old = patch("demo");
    const spec = source("demo", "2.0.0", "throw new Error('broken upgrade');");
    await expect(manager.update("demo")).rejects.toThrow("broken upgrade");
    await expect(manager.install({ channel: "local", spec, link: true, watch: false })).rejects.toThrow("broken upgrade");
    expect(patch("demo")).toEqual(old);
    expect(versionOnDisk("demo")).toBe("1.0.0");
    expect((await manager.list()).find(item => item.id === "demo")).toMatchObject({ status: "active", version: "1.0.0" });
    expect((await manager.reload("demo")).plugin?.dir).toBe(disk("demo"));
    expect(readdirSync(join(dataDir, "plugins"))).toEqual(["demo"]);
  });

  it("recovers an uninstall when propagation to another catalog fails", async () => {
    let fail = false;
    const { manager, copy, patch, versionOnDisk } = await setup(async () => {
      if (fail) { fail = false; throw new Error("catalog failed"); }
    });
    await copy("demo");
    const old = patch("demo");
    fail = true;
    await expect(manager.remove("demo")).rejects.toThrow("catalog failed");
    expect(patch("demo")).toEqual(old);
    expect(versionOnDisk("demo")).toBe("1.0.0");
    expect((await manager.list()).find(item => item.id === "demo")?.status).toBe("active");
  });

  it("does not discard corrupt settings or install anything when metadata cannot be read", async () => {
    const { copy, dataDir, disk } = await setup();
    const file = pluginsStorePath(dataDir);
    writeFileSync(file, '{"plugins":');
    await expect(copy("demo")).rejects.toThrow("plugins.json");
    expect(readFileSync(file, "utf8")).toBe('{"plugins":');
    expect(existsSync(disk("demo"))).toBe(false);
  });

  it("keeps builtins but never executes external overrides, shared or trusted workspace code with unreadable settings", async () => {
    const { manager, dataDir, disk } = await setup();
    const file = pluginsStorePath(dataDir);
    const marker = join(dataDir, "ran");
    const workspace = join(dataDir, "trusted");
    mkdirSync(workspace);
    await manager.workspaceTrustSet(workspace, true);
    for (const dir of [disk("builtin"), disk("demo"), join(dataDir, "shared", "plugins", "shared"),
      join(workspace, ".qianji", "plugins", "workspace")]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.ts"), `import { writeFileSync } from "node:fs";
        writeFileSync(${JSON.stringify(marker)}, "ran"); export function apply() {}`);
    }
    for (const bad of ["{", '{"plugins":[]}', '{"version":2,"plugins":{}}', '{"plugins":{"demo":{"scopes":{"bot":"off"}}}}']) {
      writeFileSync(file, bad);
      await manager.sync();
      expect(await manager.list()).toMatchObject([{ id: "builtin", tier: "builtin", status: "active" }]);
      await expect(manager.setEnabled("demo", true)).rejects.toThrow("plugins.json");
      expect(readFileSync(file, "utf8")).toBe(bad);
      expect(existsSync(marker)).toBe(false);
    }
    writeFileSync(file, '{"plugins":{"demo":{"enabled":false}}}');
    await manager.sync();
    expect(manager.getCandidate("demo")?.enabled).toBe(false);
    expect(manager.getCandidate("builtin")?.tier).toBe("user");
    expect(manager.getCandidate("workspace")?.tier).toBe("workspace");
    expect(existsSync(marker)).toBe(true);
  });

  it("refuses to discover a link under a different id or override its new namesake", async () => {
    const { manager, source } = await setup();
    const spec = source("link");
    await manager.install({ channel: "local", spec, link: true, watch: false });
    source("builtin", "1.1.0", "throw new Error('must not execute');", "link");
    await expect(manager.update("link")).rejects.toThrow("标识");
    await manager.sync();
    expect(manager.getCandidate("builtin")?.tier).toBe("builtin");
    expect(manager.getCandidate("link")?.manifestError).toContain("标识");
    await manager.remove("link");
    expect(existsSync(join(spec, "package.json"))).toBe(true);
  });

  it("prevents colliding directory names from overwriting or deleting another plugin", async () => {
    const { manager, copy, source, versionOnDisk } = await setup();
    await copy("at-scope__one");
    await expect(manager.install({ channel: "local", spec: source("@scope/one", "2.0.0"), link: false })).rejects.toThrow("标识");
    await expect(manager.remove("@scope/one")).rejects.toThrow("标识");
    expect(versionOnDisk("at-scope__one")).toBe("1.0.0");
  });

  it("rolls back a swap and an uninstall when writing the new metadata fails", async () => {
    const { manager, copy, patch, source, versionOnDisk } = await setup();
    await copy("demo");
    const old = patch("demo");
    source("demo", "2.0.0");
    const write = vi.spyOn(pluginStore, "writePluginsStore");
    for (const operation of [() => manager.update("demo"), () => manager.remove("demo")]) {
      write.mockImplementationOnce(() => { throw new Error("disk full"); });
      await expect(operation()).rejects.toThrow("disk full");
      expect(patch("demo")).toEqual(old);
      expect(versionOnDisk("demo")).toBe("1.0.0");
      expect(manager.getCandidate("demo")?.version).toBe("1.0.0");
    }
  });

  it("still repairs and removes an owned folder with a damaged manifest", async () => {
    const { manager, copy, source, disk } = await setup();
    await copy("broken");
    const manifest = join(disk("broken"), "package.json");
    writeFileSync(manifest, "{");
    source("broken", "1.2.0");
    expect((await manager.update("broken")).plugin).toMatchObject({ status: "active", version: "1.2.0" });
    writeFileSync(manifest, "{");
    await manager.remove("broken");
    expect(existsSync(disk("broken"))).toBe(false);
  });

  it("finishes each update before moving to a broken entry in a batch", async () => {
    const { manager, copy, source, versionOnDisk } = await setup();
    await copy("a");
    await copy("b");
    source("a", "2.0.0");
    source("b", "2.0.0", "throw new Error('second failed');");
    await expect(manager.update()).rejects.toThrow("second failed");
    expect(versionOnDisk("a")).toBe("2.0.0");
    expect(versionOnDisk("b")).toBe("1.0.0");
    expect(manager.getCandidate("a")?.version).toBe("2.0.0");
    expect(manager.getCandidate("b")?.version).toBe("1.0.0");
  });

  it("preserves a Git checkout, its HEAD and untracked files across failed and successful updates", async () => {
    const { manager, source, disk } = await setup();
    const spec = source("git-demo");
    const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args],
      { encoding: "utf8", windowsHide: true, stdio: "pipe" }).trim();
    const commit = () => {
      git(spec, "add", "index.ts", "package.json");
      git(spec, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-m", "change");
    };
    git(spec, "init");
    commit();
    await manager.install({ channel: "git", spec });
    const dir = disk("git-demo");
    const head = () => git(dir, "rev-parse", "HEAD");
    const original = head();
    writeFileSync(join(dir, "local.txt"), "kept");
    source("git-demo", "2.0.0", "throw new Error('git failed');");
    commit();
    await expect(manager.update("git-demo")).rejects.toThrow("git failed");
    expect(head()).toBe(original);
    source("git-demo", "2.0.1");
    commit();
    expect((await manager.update("git-demo")).plugin?.version).toBe("2.0.1");
    expect(head()).toBe(git(spec, "rev-parse", "HEAD"));
    expect(readFileSync(join(dir, "local.txt"), "utf8")).toBe("kept");
  }, 30_000);

  it("undoes a packaged market install after activation fails", async () => {
    const { manager, disk, patch } = await setup(async change => {
      if (change.reason === "installed") throw new Error("publish failed");
    });
    await expect(manager.install({ id: "quick-notes", version: "1.0.0" })).rejects.toThrow("publish failed");
    expect(manager.getCandidate("quick-notes")).toBeUndefined();
    expect(patch("quick-notes")).toBeUndefined();
    expect(existsSync(disk("quick-notes"))).toBe(false);
  });
});
