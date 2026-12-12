/**
 * Persistent user plugin patches (`<dataDir>/plugins.json`) and workspace trust
 * records (`<dataDir>/trusted-workspaces.json`) (ADR 0016).
 *
 * Kept separate from `<dataDir>/harness.json`, which `desktop-settings.ts`
 * rewrites whenever desktop settings change.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "@qianji/kernel";
import {
  isRecord,
  type PluginInstallOrigin,
  type PluginModeScopes,
  type WorkspaceTrustEntry,
  type WorkspaceTrustListResult,
} from "@qianji/protocol";
import { scanPluginsDirectory } from "./plugin-manifest.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";
import { sanitizeStoredScopes } from "./plugin-scope-parse.ts";

export interface StoredPluginPatch {
  previousThemeId?: string;
  enabled?: boolean;
  watch?: boolean;
  scopes?: Partial<PluginModeScopes>;
  config?: Record<string, unknown>;
  /** Present when a `local` plugin is linked in place rather than copied into `<dataDir>/plugins`. */
  linkedDir?: string;
  origin?: PluginInstallOrigin;
}

export interface StoredWorkspacePluginPatch {
  enabled?: boolean;
  watch?: boolean;
  scopes?: Partial<PluginModeScopes>;
  config?: Record<string, unknown>;
}

export interface PluginsStoreData {
  version: 1;
  plugins: Record<string, StoredPluginPatch>;
  workspacePlugins: Record<string, StoredWorkspacePluginPatch>;
  /** Read-only fallback. Never persist or interpret this as a fresh installation. */
  readError?: string;
}

interface TrustedWorkspacesFile {
  version: 1;
  trusted: WorkspaceTrustEntry[];
}

export function pluginsStorePath(dataDir: string): string {
  return join(dataDir, "plugins.json");
}

export function trustedWorkspacesPath(dataDir: string): string {
  return join(dataDir, "trusted-workspaces.json");
}

export function workspacePluginKey(workspace: string, pluginId: string): string {
  return `${pathComparisonKey(workspace)}::${pluginId}`;
}

function sanitizeOrigin(raw: unknown): PluginInstallOrigin | undefined {
  if (!isRecord(raw)) return undefined;
  const channel = raw.channel;
  if (channel !== "local" && channel !== "archive" && channel !== "git" && channel !== "npm" && channel !== "market") return undefined;
  if (typeof raw.spec !== "string" || typeof raw.installedAt !== "string") return undefined;
  return {
    channel,
    spec: raw.spec,
    ...(typeof raw.sourceId === "string" ? { sourceId: raw.sourceId } : {}),
    ...(typeof raw.sourceSpec === "string" ? { sourceSpec: raw.sourceSpec } : {}),
    ...(typeof raw.sourceName === "string" ? { sourceName: raw.sourceName } : {}),
    ...(typeof raw.revision === "string" ? { revision: raw.revision } : {}),
    ...(raw.kind === "theme" || raw.kind === "market" ? { kind: raw.kind } : {}),
    installedAt: raw.installedAt,
    ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function readPluginsStore(dataDir: string): PluginsStoreData {
  const file = pluginsStorePath(dataDir);
  const empty: PluginsStoreData = { version: 1, plugins: {}, workspacePlugins: {} };
  const damaged = () => ({ ...empty, readError: `无法读取插件配置 ${file}，已暂停外部插件。请修复或还原此文件后重试。` });
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? empty : damaged();
  }
  if (!isRecord(parsed) || (parsed.version !== undefined && parsed.version !== 1)) return damaged();
  for (const group of [parsed.plugins, parsed.workspacePlugins]) {
    if (group === undefined) continue; // Older files can omit workspacePlugins or version.
    if (!isRecord(group)) return damaged();
    for (const [id, entry] of Object.entries(group)) {
      if (id === "__proto__" || !isRecord(entry) || (entry.enabled !== undefined && typeof entry.enabled !== "boolean")) return damaged();
      if (entry.linkedDir !== undefined && (typeof entry.linkedDir !== "string" || !entry.linkedDir.trim())) return damaged();
      if (entry.scopes !== undefined && (!isRecord(entry.scopes) ||
        [entry.scopes.agent, entry.scopes.bot].some(value => value !== undefined && typeof value !== "boolean"))) return damaged();
    }
  }

  const plugins: Record<string, StoredPluginPatch> = {};
  if (isRecord(parsed.plugins)) {
    for (const [id, entry] of Object.entries(parsed.plugins)) {
      if (!isRecord(entry)) continue;
      const origin = sanitizeOrigin(entry.origin);
      const scopes = sanitizeStoredScopes(entry.scopes);
      plugins[id] = {
        ...(typeof entry.previousThemeId === "string" ? { previousThemeId: entry.previousThemeId } : {}),
        ...(typeof entry.enabled === "boolean" ? { enabled: entry.enabled } : {}),
        ...(typeof entry.watch === "boolean" ? { watch: entry.watch } : {}),
        ...(scopes === undefined ? {} : { scopes }),
        ...(isRecord(entry.config) ? { config: entry.config } : {}),
        ...(typeof entry.linkedDir === "string" && entry.linkedDir.trim() !== "" ? { linkedDir: entry.linkedDir } : {}),
        ...(origin === undefined ? {} : { origin }),
      };
    }
  }

  const workspacePlugins: Record<string, StoredWorkspacePluginPatch> = {};
  if (isRecord(parsed.workspacePlugins)) {
    for (const [key, entry] of Object.entries(parsed.workspacePlugins)) {
      if (!isRecord(entry)) continue;
      const scopes = sanitizeStoredScopes(entry.scopes);
      workspacePlugins[key] = {
        ...(typeof entry.enabled === "boolean" ? { enabled: entry.enabled } : {}),
        ...(typeof entry.watch === "boolean" ? { watch: entry.watch } : {}),
        ...(scopes === undefined ? {} : { scopes }),
        ...(isRecord(entry.config) ? { config: entry.config } : {}),
      };
    }
  }

  return { version: 1, plugins, workspacePlugins };
}

export function writePluginsStore(dataDir: string, store: PluginsStoreData): void {
  const issue = store.readError ?? readPluginsStore(dataDir).readError;
  if (issue) throw new Error(issue);
  writeJsonAtomic(pluginsStorePath(dataDir), store);
}

export function updatePluginsStore(dataDir: string, mutator: (draft: PluginsStoreData) => void): PluginsStoreData {
  const store = readPluginsStore(dataDir);
  if (store.readError) throw new Error(store.readError);
  mutator(store);
  writePluginsStore(dataDir, store);
  return store;
}

export function listTrustedWorkspaces(dataDir: string): WorkspaceTrustEntry[] {
  const file = trustedWorkspacesPath(dataDir);
  if (!existsSync(file)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.trusted)) return [];
  const entries: WorkspaceTrustEntry[] = [];
  const seen = new Set<string>();
  for (const item of parsed.trusted) {
    if (!isRecord(item) || typeof item.path !== "string" || typeof item.trustedAt !== "string") continue;
    const normalized = canonicalPath(item.path);
    const key = pathComparisonKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ path: normalized, trustedAt: item.trustedAt });
  }
  return entries;
}

