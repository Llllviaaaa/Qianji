/**
 * Agent ⇄ Bot plugin target declarations, per-mode scope resolution, and
 * ambient AsyncLocalStorage plugin-ID propagation for `Tools` & `Connectors`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { pathToFileURL } from "node:url";
import {
  type PluginInfo,
  type PluginModeScopes,
  type PluginTargetMode,
  type PluginTier,
} from "@qianji/protocol";
import { scanPluginsDirectory } from "./plugin-manifest.ts";
import { pathComparisonKey } from "./plugin-paths.ts";
import {
  isWorkspaceTrusted,
  resolveWorkspacePluginsDir,
  updatePluginsStore,
  workspacePluginKey,
} from "./plugin-store.ts";
import { extractStackFrameComparisonKeys } from "./plugin-util.ts";

const activePluginStorage = new AsyncLocalStorage<string>();

export function getCurrentMountingPluginId(): string | undefined {
  return activePluginStorage.getStore();
}

export function runWithPluginId<T>(pluginId: string, fn: () => T): T {
  return activePluginStorage.run(pluginId, fn);
}

/** Built-in & bundled plugins exclusively targeting the Agent coding workbench. */
export const AGENT_ONLY_BUILTIN_IDS = new Set<string>([
  "agent-loop",
  "permissions",
  "checkpoints",
  "plan",
  "subagents",
  "plugin-dev-tools",
  "hooks",
  "workbench",
  "code-review",
  "goal-tracker",
  "message-actions",
  "observability",
  "permission",
  "question",
  "quick-prompts",
  "session-usage",
  "side-chat",
  "smart-rewind",
]);

/** Built-in plugins exclusively targeting Bot companion mode. */
export const BOT_ONLY_BUILTIN_IDS = new Set<string>(["bot-mode"]);

export function resolveTargetsAndScopes(input: {
  id: string;
  tier: PluginTier;
  enabled: boolean;
  canDisable: boolean;
  manifestTargets?: readonly PluginTargetMode[];
  hasConnectors?: boolean;
  storedScopes?: Partial<PluginModeScopes>;
}): { targets: PluginTargetMode[]; scopes: PluginModeScopes } {
  let targets: PluginTargetMode[];
  if (input.manifestTargets && input.manifestTargets.length > 0) {
    targets = [...input.manifestTargets];
  } else if (input.tier === "builtin") {
    if (AGENT_ONLY_BUILTIN_IDS.has(input.id)) targets = ["agent"];
    else if (BOT_ONLY_BUILTIN_IDS.has(input.id)) targets = ["bot"];
    else targets = ["agent", "bot"];
  } else {
    targets = ["agent", "bot"];
  }

  let defaultScopes: PluginModeScopes;
  if (!input.canDisable) {
    defaultScopes = { agent: targets.includes("agent"), bot: targets.includes("bot") };
  } else if (input.tier === "builtin" || (input.manifestTargets && input.manifestTargets.length > 0)) {
    defaultScopes = { agent: targets.includes("agent"), bot: targets.includes("bot") };
  } else if (input.hasConnectors) {
    // Connector plugins default to active in Bot immediately; Agent remains opt-in.
    defaultScopes = { agent: false, bot: targets.includes("bot") };
  } else {
    // Legacy external plugins without `targets` default to Agent-only until the user opts Bot in.
    defaultScopes = { agent: targets.includes("agent"), bot: false };
  }

  if (!input.enabled) {
    return { targets, scopes: { agent: false, bot: false } };
  }

  if (!input.canDisable) {
    return { targets, scopes: defaultScopes };
  }

  const scopes: PluginModeScopes = {
    agent: targets.includes("agent") ? (input.storedScopes?.agent ?? defaultScopes.agent) : false,
    bot: targets.includes("bot") ? (input.storedScopes?.bot ?? defaultScopes.bot) : false,
  };
  return { targets, scopes };
}

