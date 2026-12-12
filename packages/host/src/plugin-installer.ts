/**
 * Multi-channel plugin installer and updater (`local`, `archive`, `git`, `npm`)
 * for `<dataDir>/plugins` (ADR 0016).
 */
import { leavesDirectory } from "@qianji/kernel";
import { spawn } from "node:child_process";
import { discardPluginStage, managedPluginsRoot, makeStagingDir } from "./plugin-files.ts";
import { guardInstalledPlugin } from "./plugin-update-guard.ts";
import { installMarketPlugin } from "./plugin-market.ts";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { PluginInstallOrigin, PluginInstallParams } from "@qianji/protocol";
import { HOST_SHARED_MODULES } from "./plugin-bridge.ts";
import { readPluginManifest, type DiscoveredPluginManifest } from "./plugin-manifest.ts";
import { tarCommand } from "./system-tar.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";
import { readPluginsStore } from "./plugin-store.ts";
import { checkPluginIdentity, commitPluginInstall, type PluginActivation } from "./plugin-transaction.ts";
export { removeUserPluginFiles } from "./plugin-transaction.ts";

export interface InstalledPluginRecord {
  manifest: DiscoveredPluginManifest;
  origin: PluginInstallOrigin;
  watch: boolean;
}

export { managedPluginDirName, managedPluginsRoot } from "./plugin-files.ts";

export function validateArchiveEntries(entriesOutput: string): void {
  const lines = entriesOutput.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) throw new Error("Archive is empty");
  for (const rawEntry of lines) {
    const normalized = rawEntry.replace(/\\/g, "/");
    if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized) || normalized.includes("\0")) {
      throw new Error(`Unsafe archive entry path: ${rawEntry}`);
    }
    const segments = normalized.split("/");
    if (segments.some((segment) => segment === "..")) {
      throw new Error(`Path traversal detected in archive entry: ${rawEntry}`);
    }
  }
}

function assertNoEscapingLinks(rootDir: string, currentDir: string = rootDir): void {
  const canonicalRoot = canonicalPath(rootDir);
  for (const item of readdirSync(currentDir)) {
    const full = join(currentDir, item);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      const target = canonicalPath(full);
      const rel = relative(canonicalRoot, target);
      if (leavesDirectory(rel)) {
        throw new Error(`Archive contains a symbolic link escaping the plugin root: ${item}`);
      }
      continue;
    }
    if (stat.isDirectory()) {
      assertNoEscapingLinks(rootDir, full);
    }
  }
}

function unwrapSingleTopDirectory(extractDir: string): string {
  if (existsSync(join(extractDir, "package.json"))) return extractDir;
  const children = readdirSync(extractDir, { withFileTypes: true }).filter((entry) => !entry.name.startsWith("."));
  if (children.length === 1 && children[0] !== undefined && children[0].isDirectory()) {
    return join(extractDir, children[0].name);
  }
  return extractDir;
}

function resolveBunCommand(): { command: string; env: NodeJS.ProcessEnv } {
  if (typeof (process.versions as Record<string, string | undefined>).bun === "string") {
    return {
      command: process.execPath,
      env: { ...process.env, BUN_BE_BUN: "1" },
    };
  }
  // Node test / dev fallback: locate the workspace's pinned bun binary.
  let cursor = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = join(cursor, "node_modules", "bun", "bin", process.platform === "win32" ? "bun.exe" : "bun");
    if (existsSync(candidate)) {
      return { command: candidate, env: { ...process.env } };
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return { command: process.platform === "win32" ? "bun.exe" : "bun", env: { ...process.env } };
}

export function runChecked(command: string, args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; label: string }): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const child = spawn(command, [...args], { cwd: options.cwd, env: options.env ?? process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err !== undefined) reject(err);
      else resolvePromise(stdout);
    };
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 120_000);
    child.stdout.setEncoding("utf8").on("data", (c: string) => { stdout += c; });
    child.stderr.setEncoding("utf8").on("data", (c: string) => { stderr += c; });
    child.on("error", (err) => finish(new Error(`${options.label} failed: ${err.message}`)));
    child.on("close", (code) => {
      if (timedOut) return finish(new Error(`${options.label} timed out after 120000ms`));
      if (code !== 0) {
        const detail = (stderr || stdout).trim();
        return finish(new Error(`${options.label} exited with code ${code ?? "null"}${detail !== "" ? `: ${detail}` : ""}`));
      }
      finish();
    });
  });
}

