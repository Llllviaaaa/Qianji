/**
 * Reads and validates external plugin manifests (`package.json` or bare plugin
 * folders) under `<dataDir>/plugins/*` and trusted `<workspace>/.qianji/plugins/*`
 * (ADR 0016).
 */
import { parseConnectorProcess, type ConnectorProcess } from "./connector-process.ts";
import { leavesDirectory } from "@qianji/kernel";
import { hostVersionIssue, type HostRequirements } from "./plugin-host-version.ts";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, parse, relative, resolve } from "node:path";
import { errorMessage, isRecord, type PluginConnectorManifest, type PluginDependency, type PluginInfo, type PluginTargetMode, type PluginTier } from "@qianji/protocol";
import { parseManifestConnectors, parseManifestTargets } from "./plugin-scope-parse.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";

export interface DiscoveredPluginManifest {
  hostRequirements?: HostRequirements;
  id: string;
  name: string;
  version: string;
  description?: string;
  tier: PluginTier;
  dir: string;
  workspace?: string;
  hostEntry?: string;
  connectorProcess?: ConnectorProcess;
  clientEntry?: string;
  clientSlots?: string[];
  bundledListing?: PluginInfo["bundledListing"];
  builtinDependencies?: PluginDependency[];
  skillsDir?: string;
  assetsDir?: string;
  dshClientCompat: boolean;
  configSchema?: Record<string, unknown>;
  defaultConfig?: Record<string, unknown>;
  inject?: string[];
  provides?: string[];
  targets?: PluginTargetMode[];
  connectors?: PluginConnectorManifest[];
}

/** Optional display metadata must never prevent an otherwise valid plugin from loading. */
function readBundledListing(pkg: Record<string, unknown>): PluginInfo["bundledListing"] {
  const { market, author, keywords } = pkg;
  const label = (value: unknown): value is string =>
    typeof value === "string" && value.length <= 512 && value.trim().length > 0;
  const labels = (value: unknown): value is string[] =>
    Array.isArray(value) && value.length > 0 && value.length <= 64 && value.every(label);
  if (!isRecord(market) || !label(author) || !labels(keywords)) return;
  const { category, capabilities, compatibility, order } = market;
  if (!label(category) || !label(compatibility) || !labels(capabilities)) return;
  return {
    author, keywords, category, capabilities, compatibility,
    ...(typeof order === "number" && Number.isSafeInteger(order) ? { order } : {}),
  };
}

/** A bundled package can require a trusted peer without importing its implementation. */
function readBuiltinDependencies(id: string, value: unknown): PluginDependency[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value)) throw new Error(id + " has invalid builtinDependencies");
  return value.map((entry) => {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id.trim() || entry.id === id ||
      typeof entry.required !== "boolean" || typeof entry.reason !== "string" || !entry.reason.trim()) {
      throw new Error(id + " has invalid builtinDependencies");
    }
    return { id: entry.id, required: entry.required, reason: entry.reason };
  });
}

const HOST_CANDIDATES = [
  "src/index.ts",
  "src/index.js",
  "src/index.mjs",
  "index.ts",
  "index.js",
  "index.mjs",
  "lib/index.js",
  "lib/index.mjs",
  "dist/index.js",
] as const;

const CLIENT_CANDIDATES = [
  "src/client.tsx",
  "src/client.ts",
  "src/client/index.tsx",
  "src/client/index.ts",
  "client.tsx",
  "client.ts",
  "client.js",
  "lib/client.js",
  "dist/client.js",
] as const;

