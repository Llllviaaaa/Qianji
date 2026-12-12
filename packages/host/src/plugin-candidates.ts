/**
 * Candidate resolution of the plugin manager (plugin-manager.ts, ADR 0016):
 * discovers built-in, bundled, user and trusted-workspace plugins and merges
 * the tiers (`workspace` > `user` > `builtin`) into one candidate per id,
 * with its effective config from plugins.json. Reads the disk; mounts nothing.
 */
import type { Plugin } from "@deepseek-ai/cordis";
import { extractPluginDependencyMeta } from "@qianji/kernel";
import {
  isRecord,
  type PluginConnectorManifest,
  type PluginInstallOrigin,
  type PluginModeScopes,
  type PluginTargetMode,
  type PluginTier,
} from "@qianji/protocol";
import type { BuiltinPluginDefinition } from "./agent-plugins.ts";
import { restrictPhysicalInput } from "./harness-config.ts";
import { discoverPluginSources, type CandidateInputs } from "./plugin-discovery.ts";
import { hostVersionIssue } from "./plugin-host-version.ts";
import type { DiscoveredPluginManifest } from "./plugin-manifest.ts";
import { pathComparisonKey } from "./plugin-paths.ts";
import { resolveTargetsAndScopes } from "./plugin-scopes.ts";
import { workspacePluginKey } from "./plugin-store.ts";

export type { CandidateInputs } from "./plugin-discovery.ts";

export interface BuiltinFallbackSpec {
  plugin: Plugin;
  config?: unknown;
  inject: string[];
  provides: string[];
}

export interface ResolvedCandidate {
  id: string;
  name: string;
  version: string;
  description?: string;
  tier: PluginTier;
  enabled: boolean;
  canDisable: boolean;
  canOverride: boolean;
  overridesBuiltin: boolean;
  removable: boolean;
  hasHost: boolean;
  hasClient: boolean;
  hasSkills?: boolean;
  watch: boolean;
  dir?: string;
  workspace?: string;
  workspaceKey?: string;
  hostEntry?: string;
  connectorProcess?: DiscoveredPluginManifest["connectorProcess"];
  clientEntry?: string;
  clientSlots?: string[];
  bundledListing?: DiscoveredPluginManifest["bundledListing"];
  builtinDependencies?: BuiltinPluginDefinition["builtinDependencies"];
  skillsDir?: string;
  assetsDir?: string;
  origin?: PluginInstallOrigin;
  builtinPlugin?: Plugin;
  fallbackBuiltin?: BuiltinFallbackSpec;
  effectiveConfig?: unknown;
  publicConfig?: Record<string, unknown>;
  configSchema?: Record<string, unknown>;
  manifestError?: string;
  versionError?: string;
  inject: string[];
  provides: string[];
  targets: PluginTargetMode[];
  scopes: PluginModeScopes;
  connectors?: PluginConnectorManifest[];
}

function resolveScopedCandidateMeta(
  hostMode: PluginTargetMode | undefined,
  input: Parameters<typeof resolveTargetsAndScopes>[0],
): { enabled: boolean; targets: PluginTargetMode[]; scopes: PluginModeScopes } {
  const ts = resolveTargetsAndScopes(input);
  const enabled = input.canDisable && hostMode !== undefined
    ? input.enabled && ts.scopes[hostMode]
    : input.enabled;
  return { enabled, ...ts };
}

function patchBuiltinConfig(builtin: BuiltinPluginDefinition, patch?: Record<string, unknown>): unknown {
  if (patch === undefined) return builtin.config;
  const base = isRecord(builtin.config) ? builtin.config : {};
  const merged = { ...base, ...patch };
  if (builtin.id === "computer") {
    merged.allowPhysicalInput = restrictPhysicalInput(base.allowPhysicalInput, patch.allowPhysicalInput);
  }
  return merged;
}

