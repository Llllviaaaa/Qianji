import { existsSync, lstatSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { errorMessage, type PluginInfo, type PluginInstallOrigin } from "@qianji/protocol";
import { beginDirectorySwap, managedPluginDirName, managedPluginsRoot } from "./plugin-files.ts";
import { readPluginManifest, type DiscoveredPluginManifest } from "./plugin-manifest.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";
import { readPluginsStore, updatePluginsStore, writePluginsStore, type PluginsStoreData } from "./plugin-store.ts";

export type PluginActivation = (id: string, dir: string, reason?: "installed" | "updated" | "removed") => Promise<PluginInfo | undefined>;

/** Check before notifying a second Host or the UI, including HMR errors on a still-active old fiber. */
export function assertCatalogActivation(plugins: readonly PluginInfo[], ids?: ReadonlySet<string>): void {
  for (const plugin of plugins) {
    if (plugin.tier !== "user" || !ids?.has(plugin.id) || !plugin.enabled) continue;
    if (plugin.status === "errored" || plugin.error || plugin.clientError) {
      throw new Error(plugin.error ?? plugin.clientError?.message ?? `插件 ${plugin.id} 启动失败`);
    }
  }
}

interface Install {
  source: string;
  link?: boolean;
  origin: PluginInstallOrigin;
  watch: boolean;
  hostVersion?: string;
  expectedVersion: string;
  expectedOrigin?: PluginInstallOrigin;
  selectTheme?: (store: PluginsStoreData, id: string) => void;
}

interface Change {
  dataDir: string;
  id: string;
  activate?: PluginActivation;
  install?: Install;
  discoveredDir?: string;
}

export function checkPluginIdentity(actual: string, expected?: string): void {
  if (expected !== undefined && actual !== expected) {
    throw new Error(`插件标识不一致，预期 ${expected}，实际为 ${actual}。请重新确认安装来源。`);
  }
}

function ownedDirectory({ id, dataDir, install, discoveredDir }: Change, before: PluginsStoreData) {
  const previous = before.plugins[id];
  const previousLink = previous?.linkedDir;
  const root = canonicalPath(managedPluginsRoot(dataDir));
  const name = managedPluginDirName(id);
  if (!name || name.startsWith(".") || name.endsWith(".") || Object.hasOwn(Object.prototype, id)) {
    throw new Error("无效的插件目录标识");
  }
  let target = join(root, name);
  if (!install && !previousLink && !existsSync(target) && discoveredDir) {
    // Manually placed plugins may use a different folder name or a scoped layout.
    // The canonical path must still be a direct managed child, never an extra/shared directory.
    const discovered = canonicalPath(discoveredDir);
    const segments = relative(root, discovered).split(sep);
    if (segments.every(s => s && !s.startsWith(".") && !s.includes(":")) &&
        (segments.length === 1 || (segments.length === 2 && segments[0].startsWith("@")))) target = discovered;
  }
  if (existsSync(target)) {
    if (!lstatSync(target).isDirectory()) throw new Error("托管路径不是独立目录，请先检查文件或符号链接");
    if (previousLink || (install?.link && !previous?.origin)) throw new Error("已有手动放置的同名插件，请先处理该目录");
    // @a/b and at-a__b have the same directory name. A path alone is never proof of ownership.
    let manifest: DiscoveredPluginManifest | undefined;
    try {
      manifest = readPluginManifest(target, "user");
    } catch (error) {
      // Broken managed installs must remain repairable, but never infer ownership of a manual folder.
      const collision = Object.keys(before.plugins).some(key =>
        key !== id && managedPluginDirName(key).toLowerCase() === name.toLowerCase());
      if (!previous?.origin || previousLink || target !== join(root, name) || collision) throw error;
    }
    if (manifest) checkPluginIdentity(manifest.id, id);
    const key = pathComparisonKey(target);
    for (const source of [previousLink, install?.source]) {
      if (!source) continue;
      const sourceKey = pathComparisonKey(source);
      if (sourceKey === key || sourceKey.startsWith(key + "/")) throw new Error("不能替换或删除本地链接的源目录");
    }
  }
  return target;
}

function restorePatches(dataDir: string, before: PluginsStoreData, after: PluginsStoreData, keys: string[], restore: () => void) {
  updatePluginsStore(dataDir, current => {
    for (const key of keys) {
      // Preserve unrelated writes made by e.g. a concurrent desktop settings update.
      if (!isDeepStrictEqual(current.plugins[key], after.plugins[key])) {
        throw new Error(`插件 ${key} 的配置在恢复期间已变化，请检查 plugins.json`);
      }
      if (before.plugins[key]) current.plugins[key] = before.plugins[key];
      else delete current.plugins[key];
    }
    // Only move files after checking every touched setting, while the new store is still in memory.
    restore();
  });
}

/** A single plugin, its theme choice and runtime activation are one rollback unit.
 * All directory moves and the metadata write are synchronous before the first await. */
async function commitChange(change: Change): Promise<DiscoveredPluginManifest | undefined> {
  const { dataDir, id, install, activate } = change;
  const before = readPluginsStore(dataDir);
  if (before.readError) throw new Error(before.readError);
  const old = before.plugins[id];
  if (install?.expectedOrigin && !isDeepStrictEqual(install.expectedOrigin, old?.origin)) {
    throw new Error("插件来源已变化，请重新确认更新");
  }
  const target = ownedDirectory(change, before);
  const dir = install?.link ? install.source : target;
  const after = structuredClone(before);
  const keys = [id];
  if (install) {
    const { origin, watch } = install;
    const patch = { ...old, enabled: old?.enabled ?? true, watch, origin };
    if (install.link) patch.linkedDir = dir;
    else delete patch.linkedDir;
    after.plugins[id] = patch;
    install.selectTheme?.(after, id);
    if (origin.kind === "theme") {
      for (const [key, value] of Object.entries(before.plugins)) {
        if (key !== id && !isDeepStrictEqual(value, after.plugins[key])) keys.push(key);
      }
    }
  } else delete after.plugins[id];

  const swap = beginDirectorySwap(target, install?.link ? undefined : install?.source);
  let persisted = false;
  let manifest: DiscoveredPluginManifest | undefined;
  try {
    if (install) {
      manifest = readPluginManifest(dir, "user", undefined, install.hostVersion);
      checkPluginIdentity(manifest.id, id);
      if (manifest.version !== install.expectedVersion) throw new Error("安装期间插件版本已变化");
    }
    writePluginsStore(dataDir, after);
    persisted = true;
    if (activate) {
      const reason = !install ? "removed" : install.origin.updatedAt ? "updated" : "installed";
      const actual = await activate(id, install ? dir : change.discoveredDir ?? old?.linkedDir ?? dir, reason);
      if (install && (!actual || actual.tier !== "user" || actual.status === "errored" || actual.error || actual.clientError ||
        actual.version !== install.expectedVersion || actual.origin?.revision !== install.origin.revision ||
        !actual.dir || pathComparisonKey(actual.dir) !== pathComparisonKey(dir))) {
        throw new Error(actual?.error ?? actual?.clientError?.message ?? "插件未能从所选目录正常加载");
      }
      swap.assertOwnership();
    }
  } catch (error) {
    const failures: unknown[] = [];
    try {
      if (persisted) restorePatches(dataDir, before, after, keys, swap.restore);
      else swap.restore();
    } catch (recovery) {
      failures.push(recovery);
    }
    // Even if another writer now owns this path, both Hosts must re-read what is actually on disk.
    if (persisted) {
      try { await activate?.(id, dir); } catch (resync) { failures.push(resync); }
    }
    if (failures.length) {
      const details = failures.map(e => errorMessage(e)).join("，");
      throw new Error(`${errorMessage(error)}。恢复插件 ${id} 时发生错误，${details}`, { cause: error });
    }
    throw error;
  }
  swap.finish();
  return manifest;
}

export async function commitPluginInstall(dataDir: string, id: string, install: Install, activate?: PluginActivation) {
  const manifest = await commitChange({ dataDir, id, install, activate });
  if (!manifest) throw new Error("未找到插件安装清单");
  return { manifest, origin: install.origin, watch: install.watch };
}

export async function removeUserPluginFiles(dataDir: string, id: string, discoveredDir?: string, activate?: PluginActivation) {
  await commitChange({ dataDir, id, discoveredDir, activate });
}