export function isWorkspaceTrusted(dataDir: string, workspacePath: string): boolean {
  const targetKey = pathComparisonKey(workspacePath);
  return listTrustedWorkspaces(dataDir).some((entry) => pathComparisonKey(entry.path) === targetKey);
}

export function setWorkspaceTrust(dataDir: string, workspacePath: string, trusted: boolean): WorkspaceTrustEntry[] {
  const normalized = canonicalPath(workspacePath);
  const targetKey = pathComparisonKey(normalized);
  const existing = listTrustedWorkspaces(dataDir).filter((entry) => pathComparisonKey(entry.path) !== targetKey);
  if (trusted) {
    existing.push({ path: normalized, trustedAt: new Date().toISOString() });
  }
  const payload: TrustedWorkspacesFile = { version: 1, trusted: existing };
  writeJsonAtomic(trustedWorkspacesPath(dataDir), payload);
  return existing;
}

export function resolveWorkspacePluginsDir(normalizedWorkspace: string): string {
  return join(normalizedWorkspace, ".qianji", "plugins");
}

export function resolveWorkspaceHarnessConfigPath(normalizedWorkspace: string): string {
  return join(normalizedWorkspace, ".qianji", "harness.json");
}

export function inspectWorkspaceTrust(dataDir: string, workspacePath?: string): WorkspaceTrustListResult {
  const trusted = listTrustedWorkspaces(dataDir);
  if (workspacePath === undefined || workspacePath.trim() === "") {
    return { trusted };
  }
  const normalized = canonicalPath(workspacePath);
  const targetKey = pathComparisonKey(normalized);
  const isTrusted = trusted.some((entry) => pathComparisonKey(entry.path) === targetKey);
  const pluginsDir = resolveWorkspacePluginsDir(normalized);
  const configPath = resolveWorkspaceHarnessConfigPath(normalized);
  const scanned = scanPluginsDirectory(pluginsDir, "workspace", normalized);
  return {
    trusted,
    current: {
      workspace: normalized,
      trusted: isTrusted,
      hasProjectPlugins: scanned.manifests.length > 0 || scanned.errors.length > 0,
      hasProjectConfig: existsSync(configPath),
      pluginIds: scanned.manifests.map((manifest) => manifest.id),
    },
  };
}
