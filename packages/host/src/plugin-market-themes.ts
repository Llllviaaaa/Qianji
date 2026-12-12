import { ClientBundleRegistry } from "./client-bundles.ts";
import { readPluginManifest } from "./plugin-manifest.ts";
import { destination } from "./plugin-market.ts";
import { readPluginsStore, updatePluginsStore, type PluginsStoreData } from "./plugin-store.ts";

/** Theme choice and installation are persisted in the same atomic plugins.json replacement. */
export function selectTheme(store: PluginsStoreData, id: string): void {
  const selected = store.plugins[id];
  if (!selected?.enabled || selected.origin?.kind !== "theme") return;
  delete selected.previousThemeId;
  for (const [otherId, other] of Object.entries(store.plugins)) {
    if (otherId === id || other.origin?.kind !== "theme" || !other.enabled) continue;
    selected.previousThemeId = otherId;
    other.enabled = false;
    delete other.previousThemeId;
  }
}

/** Revalidate a disabled theme before it can displace the active one. */
export async function preflightTheme(dir: string, id: string, hostVersion: string): Promise<void> {
  if (readPluginsStore(dir).plugins[id]?.origin?.kind !== "theme") return;
  const folder = destination(dir, id);
  const manifest = readPluginManifest(folder, "user", undefined, hostVersion);
  if (manifest.id !== id || !manifest.clientEntry || manifest.hostEntry) throw new Error("主题文件无效，请重新安装");
  await new ClientBundleRegistry().compile(id, folder, manifest.clientEntry);
}

/** A client factory may fail only after its bundle has reached the renderer. */
export function recoverTheme(dir: string, id: string): boolean {
  const current = readPluginsStore(dir).plugins[id];
  if (!current?.enabled || current.origin?.kind !== "theme") return false;
  updatePluginsStore(dir, (store) => {
    const theme = store.plugins[id];
    const previous = theme.previousThemeId ? store.plugins[theme.previousThemeId] : undefined;
    theme.enabled = false;
    delete theme.previousThemeId;
    if (previous?.origin?.kind === "theme") previous.enabled = true;
  });
  return true;
}
