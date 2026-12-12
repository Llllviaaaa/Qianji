import { dirname } from "node:path";
import { errorMessage, type PluginTargetMode } from "@qianji/protocol";
import { scanInstalledPlugins } from "./plugin-installed.ts";
import { readPluginManifest, type DiscoveredPluginManifest } from "./plugin-manifest.ts";
import { readPluginsStore } from "./plugin-store.ts";

/**
 * The desktop installs into the root catalog. Bot owns separate config, enablement
 * and credentials. Only explicitly Bot-capable links are shared across the two.
 * Workspace plugin links are never taken from another Host.
 */
export function discoverSharedPlugins(inputs: {
  extraUserPluginsDirs?: readonly string[];
  hostMode?: PluginTargetMode;
  warn(format: string, ...args: unknown[]): void;
}, local: Map<string, DiscoveredPluginManifest>) {
  const shared = new WeakMap<DiscoveredPluginManifest, boolean>();
  for (const dir of inputs.extraUserPluginsDirs ?? []) {
    const store = readPluginsStore(dirname(dir));
    if (store.readError) {
      inputs.warn("%s", store.readError);
      continue;
    }
    const scan = scanInstalledPlugins(dir, store);
    for (const { dir: path, error } of scan.errors) inputs.warn("skipping invalid extra user plugin dir %s: %s", path, error);
    const links = inputs.hostMode === "bot" ? store.plugins : {};
    for (const manifest of scan.manifests) {
      // A new development link supersedes a previously copied package with the same ID.
      if (local.has(manifest.id) || links[manifest.id]?.linkedDir) continue;
      local.set(manifest.id, manifest);
      shared.set(manifest, false);
    }
    for (const [id, patch] of Object.entries(links)) {
      if (!patch.linkedDir || patch.enabled === false || patch.scopes?.bot === false || local.has(id)) continue;
      try {
        const manifest = readPluginManifest(patch.linkedDir, "user");
        if (manifest.id !== id || !(manifest.targets?.includes("bot") ?? Boolean(manifest.connectors?.length))) continue;
        local.set(id, manifest);
        shared.set(manifest, patch.watch === true);
      } catch (error) {
        inputs.warn("skipping invalid shared plugin link %s: %s", id, errorMessage(error));
      }
    }
  }
  return shared;
}