export function buildUntrustedWorkspaceOverlay(
  base: readonly PluginInfo[],
  workspacePath: string,
  dataDir: string,
  builtinIds: ReadonlySet<string>,
): PluginInfo[] {
  if (isWorkspaceTrusted(dataDir, workspacePath)) {
    return [...base];
  }
  const pluginsDir = resolveWorkspacePluginsDir(workspacePath);
  const scanned = scanPluginsDirectory(pluginsDir, "workspace", workspacePath);
  if (scanned.manifests.length === 0) return [...base];
  const extras: PluginInfo[] = scanned.manifests
    .filter(
      (manifest) =>
        !base.some(
          (existing) =>
            existing.id === manifest.id
            && (existing.tier === "workspace"
              || (existing.dir !== undefined && pathComparisonKey(existing.dir) === pathComparisonKey(manifest.dir))),
        ),
    )
    .map((manifest) => {
      const { targets } = resolveTargetsAndScopes({
        id: manifest.id,
        tier: "workspace",
        enabled: false,
        canDisable: true,
        manifestTargets: manifest.targets,
        hasConnectors: Boolean(manifest.connectors?.length),
      });
      return {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        ...(manifest.description === undefined ? {} : { description: manifest.description }),
        tier: "workspace",
        status: "untrusted",
        enabled: false,
        overridesBuiltin: builtinIds.has(manifest.id),
        removable: false,
        hasHost: manifest.hostEntry !== undefined,
        hasClient: manifest.clientEntry !== undefined,
        ...(manifest.skillsDir === undefined ? {} : { hasSkills: true }),
        dir: manifest.dir,
        workspace: workspacePath,
        watch: false,
        ...(manifest.configSchema === undefined ? {} : { configSchema: manifest.configSchema }),
        ...(manifest.inject !== undefined && manifest.inject.length > 0 ? { inject: [...manifest.inject] } : {}),
        ...(manifest.provides !== undefined && manifest.provides.length > 0 ? { provides: [...manifest.provides] } : {}),
        targets,
        scopes: { agent: false, bot: false },
        ...(manifest.connectors ? { connectors: manifest.connectors } : {}),
      };
    });
  return [...extras, ...base];
}

export function writePluginScopePatch(input: {
  dataDir: string;
  id: string;
  workspace?: string;
  canDisable: boolean;
  nextScopes: PluginModeScopes;
}): void {
  const nextEnabled = input.canDisable ? (input.nextScopes.agent || input.nextScopes.bot) : true;
  if (input.workspace !== undefined) {
    const key = workspacePluginKey(input.workspace, input.id);
    updatePluginsStore(input.dataDir, (store) => {
      const prev = store.workspacePlugins[key];
      store.workspacePlugins[key] = { ...prev, enabled: nextEnabled, scopes: input.nextScopes };
    });
    return;
  }
  updatePluginsStore(input.dataDir, (store) => {
    const prev = store.plugins[input.id];
    store.plugins[input.id] = { ...prev, enabled: nextEnabled, scopes: input.nextScopes };
  });
}

export function validateAndWritePluginScopePatch(input: {
  dataDir: string;
  id: string;
  mode: PluginTargetMode;
  modeEnabled: boolean;
  workspace?: string;
  candidate: {
    name: string;
    targets: readonly PluginTargetMode[];
    scopes: PluginModeScopes;
    canDisable: boolean;
  } | undefined;
}): void {
  const cand = input.candidate;
  if (cand === undefined) throw new Error(`Unknown plugin "${input.id}"`);
  if (!cand.targets.includes(input.mode)) {
    throw new Error(`插件 "${cand.name}" 不支持 ${input.mode === "bot" ? "Bot 分身" : "Agent 工作台"} 形态`);
  }
  if (!input.modeEnabled && !cand.canDisable) {
    throw new Error(`Plugin "${input.id}" cannot be disabled`);
  }
  writePluginScopePatch({
    dataDir: input.dataDir,
    id: input.id,
    ...(input.workspace === undefined ? {} : { workspace: input.workspace }),
    canDisable: cand.canDisable,
    nextScopes: { ...cand.scopes, [input.mode]: input.modeEnabled },
  });
}