/** One candidate per plugin id, in mount-independent order: workspace, user, broken, built-in, bundled. */
export function resolveCandidates(inputs: CandidateInputs): ResolvedCandidate[] {
  const { builtinsById, bundledById, workspaceById, userById, manifestErrors, shared, store, allIds, hasBuiltinId } =
    discoverPluginSources(inputs);
  const candidates: ResolvedCandidate[] = [];
  for (const id of allIds) {
    const protectedBuiltin = builtinsById.get(id);
    const builtinDepMeta = protectedBuiltin === undefined
      ? undefined
      : extractPluginDependencyMeta(protectedBuiltin.plugin, {
          ...(protectedBuiltin.inject === undefined ? {} : { inject: protectedBuiltin.inject }),
          ...(protectedBuiltin.provides === undefined ? {} : { provides: protectedBuiltin.provides }),
        });
    const fallbackBuiltin: BuiltinFallbackSpec | undefined = protectedBuiltin !== undefined && builtinDepMeta !== undefined
      ? {
          plugin: protectedBuiltin.plugin,
          ...(protectedBuiltin.config === undefined ? {} : { config: protectedBuiltin.config }),
          inject: builtinDepMeta.inject,
          provides: builtinDepMeta.provides,
        }
      : undefined;
    if (protectedBuiltin !== undefined && protectedBuiltin.canDisable === false && protectedBuiltin.canOverride !== true) {
      candidates.push({
        id: protectedBuiltin.id,
        name: protectedBuiltin.name,
        version: inputs.version,
        description: protectedBuiltin.description,
        tier: "builtin",
        enabled: true,
        canDisable: false,
        canOverride: false,
        overridesBuiltin: false,
        removable: false,
        hasHost: protectedBuiltin.hasHost,
        hasClient: protectedBuiltin.hasClient,
        watch: false,
        builtinPlugin: protectedBuiltin.plugin,
        effectiveConfig: protectedBuiltin.config,
        inject: builtinDepMeta?.inject ?? [],
        provides: builtinDepMeta?.provides ?? [],
        builtinDependencies: protectedBuiltin.builtinDependencies,
        ...resolveTargetsAndScopes({
          id, tier: "builtin", enabled: true, canDisable: false, manifestTargets: protectedBuiltin.targets,
        }),
      });
      continue;
    }

    const builtinCanDisable = protectedBuiltin?.canDisable !== false;
    const wsManifest = workspaceById.get(id);
    if (wsManifest !== undefined && wsManifest.workspace !== undefined) {
      const wsPatch = store.workspacePlugins[workspacePluginKey(wsManifest.workspace, id)];
      const mergedConfig = { ...(wsManifest.defaultConfig ?? {}), ...(wsPatch?.config ?? {}) };
      const wsEnabled = builtinCanDisable ? wsPatch?.enabled !== false : true;
      const wsMeta = resolveScopedCandidateMeta(inputs.hostMode, {
        id,
        tier: "workspace",
        enabled: wsEnabled,
        canDisable: builtinCanDisable,
        manifestTargets: wsManifest.targets,
        hasConnectors: Boolean(wsManifest.connectors?.length),
        storedScopes: wsPatch?.scopes,
      });
      candidates.push({
        id,
        name: wsManifest.name,
        version: wsManifest.version,
        ...(wsManifest.description === undefined ? {} : { description: wsManifest.description }),
        tier: "workspace",
        canDisable: builtinCanDisable,
        canOverride: true,
        overridesBuiltin: hasBuiltinId(id),
        removable: false,
        hasHost: wsManifest.hostEntry !== undefined,
        hasClient: wsManifest.clientEntry !== undefined,
        hasSkills: wsManifest.skillsDir !== undefined,
        watch: wsPatch?.watch ?? true,
        dir: wsManifest.dir,
        workspace: wsManifest.workspace,
        workspaceKey: pathComparisonKey(wsManifest.workspace),
        connectorProcess: wsManifest.connectorProcess,
        versionError: hostVersionIssue(id, inputs.version, wsManifest.hostRequirements),
        ...(wsManifest.hostEntry === undefined ? {} : { hostEntry: wsManifest.hostEntry }),
        ...(wsManifest.clientEntry === undefined ? {} : { clientEntry: wsManifest.clientEntry }),
        ...(wsManifest.clientSlots ? { clientSlots: wsManifest.clientSlots } : {}),
        ...(wsManifest.skillsDir === undefined ? {} : { skillsDir: wsManifest.skillsDir }),
        ...(wsManifest.assetsDir === undefined ? {} : { assetsDir: wsManifest.assetsDir }),
        ...(fallbackBuiltin === undefined ? {} : { fallbackBuiltin }),
        effectiveConfig: mergedConfig,
        publicConfig: mergedConfig,
        ...(wsManifest.configSchema === undefined ? {} : { configSchema: wsManifest.configSchema }),
        inject: [...(wsManifest.inject ?? [])],
        provides: [...(wsManifest.provides ?? [])],
        ...(wsManifest.connectors === undefined ? {} : { connectors: wsManifest.connectors }),
        ...wsMeta,
      });
      continue;
    }

    const userManifest = userById.get(id);
    if (userManifest !== undefined) {
      const patch = store.plugins[id];
      const mergedConfig = { ...(userManifest.defaultConfig ?? {}), ...(patch?.config ?? {}) };
      const userEnabled = builtinCanDisable ? patch?.enabled !== false : true;
      const userMeta = resolveScopedCandidateMeta(inputs.hostMode, {
        id,
        tier: "user",
        enabled: userEnabled,
        canDisable: builtinCanDisable,
        manifestTargets: userManifest.targets,
        hasConnectors: Boolean(userManifest.connectors?.length),
        storedScopes: patch?.scopes,
      });
      candidates.push({
        id,
        name: userManifest.name,
        version: userManifest.version,
        ...(userManifest.description === undefined ? {} : { description: userManifest.description }),
        tier: "user",
        canDisable: builtinCanDisable,
        canOverride: true,
        overridesBuiltin: hasBuiltinId(id),
        removable: !shared.has(userManifest),
        hasHost: userManifest.hostEntry !== undefined,
        hasClient: userManifest.clientEntry !== undefined,
        hasSkills: userManifest.skillsDir !== undefined,
        watch: patch?.watch ?? shared.get(userManifest) ?? false,
        dir: userManifest.dir,
        connectorProcess: userManifest.connectorProcess,
        versionError: hostVersionIssue(id, inputs.version, userManifest.hostRequirements),
        ...(userManifest.hostEntry === undefined ? {} : { hostEntry: userManifest.hostEntry }),
        ...(userManifest.clientEntry === undefined ? {} : { clientEntry: userManifest.clientEntry }),
        ...(userManifest.clientSlots ? { clientSlots: userManifest.clientSlots } : {}),
        ...(userManifest.skillsDir === undefined ? {} : { skillsDir: userManifest.skillsDir }),
        ...(userManifest.assetsDir === undefined ? {} : { assetsDir: userManifest.assetsDir }),
        ...(fallbackBuiltin === undefined ? {} : { fallbackBuiltin }),
        ...(patch?.origin === undefined ? {} : { origin: patch.origin }),
        effectiveConfig: mergedConfig,
        publicConfig: mergedConfig,
        ...(userManifest.configSchema === undefined ? {} : { configSchema: userManifest.configSchema }),
        inject: [...(userManifest.inject ?? [])],
        provides: [...(userManifest.provides ?? [])],
        ...(userManifest.connectors === undefined ? {} : { connectors: userManifest.connectors }),
        ...userMeta,
      });
      continue;
    }

    const broken = manifestErrors.get(id);
    if (broken !== undefined) {
      const patch = store.plugins[id];
      const brokenEnabled = builtinCanDisable ? patch?.enabled !== false : true;
      const brokenMeta = resolveScopedCandidateMeta(inputs.hostMode, {
        id,
        tier: broken.tier,
        enabled: brokenEnabled,
        canDisable: builtinCanDisable,
        storedScopes: patch?.scopes,
      });
      candidates.push({
        id,
        name: id,
        version: "0.0.0",
        tier: broken.tier,
        canDisable: builtinCanDisable,
        canOverride: true,
        overridesBuiltin: hasBuiltinId(id),
        removable: true,
        hasHost: false,
        hasClient: false,
        watch: patch?.watch === true,
        dir: broken.dir,
        ...(fallbackBuiltin === undefined ? {} : { fallbackBuiltin }),
        ...(patch?.origin === undefined ? {} : { origin: patch.origin }),
        manifestError: broken.message,
        inject: [],
        provides: [],
        ...brokenMeta,
      });
      continue;
    }

    const builtin = builtinsById.get(id);
    if (builtin !== undefined) {
      const patch = store.plugins[id];
      const canDisable = builtin.canDisable !== false;
      const canOverride = builtin.canOverride ?? canDisable;
      const enabled = canDisable ? (patch?.enabled ?? builtin.enabled) : true;
      const effectiveConfig = patchBuiltinConfig(builtin, patch?.config);
      const depMeta = builtinDepMeta ?? extractPluginDependencyMeta(builtin.plugin, {
        ...(builtin.inject === undefined ? {} : { inject: builtin.inject }),
        ...(builtin.provides === undefined ? {} : { provides: builtin.provides }),
      });
      const builtinMeta = resolveScopedCandidateMeta(inputs.hostMode, {
        id: builtin.id,
        manifestTargets: builtin.targets,
        tier: "builtin",
        enabled,
        canDisable,
        storedScopes: patch?.scopes,
      });
      candidates.push({
        id: builtin.id,
        name: builtin.name,
        version: inputs.version,
        description: builtin.description,
        tier: "builtin",
        canDisable,
        canOverride,
        overridesBuiltin: false,
        removable: patch !== undefined,
        hasHost: builtin.hasHost,
        hasClient: builtin.hasClient,
        watch: false,
        builtinPlugin: builtin.plugin,
        builtinDependencies: builtin.builtinDependencies,
        effectiveConfig,
        ...(patch?.config === undefined ? {} : { publicConfig: patch.config }),
        inject: depMeta.inject,
        provides: depMeta.provides,
        ...builtinMeta,
      });
      continue;
    }

    const bundledManifest = bundledById.get(id);
    if (bundledManifest !== undefined) {
      const patch = store.plugins[id];
      const mergedConfig = { ...(bundledManifest.defaultConfig ?? {}), ...(patch?.config ?? {}) };
      const bundledEnabled = patch?.enabled !== false;
      const bundledMeta = resolveScopedCandidateMeta(inputs.hostMode, {
        id,
        tier: "builtin",
        enabled: bundledEnabled,
        canDisable: true,
        manifestTargets: bundledManifest.targets,
        hasConnectors: Boolean(bundledManifest.connectors?.length),
        storedScopes: patch?.scopes,
      });
      candidates.push({
        id,
        name: bundledManifest.name,
        version: bundledManifest.version,
        ...(bundledManifest.description === undefined ? {} : { description: bundledManifest.description }),
        tier: "builtin",
        canDisable: true,
        canOverride: true,
        overridesBuiltin: false,
        removable: patch !== undefined,
        hasHost: bundledManifest.hostEntry !== undefined,
        hasClient: bundledManifest.clientEntry !== undefined,
        hasSkills: bundledManifest.skillsDir !== undefined,
        watch: false,
        dir: bundledManifest.dir,
        connectorProcess: bundledManifest.connectorProcess,
        versionError: hostVersionIssue(id, inputs.version, bundledManifest.hostRequirements),
        ...(bundledManifest.hostEntry === undefined ? {} : { hostEntry: bundledManifest.hostEntry }),
        ...(bundledManifest.clientEntry === undefined ? {} : { clientEntry: bundledManifest.clientEntry }),
        ...(bundledManifest.clientSlots ? { clientSlots: bundledManifest.clientSlots } : {}),
        ...(bundledManifest.bundledListing ? { bundledListing: bundledManifest.bundledListing } : {}),
        builtinDependencies: bundledManifest.builtinDependencies,
        ...(bundledManifest.skillsDir === undefined ? {} : { skillsDir: bundledManifest.skillsDir }),
        ...(bundledManifest.assetsDir === undefined ? {} : { assetsDir: bundledManifest.assetsDir }),
        effectiveConfig: mergedConfig,
        publicConfig: mergedConfig,
        ...(bundledManifest.configSchema === undefined ? {} : { configSchema: bundledManifest.configSchema }),
        inject: [...(bundledManifest.inject ?? [])],
        provides: [...(bundledManifest.provides ?? [])],
        ...(bundledManifest.connectors === undefined ? {} : { connectors: bundledManifest.connectors }),
        ...bundledMeta,
      });
    }
  }
  return candidates;
}