export async function installExternalDependenciesIfNeeded(pluginDir: string): Promise<void> {
  const pkgPath = join(pluginDir, "package.json");
  if (!existsSync(pkgPath) || existsSync(join(pluginDir, "node_modules"))) return;
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as Record<string, unknown>;
  } catch {
    return;
  }
  const rawDeps = pkg.dependencies;
  if (typeof rawDeps !== "object" || rawDeps === null || Array.isArray(rawDeps)) return;
  const externalDeps = Object.keys(rawDeps).filter((dep) => !(dep in HOST_SHARED_MODULES) && !dep.startsWith("@deepseek-ai/dsh-"));
  if (externalDeps.length === 0) return;

  const bun = resolveBunCommand();
  await runChecked(bun.command, ["install", "--production", "--ignore-scripts"], {
    cwd: pluginDir,
    env: bun.env,
    label: "bun install",
  });
}

export function parseGitSpec(spec: string): { url: string; ref?: string } {
  const trimmed = spec.trim();
  const githubMatch = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:#(.+))?$/.exec(trimmed);
  if (githubMatch !== null && githubMatch[1] !== undefined) {
    return {
      url: `https://github.com/${githubMatch[1]}.git`,
      ...(githubMatch[2] !== undefined && githubMatch[2] !== "" ? { ref: githubMatch[2] } : {}),
    };
  }
  const cleaned = trimmed.startsWith("git+") ? trimmed.slice("git+".length) : trimmed;
  const hashIndex = cleaned.indexOf("#");
  if (hashIndex >= 0 && !existsSync(cleaned)) {
    const url = cleaned.slice(0, hashIndex);
    const ref = cleaned.slice(hashIndex + 1);
    return { url, ...(ref !== "" ? { ref } : {}) };
  }
  return { url: cleaned };
}

async function stageArchive(staging: string, archivePath: string) {
  if (!existsSync(archivePath)) throw new Error(`Archive file does not exist: ${archivePath}`);
  const extractRoot = join(staging, "extracted");
  mkdirSync(extractRoot, { recursive: true });
  const listing = await runChecked(tarCommand(), ["-tf", archivePath], { label: "tar list" });
  validateArchiveEntries(listing);
  await runChecked(tarCommand(), ["-xf", archivePath, "-C", extractRoot], { label: "tar extract" });
  assertNoEscapingLinks(extractRoot);
  return unwrapSingleTopDirectory(extractRoot);
}

async function stageGitCheckout(staging: string, spec: string, current?: string) {
  const cloneDir = join(staging, "repo");
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (current && existsSync(join(current, ".git"))) {
    if (!lstatSync(current).isDirectory() || !lstatSync(join(current, ".git")).isDirectory()) {
      throw new Error("Git 插件目录不是独立的托管仓库");
    }
    // Keep the live HEAD, dependency tree and local files intact if merge, validation or activation fails.
    cpSync(current, cloneDir, { recursive: true, verbatimSymlinks: true });
    const git = (...args: string[]) => runChecked("git", ["-C", cloneDir, ...args], { env, label: "git pull" });
    await git("fetch");
    const revision = (await git("rev-parse", "--verify", "@{upstream}^{commit}")).trim();
    await git("merge", "--ff-only", revision);
  } else {
    const { url, ref } = parseGitSpec(spec);
    const args = ["clone", "--depth", "1", ...(ref !== undefined ? ["--branch", ref] : []), "--", url, cloneDir];
    await runChecked("git", args, { env, label: "git clone" });
  }
  return cloneDir;
}

