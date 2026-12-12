import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CORE_SLOT_CATALOG } from "@qianji/protocol";
import { FEATURE_FACTORY_CATALOG, FEATURE_SLOT_CATALOG } from "../src/plugin-dev-catalog.ts";
import { readPluginManifest } from "../src/plugin-manifest.ts";
import { resolveTargetsAndScopes } from "../src/plugin-scopes.ts";
import { harness } from "./plugin-market-fixture.ts";

const root = resolve("plugins");
const bundleIds = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

describe("bundled plugin manifests are the source of truth", () => {
  it("keeps slot, factory and menu declarations distinct and aligned with public inspection", () => {
    const slots = new Set<string>([...CORE_SLOT_CATALOG, ...FEATURE_SLOT_CATALOG].map(s => s.id));
    const factories = new Set<string>(FEATURE_FACTORY_CATALOG.map(f => f.id));
    for (const id of bundleIds) {
      const dir = join(root, id);
      const { qianji } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      const contributes = qianji.contributes ?? {};
      const declared = new Set<string>(contributes.slots ?? []);
      for (const slot of declared) expect(slots.has(slot), id + " unknown slot " + slot).toBe(true);
      for (const name of contributes.factories ?? []) expect(factories.has(name), id + " unknown factory " + name).toBe(true);
      if (!qianji.client) continue;
      const client = readFileSync(join(dir, qianji.client), "utf8");
      for (const match of client.matchAll(/\.slots\.register(?:<[^>]*>)?\(\s*["']([^"']+)["']/g)) {
        expect(declared.has(match[1]), id + " missing slot " + match[1]).toBe(true);
      }
      for (const match of client.matchAll(/\.menuService\.register\(\{[^}]*?location:\s*["']([^"']+)["']/g)) {
        expect(contributes.menus, id).toContain(match[1]);
      }
    }
  });

  it("exposes each shipped package exactly once and honors explicit mode limits over stale switches", async () => {
    const { list, manager } = await harness();
    manager.addBundledPluginsDir(root);
    await manager.sync();
    const official = (await list()).filter((item) => item.kind === "builtin");
    expect(official.map((item) => item.id).sort()).toEqual([...bundleIds].sort());
    for (const id of bundleIds) {
      const dir = join(root, id);
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      const manifest = readPluginManifest(dir, "builtin");
      const shared = ["diagram-viewer", "web-preview"].includes(id);
      expect(manifest.id).toBe(id);
      expect(manifest.targets, id).toEqual(shared ? ["agent", "bot"] : ["agent"]);
      expect(resolveTargetsAndScopes({
        id, tier: "builtin", enabled: true, canDisable: true, manifestTargets: manifest.targets,
        storedScopes: { bot: true, agent: true },
      }).scopes, id).toEqual({ agent: true, bot: shared });
      expect(pkg.market?.category, id).toBeTruthy();
      expect(pkg.market?.capabilities.length, id).toBeGreaterThanOrEqual(2);
      expect(official.find((item) => item.id === id)).toMatchObject({
        author: pkg.author, keywords: pkg.keywords, category: pkg.market.category,
        capabilities: pkg.market.capabilities, compatibility: pkg.market.compatibility,
        targets: pkg.qianji.targets, installedVersion: pkg.version,
      });
    }
  });

  it("discovers a new package without Host edits and keeps disabled plugins discoverable", async () => {
    const { dataDir, list, manager } = await harness();
    const dir = join(dataDir, "bundle", "example");
    const pkg = {
      version: "1.1.0", author: "Example", keywords: ["notes"],
      market: { category: "Writing", compatibility: "Bundled", capabilities: ["Copy"], status: "blocked" },
      qianji: {
        id: "example", name: "Notes", client: "./client.tsx", targets: ["agent"],
        builtinDependencies: [{ id: "storage", required: true, reason: "Save notes" }],
      },
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "client.tsx"), "export function apply() {}");
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
    manager.addBundledPluginsDir(join(dataDir, "bundle"));
    await manager.sync();
    await manager.setEnabled("example", false);
    expect((await list()).find((item) => item.id === "example")).toMatchObject({
      id: "example", author: "Example", status: "builtin", kind: "builtin", category: "Writing", keywords: ["notes"],
    });
    const plan = await manager.planSwitch({ mode: "agent", changes: [{ id: "example", enabled: true }] });
    expect(plan.blockers.join()).toContain("storage");
    for (const tier of ["user", "workspace"] as const) {
      expect(readPluginManifest(dir, tier)).not.toHaveProperty("bundledListing");
      expect(readPluginManifest(dir, tier)).not.toHaveProperty("builtinDependencies");
    }
    writeFileSync(join(dir, "package.json"), JSON.stringify({ ...pkg, keywords: [{ invalid: true }] }));
    expect(readPluginManifest(dir, "builtin")).not.toHaveProperty("bundledListing");
    await manager.sync();
    expect((await list()).some((item) => item.id === "example")).toBe(false);
    expect((await manager.list()).find((item) => item.id === "example")).toMatchObject({ enabled: false });
  });
});
