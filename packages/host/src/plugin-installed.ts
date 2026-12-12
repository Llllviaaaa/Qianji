import { join } from "node:path";
import { managedPluginDirName } from "./plugin-files.ts";
import { scanPluginsDirectory } from "./plugin-manifest.ts";
import { pathComparisonKey } from "./plugin-paths.ts";
import type { PluginsStoreData } from "./plugin-store.ts";

/** Managed copies retain the installed identity even when a manifest is damaged.
 * A manually populated directory with no installation record may still use its basename. */
export function scanInstalledPlugins(root: string, store: PluginsStoreData) {
  const owners = new Map<string, string>();
  const errors: Array<{ dir: string; error: string; id?: string }> = [];
  if (store.readError) return { manifests: [], errors };
  for (const [id, patch] of Object.entries(store.plugins)) {
    if (patch.origin && !patch.linkedDir) owners.set(pathComparisonKey(join(root, managedPluginDirName(id))), id);
  }
  const scan = scanPluginsDirectory(root, "user");
  for (const issue of scan.errors) errors.push({ ...issue, id: owners.get(pathComparisonKey(issue.dir)) });
  const manifests = scan.manifests.filter(manifest => {
    const id = owners.get(pathComparisonKey(manifest.dir));
    if (!id || manifest.id === id) return true;
    errors.push({ id, dir: manifest.dir, error: `托管插件标识已从 ${id} 变为 ${manifest.id}，请检查插件清单` });
    return false;
  });
  return { manifests, errors };
}