export interface ActivePluginSkillRoot {
  pluginId: string;
  dir: string;
  tier: PluginTier;
}

export function collectActivePluginSkillRoots(
  candidates: readonly ResolvedCandidate[],
  errors: ReadonlyMap<string, string>,
  cwd?: string,
  trustedWorkspace?: string,
  mode?: PluginTargetMode,
): ActivePluginSkillRoot[] {
  const cwdKey = cwd !== undefined && cwd.trim() !== "" ? pathComparisonKey(cwd) : undefined;
  const trustedKey = trustedWorkspace !== undefined && trustedWorkspace.trim() !== ""
    ? pathComparisonKey(trustedWorkspace)
    : undefined;
  const roots: ActivePluginSkillRoot[] = [];
  for (const candidate of candidates) {
    if (!candidate.enabled || candidate.skillsDir === undefined) continue;
    if (mode !== undefined && !candidate.scopes[mode]) continue;
    if (errors.has(candidate.id)) continue;
    if (candidate.tier === "workspace") {
      if (trustedKey === undefined || candidate.workspaceKey !== trustedKey) continue;
      if (cwdKey !== undefined && candidate.workspaceKey !== cwdKey) continue;
    }
    roots.push({ pluginId: candidate.id, dir: candidate.skillsDir, tier: candidate.tier });
  }
  return roots;
}