export async function stageNpmPlugin(staging: string, trimmed: string, expectedPackage?: string) {
  const wrapperDir = join(staging, "wrapper");
  mkdirSync(wrapperDir, { recursive: true });
  writeFileSync(join(wrapperDir, "package.json"), `${JSON.stringify({ name: "qianji-plugin-stage", private: true }, null, 2)}\n`, "utf8");

  const bun = resolveBunCommand();
  await runChecked(bun.command, ["add", "--ignore-scripts", ...(expectedPackage ? ["--registry", "https://registry.npmjs.org"] : []), trimmed], {
    cwd: wrapperDir,
    env: bun.env,
    label: `bun add ${trimmed}`,
  });

  const wrapperPkg = JSON.parse(readFileSync(join(wrapperDir, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  const installedNames = Object.keys(wrapperPkg.dependencies ?? {});
  const pkgName = installedNames[0];
  if (pkgName === undefined) {
    throw new Error(`Could not determine installed package name for "${trimmed}"`);
  }
  if (expectedPackage && pkgName !== expectedPackage) throw new Error("安装的 npm 包与所选包不一致");
  const installedPkgDir = join(wrapperDir, "node_modules", ...pkgName.split("/"));
  if (!existsSync(installedPkgDir)) {
    throw new Error(`Installed package directory missing: ${installedPkgDir}`);
  }

  const assembledDir = join(staging, "assembled");
  cpSync(installedPkgDir, assembledDir, { recursive: true, dereference: true });

  // Carry over transitive dependencies installed beside the target package.
  const wrapperNodeModules = join(wrapperDir, "node_modules");
  const targetNodeModules = join(assembledDir, "node_modules");
  mkdirSync(targetNodeModules, { recursive: true });
  for (const entry of readdirSync(wrapperNodeModules, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.name === pkgName) continue;
    if (pkgName.startsWith("@") && entry.name === pkgName.split("/")[0]) {
      const scopeSrc = join(wrapperNodeModules, entry.name);
      const scopeDst = join(targetNodeModules, entry.name);
      mkdirSync(scopeDst, { recursive: true });
      for (const scoped of readdirSync(scopeSrc)) {
        if (`${entry.name}/${scoped}` === pkgName) continue;
        cpSync(join(scopeSrc, scoped), join(scopeDst, scoped), { recursive: true, dereference: true });
      }
      continue;
    }
    cpSync(join(wrapperNodeModules, entry.name), join(targetNodeModules, entry.name), { recursive: true, dereference: true });
  }
  return assembledDir;
}

interface UpdateSource {
  id: string;
  origin: PluginInstallOrigin;
}

async function prepareInstall(
  dataDir: string, params: PluginInstallParams, hostVersion?: string, activate?: PluginActivation, update?: UpdateSource,
): Promise<InstalledPluginRecord> {
  const { channel } = params;
  const link = channel === "local" && params.link !== false;
  const current = update && !link ? guardInstalledPlugin(dataDir, update.id) : undefined;
  const staging = link ? undefined : makeStagingDir(dataDir);
  try {
    let spec = params.spec;
    let source: string;
    let expected = update?.id;
    if (!staging || channel === "local") {
      spec = canonicalPath(spec);
      const local = readPluginManifest(spec, "user", undefined, hostVersion);
      checkPluginIdentity(local.id, expected);
      expected = local.id;
      const root = pathComparisonKey(managedPluginsRoot(dataDir));
      const sourceKey = pathComparisonKey(spec);
      if (sourceKey === root || sourceKey.startsWith(root + "/")) {
        throw new Error("不能把托管安装目录作为本地来源");
      }
      source = spec;
      if (staging) {
        // A package without package.json inherits its directory name.
        source = join(staging, basename(spec));
        cpSync(spec, source, { recursive: true, filter: path => relative(spec, path) !== ".git" });
      }
    } else if (channel === "git") {
      source = await stageGitCheckout(staging, spec, current?.directory);
    } else if (channel === "archive") {
      spec = resolve(spec);
      source = await stageArchive(staging, spec);
    } else if (channel === "npm") {
      spec = spec.trim();
      if (!spec) throw new Error("npm package specifier is required");
      source = await stageNpmPlugin(staging, spec);
    } else throw new Error("未知插件安装来源");
    const manifest = readPluginManifest(source, "user", undefined, hostVersion);
    checkPluginIdentity(manifest.id, expected);
    if (channel === "archive" || channel === "git") await installExternalDependenciesIfNeeded(source);
    const now = new Date().toISOString();
    const origin: PluginInstallOrigin = update
      ? { ...update.origin, updatedAt: now }
      : { channel, spec, installedAt: now };
    current?.check();
    return await commitPluginInstall(dataDir, manifest.id, {
      source, link, origin, watch: params.watch ?? link, hostVersion,
      expectedVersion: manifest.version, expectedOrigin: update?.origin,
    }, activate);
  } finally {
    if (staging) discardPluginStage(staging);
  }
}

export function installPlugin(
  dataDir: string, params: PluginInstallParams, hostVersion?: string, activate?: PluginActivation,
): Promise<InstalledPluginRecord> {
  return prepareInstall(dataDir, params, hostVersion, activate);
}

export async function updateInstalledPlugin(
  dataDir: string, id: string, hostVersion?: string, activate?: PluginActivation,
): Promise<InstalledPluginRecord> {
  const store = readPluginsStore(dataDir);
  if (store.readError) throw new Error(store.readError);
  const patch = store.plugins[id];
  const origin = patch?.origin;
  if (!origin) throw new Error(`Plugin "${id}" has no recorded installation source to update from`);
  if (origin.channel === "market") {
    if (origin.sourceId) throw new Error("请在插件市场确认在线版本后再更新");
    return installMarketPlugin(dataDir, id, undefined, [], undefined, activate);
  }
  const link = origin.channel === "local" && patch.linkedDir !== undefined;
  return prepareInstall(dataDir, {
    channel: origin.channel, spec: link ? patch.linkedDir ?? origin.spec : origin.spec, link, watch: patch.watch,
  }, hostVersion, activate, { id, origin });
}