function hasAnySkillMarkdown(dir: string): boolean {
  try {
    if (!statSync(dir).isDirectory()) return false;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const skillFile = join(dir, entry.name, "SKILL.md");
      if (existsSync(skillFile) && statSync(skillFile).isFile()) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/** Resolve `subpath` inside `rootDir`, refusing anything that escapes `rootDir`. */
export function resolveInsideDir(rootDir: string, subpath: string): string | undefined {
  if (subpath.trim() === "") return undefined;
  const normalizedRoot = canonicalPath(rootDir);
  const rootKey = pathComparisonKey(normalizedRoot);
  const rawCandidate = isAbsolute(subpath)
    ? canonicalPath(subpath)
    : resolve(normalizedRoot, subpath);
  const rel = relative(normalizedRoot, rawCandidate);
  if (leavesDirectory(rel)) return undefined;
  if (!existsSync(rawCandidate)) return undefined;
  const realCandidate = canonicalPath(rawCandidate);
  const realKey = pathComparisonKey(realCandidate);
  if (realKey !== rootKey && !realKey.startsWith(`${rootKey}/`)) return undefined;
  return realCandidate;
}

/**
 * Resolve a bundler `metafile.inputs` key back to an absolute canonical path.
 *
 * Preserves CWD/baseDir resolution for same-drive sibling plugins (#221) while
 * also supporting Windows Bun `--compile` (`B:/~BUN/root`) drive-relative keys
 * (`../../<path-from-drive>`) without weakening inside-root checks.
 */
export function resolveBundlerMetafileInput(
  inputKey: string,
  pluginRootCanonical: string,
  metafileBaseDir?: string,
): string {
  if (isAbsolute(inputKey)) return canonicalPath(inputKey);
  const pluginRootKey = pathComparisonKey(pluginRootCanonical);
  const insideRoot = (candidate: string): boolean => {
    const rel = relative(pluginRootCanonical, candidate);
    if (leavesDirectory(rel)) return false;
    const key = pathComparisonKey(candidate);
    return key === pluginRootKey || key.startsWith(`${pluginRootKey}/`);
  };

  const baseDir = metafileBaseDir ?? process.cwd();
  const fromBase = canonicalPath(resolve(baseDir, inputKey));
  if (existsSync(fromBase) && insideRoot(fromBase)) return fromBase;

  if (!inputKey.startsWith("..")) {
    const fromPlugin = canonicalPath(resolve(pluginRootCanonical, inputKey));
    if (existsSync(fromPlugin) && insideRoot(fromPlugin)) return fromPlugin;
  }

  if (/^(?:\.\.[\\/])+/.test(inputKey)) {
    const driveRoot = parse(pluginRootCanonical).root;
    if (driveRoot !== "") {
      const fromDriveRoot = canonicalPath(resolve(driveRoot, inputKey));
      if (existsSync(fromDriveRoot) && insideRoot(fromDriveRoot)) return fromDriveRoot;
    }
  }

  return fromBase;
}

function extractExportTarget(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry;
  if (!isRecord(entry)) return undefined;
  for (const key of ["bun", "import", "default", "browser", "require"]) {
    const candidate = entry[key];
    if (typeof candidate === "string") return candidate;
    if (isRecord(candidate)) {
      const nested = extractExportTarget(candidate);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

function isValidPluginId(id: string): boolean {
  if (id.length === 0 || id.length > 128) return false;
  if (id.includes("\0") || id.includes("..") || id.includes("\\")) return false;
  return /^(?:@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+$/.test(id);
}

function isDshEcosystemPackage(pkg: Record<string, unknown>): boolean {
  if (isRecord(pkg.qianji)) return false;
  if (isRecord(pkg.dsh) || typeof pkg.dsh === "string") return true;
  const name = typeof pkg.name === "string" ? pkg.name : "";
  if (name.startsWith("dsh-") || name.startsWith("@dsh-external/") || name.includes("/dsh-")) return true;
  for (const field of ["dependencies", "peerDependencies"]) {
    const deps = pkg[field];
    if (!isRecord(deps)) continue;
    if (Object.keys(deps).some((dep) => dep === "dsh-better-sidebar" || dep.startsWith("@deepseek-ai/dsh-"))) {
      return true;
    }
  }
  return false;
}

/** Read a single plugin directory into a validated manifest, or throw a descriptive Error. */
export function readPluginManifest(dir: string, tier: PluginTier, workspace?: string, hostVersion?: string): DiscoveredPluginManifest {
  const rootDir = canonicalPath(dir);
  let stat;
  try {
    stat = statSync(rootDir);
  } catch {
    throw new Error(`Plugin directory does not exist: ${dir}`);
  }
  if (!stat.isDirectory()) throw new Error(`Plugin path is not a directory: ${dir}`);

  const pkgPath = join(rootDir, "package.json");
  let pkg: Record<string, unknown> = {};
  if (existsSync(pkgPath)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(pkgPath, "utf8"));
    } catch {
      throw new Error(`Invalid JSON in ${pkgPath}`);
    }
    if (!isRecord(parsed)) throw new Error(`${pkgPath} must contain a JSON object`);
    pkg = parsed;
  }

  const qianjiField = isRecord(pkg.qianji) ? pkg.qianji : undefined;
  const dshField = isRecord(pkg.dsh) ? pkg.dsh : undefined;
  const exportsField = isRecord(pkg.exports) ? pkg.exports : undefined;

  const rawId = typeof qianjiField?.id === "string" && qianjiField.id.trim() !== ""
    ? qianjiField.id.trim()
    : typeof pkg.name === "string" && pkg.name.trim() !== ""
      ? pkg.name.trim()
      : basename(rootDir);

  if (!isValidPluginId(rawId)) {
    throw new Error(`Invalid plugin id "${rawId}" in ${rootDir}`);
  }
  const { minHostVersion, maxHostVersion } = qianjiField ?? {};
  const hostRequirements = minHostVersion === undefined && maxHostVersion === undefined
    ? undefined : { minHostVersion, maxHostVersion };
  const issue = hostVersion && hostVersionIssue(rawId, hostVersion, hostRequirements);
  if (issue) throw new Error(issue);

  const name = typeof qianjiField?.name === "string" && qianjiField.name.trim() !== ""
    ? qianjiField.name.trim()
    : typeof dshField?.name === "string" && dshField.name.trim() !== ""
      ? dshField.name.trim()
      : typeof pkg.name === "string" && pkg.name.trim() !== ""
        ? pkg.name.trim()
        : rawId;

  const version = typeof pkg.version === "string" && pkg.version.trim() !== "" ? pkg.version.trim() : "0.0.0";
  const description = typeof qianjiField?.description === "string"
    ? qianjiField.description
    : typeof pkg.description === "string"
      ? pkg.description
      : undefined;

  const dshCompat = isDshEcosystemPackage(pkg);

  // Resolve host entry. DSH community packages without a `pid.host` declaration
  // run in client-compat mode so DSH-private host services are never required.
  let hostEntry: string | undefined;
  if (qianjiField?.host === false) {
    hostEntry = undefined;
  } else if (typeof qianjiField?.host === "string") {
    hostEntry = resolveInsideDir(rootDir, qianjiField.host);
    if (hostEntry === undefined) throw new Error(`Plugin "${rawId}" host entry not found: ${qianjiField.host}`);
  } else if (!dshCompat) {
    const exportedRoot = exportsField !== undefined
      ? extractExportTarget(exportsField["."])
      : typeof pkg.exports === "string"
        ? pkg.exports
        : undefined;
    const declaredHost = exportedRoot
      ?? (typeof pkg.module === "string" ? pkg.module : undefined)
      ?? (typeof pkg.main === "string" ? pkg.main : undefined);
    if (declaredHost !== undefined) {
      hostEntry = resolveInsideDir(rootDir, declaredHost);
    } else {
      for (const candidate of HOST_CANDIDATES) {
        const resolved = resolveInsideDir(rootDir, candidate);
        if (resolved !== undefined) {
          hostEntry = resolved;
          break;
        }
      }
    }
  }

  // Resolve client entry (`pid.client`, `dsh.client`, `exports["./client"]`, or standard filenames).
  let clientEntry: string | undefined;
  if (qianjiField?.client === false) {
    clientEntry = undefined;
  } else if (typeof qianjiField?.client === "string") {
    clientEntry = resolveInsideDir(rootDir, qianjiField.client);
    if (clientEntry === undefined) throw new Error(`Plugin "${rawId}" client entry not found: ${qianjiField.client}`);
  } else {
    const dshClientSpec = typeof dshField?.client === "string"
      ? dshField.client
      : isRecord(dshField?.client) && typeof dshField.client.entry === "string"
        ? dshField.client.entry
        : undefined;
    const exportedClient = exportsField !== undefined ? extractExportTarget(exportsField["./client"]) : undefined;
    const declaredClient = exportedClient ?? dshClientSpec;
    if (declaredClient !== undefined) {
      // `dsh.client: "./client"` may refer to `exports["./client"]` or a file path.
      const viaExport = declaredClient === "./client" && exportedClient !== undefined ? exportedClient : declaredClient;
      clientEntry = resolveInsideDir(rootDir, viaExport)
        ?? resolveInsideDir(rootDir, `${viaExport}.js`)
        ?? resolveInsideDir(rootDir, `${viaExport}.tsx`)
        ?? resolveInsideDir(rootDir, `${viaExport}.ts`)
        ?? resolveInsideDir(rootDir, join(viaExport, "index.js"))
        ?? resolveInsideDir(rootDir, join(viaExport, "index.tsx"))
        ?? resolveInsideDir(rootDir, join(viaExport, "index.ts"));
    }
    if (clientEntry === undefined) {
      for (const candidate of CLIENT_CANDIDATES) {
        const resolved = resolveInsideDir(rootDir, candidate);
        if (resolved !== undefined) {
          clientEntry = resolved;
          break;
        }
      }
    }
  }

  let skillsDir: string | undefined;
  if (qianjiField?.skills === false) {
    skillsDir = undefined;
  } else if (typeof qianjiField?.skills === "string") {
    const resolvedSkills = resolveInsideDir(rootDir, qianjiField.skills);
    if (resolvedSkills === undefined || !statSync(resolvedSkills).isDirectory()) {
      throw new Error(`Plugin "${rawId}" skills directory not found: ${qianjiField.skills}`);
    }
    skillsDir = resolvedSkills;
  } else {
    const defaultSkills = resolveInsideDir(rootDir, "skills");
    if (defaultSkills !== undefined && hasAnySkillMarkdown(defaultSkills)) {
      skillsDir = defaultSkills;
    }
  }

  if (hostEntry === undefined && clientEntry === undefined && skillsDir === undefined) {
    throw new Error(`Plugin "${rawId}" in ${rootDir} defines neither a host entry, a client entry, nor a skills directory`);
  }

  const assetsSpec = typeof qianjiField?.assets === "string" ? qianjiField.assets : "assets";
  const resolvedAssets = resolveInsideDir(rootDir, assetsSpec);
  const assetsDir = resolvedAssets !== undefined && statSync(resolvedAssets).isDirectory() ? resolvedAssets : undefined;

  const configSchema = isRecord(qianjiField?.configSchema) ? qianjiField.configSchema : undefined;
  const defaultConfig = isRecord(qianjiField?.defaultConfig) ? qianjiField.defaultConfig : undefined;
  const contributions = qianjiField?.contributes;
  const clientSlots = clientEntry && isRecord(contributions) && Array.isArray(contributions.slots)
    ? [...new Set(contributions.slots.filter((slot): slot is string => typeof slot === "string" && !!slot.trim()))] : [];
  const inject = Array.isArray(qianjiField?.inject)
    ? qianjiField.inject.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : undefined;
  const provides = Array.isArray(qianjiField?.provides)
    ? qianjiField.provides.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : undefined;
  const targets = parseManifestTargets(qianjiField?.targets);
  const bundledListing = tier === "builtin" ? readBundledListing(pkg) : undefined;
  const builtinDependencies = tier === "builtin" ? readBuiltinDependencies(rawId, qianjiField?.builtinDependencies) : undefined;
  const connectors = parseManifestConnectors(qianjiField?.connectors, name);
  const connectorProcess = parseConnectorProcess(qianjiField?.connectorProcess, hostEntry, connectors, !!clientEntry);
  if (connectorProcess && (provides?.length || targets?.some(mode => mode !== "bot"))) {
    throw new Error("进程连接器限 Bot 使用，不可提供 Host 内部服务");
  }

  return {
    id: rawId,
    ...(hostRequirements ? { hostRequirements } : {}),
    name,
    version,
    ...(description === undefined ? {} : { description }),
    tier,
    dir: rootDir,
    ...(workspace === undefined ? {} : { workspace: canonicalPath(workspace) }),
    ...(hostEntry === undefined ? {} : { hostEntry }),
    ...(clientEntry === undefined ? {} : { clientEntry }),
    ...(clientSlots.length ? { clientSlots } : {}),
    ...(bundledListing ? { bundledListing } : {}),
    ...(builtinDependencies ? { builtinDependencies } : {}),
    ...(skillsDir === undefined ? {} : { skillsDir }),
    ...(assetsDir === undefined ? {} : { assetsDir }),
    dshClientCompat: dshCompat,
    ...(configSchema === undefined ? {} : { configSchema }),
    ...(defaultConfig === undefined ? {} : { defaultConfig }),
    ...(inject === undefined || inject.length === 0 ? {} : { inject }),
    ...(provides === undefined || provides.length === 0 ? {} : { provides }),
    ...(targets === undefined ? {} : { targets }),
    ...(connectors === undefined ? {} : { connectors }),
    ...(connectorProcess ? { connectorProcess, targets: ["bot" as const], inject: ["tools", "connectors"] } : {}),
  };
}

export interface ScanPluginsResult {
  manifests: DiscoveredPluginManifest[];
  errors: Array<{ dir: string; error: string }>;
}

/** Scan all immediate child plugin directories under `pluginsRoot` (for example `<dataDir>/plugins`). */
export function scanPluginsDirectory(pluginsRoot: string, tier: PluginTier, workspace?: string): ScanPluginsResult {
  if (!existsSync(pluginsRoot)) return { manifests: [], errors: [] };
  let entries;
  try {
    entries = readdirSync(pluginsRoot, { withFileTypes: true });
  } catch {
    return { manifests: [], errors: [] };
  }
  const manifests: DiscoveredPluginManifest[] = [];
  const errors: Array<{ dir: string; error: string }> = [];

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullDir = join(pluginsRoot, entry.name);
    if (entry.name.startsWith("@") && entry.isDirectory() && !existsSync(join(fullDir, "package.json"))) {
      // Support scoped directory layout `<pluginsRoot>/@scope/<pkg>`.
      const scopedChildren = readdirSync(fullDir, { withFileTypes: true });
      for (const child of scopedChildren) {
        if (child.name.startsWith(".") || !child.isDirectory()) continue;
        const scopedDir = join(fullDir, child.name);
        try {
          manifests.push(readPluginManifest(scopedDir, tier, workspace));
        } catch (error) {
          errors.push({ dir: scopedDir, error: errorMessage(error) });
        }
      }
      continue;
    }
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    try {
      manifests.push(readPluginManifest(fullDir, tier, workspace));
    } catch (error) {
      errors.push({ dir: fullDir, error: errorMessage(error) });
    }
  }
  return { manifests, errors };
}