export function writePluginEnabledPatch(input: {
  dataDir: string;
  id: string;
  enabled: boolean;
  workspace?: string;
  watch?: boolean;
  hostMode?: PluginTargetMode;
}): void {
  const mergeEntry = <T extends { scopes?: Partial<PluginModeScopes>; enabled?: boolean; watch?: boolean }>(
    prev: T | undefined,
  ) => {
    const nextScopes = input.enabled && input.hostMode !== undefined
      ? { ...prev?.scopes, [input.hostMode]: true }
      : (input.enabled && prev?.scopes?.agent === false && prev?.scopes?.bot === false ? undefined : prev?.scopes);
    return {
      ...prev,
      enabled: input.enabled,
      ...(nextScopes === undefined ? { scopes: undefined } : { scopes: nextScopes }),
      ...(input.watch === undefined ? {} : { watch: input.watch }),
    };
  };
  if (input.workspace !== undefined) {
    const key = workspacePluginKey(input.workspace, input.id);
    updatePluginsStore(input.dataDir, (store) => {
      store.workspacePlugins[key] = mergeEntry(store.workspacePlugins[key]);
    });
    return;
  }
  updatePluginsStore(input.dataDir, (store) => {
    store.plugins[input.id] = mergeEntry(store.plugins[input.id]);
  });
}

export function writePluginConfigPatch(input: {
  dataDir: string;
  id: string;
  config: Record<string, unknown>;
  workspace?: string;
  watch?: boolean;
}): void {
  if (input.workspace !== undefined) {
    const key = workspacePluginKey(input.workspace, input.id);
    updatePluginsStore(input.dataDir, (store) => {
      const prev = store.workspacePlugins[key];
      store.workspacePlugins[key] = {
        ...prev,
        config: input.config,
        ...(input.watch === undefined ? {} : { watch: input.watch }),
      };
    });
    return;
  }
  updatePluginsStore(input.dataDir, (store) => {
    const prev = store.plugins[input.id];
    store.plugins[input.id] = {
      ...prev,
      config: input.config,
      ...(input.watch === undefined ? {} : { watch: input.watch }),
    };
  });
}

export function matchPluginIdFromErrorStack(
  reason: unknown,
  candidates: ReadonlyArray<{ id: string; enabled: boolean; dir?: string; builtinPlugin?: unknown }>,
): string | undefined {
  const stackText = reason instanceof Error
    ? `${reason.name}: ${reason.message}\n${reason.stack ?? ""}`
    : String(reason);
  const haystack = process.platform === "win32" ? stackText.toLowerCase() : stackText;
  let frameKeys: string[] | undefined;
  let bestMatch: { id: string; len: number } | undefined;

  for (const candidate of candidates) {
    if (!candidate.enabled || candidate.dir === undefined || candidate.builtinPlugin !== undefined) continue;
    const fsDir = candidate.dir.replace(/[\\/]+$/, "");
    if (fsDir === "") continue;
    const slashDir = fsDir.replace(/\\/g, "/");
    const rawFileUrl = pathToFileURL(fsDir).href.replace(/\/+$/, "");
    const boundaryNeedles = [
      `${slashDir}/`,
      `${rawFileUrl}/`,
      ...(process.platform === "win32" ? [`${fsDir}\\`] : []),
    ].map((item) => (process.platform === "win32" ? item.toLowerCase() : item));
    let matched = false;
    for (const needle of boundaryNeedles) {
      if (needle.length > 1 && haystack.includes(needle)) {
        matched = true;
        if (bestMatch === undefined || fsDir.length > bestMatch.len) {
          bestMatch = { id: candidate.id, len: fsDir.length };
        }
      }
    }
    if (!matched) {
      frameKeys ??= extractStackFrameComparisonKeys(stackText);
      if (frameKeys.length > 0) {
        const dirKey = pathComparisonKey(fsDir);
        if (dirKey !== "" && frameKeys.some((fk) => fk === dirKey || fk.startsWith(`${dirKey}/`))) {
          if (bestMatch === undefined || dirKey.length > bestMatch.len) {
            bestMatch = { id: candidate.id, len: dirKey.length };
          }
        }
      }
    }
  }
  return bestMatch?.id;
}
