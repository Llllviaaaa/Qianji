/** Read each source once. Discovery does not import or execute plugin code. */
import { errorMessage, type PluginTargetMode, type PluginTier } from "@qianji/protocol";
import type { BuiltinPluginDefinition } from "./agent-plugins.ts";
import { managedPluginsRoot } from "./plugin-files.ts";
import { scanInstalledPlugins } from "./plugin-installed.ts";
import { readPluginManifest, scanPluginsDirectory, type DiscoveredPluginManifest } from "./plugin-manifest.ts";
import { resolveTargetsAndScopes } from "./plugin-scopes.ts";
import { readPluginsStore, resolveWorkspacePluginsDir } from "./plugin-store.ts";
import { discoverSharedPlugins } from "./shared-bot-plugins.ts";

export interface CandidateInputs {
  dataDir: string;
  /** The Host version, reported for built-in plugins. */
  version: string;
  builtins: readonly BuiltinPluginDefinition[];
  bundledPluginsDirs: readonly string[];
  /** Optional read-only user plugin dirs shared for discovery (e.g. root `<dataDir>/plugins` for Bot host). */
  extraUserPluginsDirs?: readonly string[];
  /** Optional runtime mode for dual-host isolation (`agent` vs `bot`). */
  hostMode?: PluginTargetMode;
  /** The active workspace when it is trusted; its plugins are discovered only then. */
  trustedWorkspace?: string;
  warn(format: string, ...args: unknown[]): void;
}

export function discoverPluginSources(inputs: CandidateInputs) {
  const builtins = inputs.builtins;
  const builtinsById = new Map(builtins.map((entry) => [entry.id, entry]));
  const bundledById = new Map<string, DiscoveredPluginManifest>();
  for (const bundledRoot of inputs.bundledPluginsDirs) {
    const scanned = scanPluginsDirectory(bundledRoot, "builtin");
    for (const manifest of scanned.manifests) {
      const { targets } = resolveTargetsAndScopes({
        id: manifest.id, tier: "builtin", canDisable: true, enabled: true, manifestTargets: manifest.targets,
      });
      if (inputs.hostMode && !targets.includes(inputs.hostMode)) continue;
      if (!builtinsById.has(manifest.id) && !bundledById.has(manifest.id)) {
        bundledById.set(manifest.id, manifest);
      }
    }
    for (const scanErr of scanned.errors) {
      inputs.warn("skipping invalid bundled plugin %s: %s", scanErr.dir, scanErr.error);
    }
  }
  const hasBuiltinId = (id: string): boolean => builtinsById.has(id) || bundledById.has(id);
  const store = readPluginsStore(inputs.dataDir);
  if (store.readError) inputs.warn("%s", store.readError);

  // 1. Discover user plugins (`<dataDir>/plugins/*` + optional extra user dirs + linked local dirs).
  const userById = new Map<string, DiscoveredPluginManifest>();
  const manifestErrors = new Map<string, { tier: PluginTier; dir: string; message: string }>();

  const managedScan = scanInstalledPlugins(managedPluginsRoot(inputs.dataDir), store);
  for (const manifest of managedScan.manifests) {
    if (store.plugins[manifest.id]?.linkedDir) continue;
    userById.set(manifest.id, manifest);
  }
  for (const scanErr of managedScan.errors) {
    inputs.warn("skipping invalid plugin dir %s: %s", scanErr.dir, scanErr.error);
    if (scanErr.id) manifestErrors.set(scanErr.id, { tier: "user", dir: scanErr.dir, message: scanErr.error });
  }

  const shared = discoverSharedPlugins(store.readError ? { ...inputs, extraUserPluginsDirs: [] } : inputs, userById);
  for (const id of manifestErrors.keys()) userById.delete(id);

  for (const [id, patch] of Object.entries(store.plugins)) {
    if (patch.linkedDir === undefined) continue;
    userById.delete(id); // A broken link must not fall through to an older copy or shared source.
    try {
      const manifest = readPluginManifest(patch.linkedDir, "user");
      if (manifest.id !== id) throw new Error(`链接插件标识已从 ${id} 变为 ${manifest.id}，请重新确认安装来源`);
      userById.set(manifest.id, manifest);
    } catch (error) {
      manifestErrors.set(id, { tier: "user", dir: patch.linkedDir, message: errorMessage(error) });
    }
  }

  // 2. Discover workspace plugins strictly from the SINGLE active trusted workspace.
  const workspaceById = new Map<string, DiscoveredPluginManifest>();
  if (!store.readError && inputs.trustedWorkspace !== undefined) {
    const scanned = scanPluginsDirectory(resolveWorkspacePluginsDir(inputs.trustedWorkspace), "workspace", inputs.trustedWorkspace);
    for (const manifest of scanned.manifests) {
      workspaceById.set(manifest.id, manifest);
    }
    for (const scanErr of scanned.errors) {
      inputs.warn("skipping invalid workspace plugin %s: %s", scanErr.dir, scanErr.error);
    }
  }

  // 3. Merge tiers (`workspace` > `user` > `builtin`).
  const allIds = new Set([
    ...[...workspaceById.keys()].sort(), ...[...userById.keys()].sort(), ...[...manifestErrors.keys()].sort(),
    ...builtinsById.keys(), ...[...bundledById.keys()].sort(),
  ]);
  return { builtinsById, bundledById, workspaceById, userById, manifestErrors, shared, store, allIds, hasBuiltinId };
}
