/**
 * Bun/esbuild client bundler and plugin-root import boundary enforcement for
 * dynamic plugin client entries (ADR 0016).
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { errorMessage, CLIENT_SHARED_EXTERNALS } from "@qianji/protocol";
import { buildCssModuleSnippet, isGlobalCssPath } from "./client-bundle-css.ts";
import { resolveBundlerMetafileInput } from "./plugin-manifest.ts";
import { canonicalPath, pathComparisonKey } from "./plugin-paths.ts";

interface BundlerOnResolveArgs {
  path: string;
  importer: string;
  resolveDir: string;
}

interface BundlerOnResolveResult {
  path?: string;
  external?: boolean;
  errors?: Array<{ text: string }>;
}

interface BundlerOnLoadArgs {
  path: string;
}

interface BundlerOnLoadResult {
  contents: string;
  loader: "js";
}

interface BundlerPluginBuild {
  onResolve(
    options: { filter: RegExp },
    callback: (args: BundlerOnResolveArgs) => Promise<BundlerOnResolveResult | undefined> | BundlerOnResolveResult | undefined,
  ): void;
  onLoad(
    options: { filter: RegExp },
    callback: (args: BundlerOnLoadArgs) => Promise<BundlerOnLoadResult> | BundlerOnLoadResult,
  ): void;
}

interface BundlerPlugin {
  name: string;
  setup(build: BundlerPluginBuild): void;
}

interface BunBuildOutput {
  text(): Promise<string>;
}

interface BunBuildResult {
  success: boolean;
  outputs: BunBuildOutput[];
  logs: Array<{ message?: string } | string>;
  metafile?: {
    inputs?: Record<string, unknown>;
  };
}

interface BunGlobalWithBuild {
  build(options: {
    entrypoints: string[];
    format: "cjs";
    target: "browser";
    define?: Record<string, string>;
    jsx?: {
      runtime?: "automatic" | "classic";
      development?: boolean;
    };
    external: string[];
    plugins?: BundlerPlugin[];
    metafile?: boolean;
  }): Promise<BunBuildResult>;
}

interface EsbuildModule {
  build(options: {
    entryPoints: string[];
    absWorkingDir?: string;
    bundle: boolean;
    write: false;
    format: "cjs";
    platform: "browser";
    target: string;
    jsx: "automatic";
    external: string[];
    plugins?: BundlerPlugin[];
    metafile: true;
    logLevel: "silent";
  }): Promise<{
    outputFiles: Array<{ text: string }>;
    metafile?: { inputs?: Record<string, unknown> };
  }>;
}

const TRACKABLE_SOURCE_EXT = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".cjs", ".cts", ".json", ".css",
]);

const RESOLVE_PROBE_SUFFIXES = [
  "", ".tsx", ".ts", ".jsx", ".js", ".mts", ".mjs", ".cjs", ".json", ".css",
  "/index.tsx", "/index.ts", "/index.jsx", "/index.js",
] as const;

function loadNodeEsbuild(): EsbuildModule {
  const req = createRequire(import.meta.url);
  const pkgName = "esbuild";
  return req(pkgName) as EsbuildModule;
}

function isPathInsidePluginRoot(pluginRootCanonical: string, pluginRootKey: string, candidatePath: string): boolean {
  const canonicalTarget = canonicalPath(candidatePath);
  const lexicalRel = relative(pluginRootCanonical, canonicalTarget);
  if (lexicalRel.startsWith("..") || isAbsolute(lexicalRel)) {
    return false;
  }
  const realKey = pathComparisonKey(canonicalTarget);
  return realKey === pluginRootKey || realKey.startsWith(`${pluginRootKey}/`);
}

function assertImportInsidePluginRoot(
  pluginDir: string,
  pluginRootCanonical: string,
  pluginRootKey: string,
  specifier: string,
  baseDir: string,
): void {
  const baseCanonical = canonicalPath(baseDir);
  const rawCandidate = isAbsolute(specifier)
    ? canonicalPath(specifier)
    : resolve(baseCanonical, specifier);
  const lexicalRel = relative(pluginRootCanonical, rawCandidate);
  if (lexicalRel.startsWith("..") || isAbsolute(lexicalRel)) {
    throw new Error(`Client import "${specifier}" escapes plugin directory "${pluginDir}"`);
  }
  const rawKey = pathComparisonKey(rawCandidate);
  if (rawKey !== pluginRootKey && !rawKey.startsWith(`${pluginRootKey}/`)) {
    throw new Error(`Client import "${specifier}" escapes plugin directory "${pluginDir}"`);
  }
  for (const suffix of RESOLVE_PROBE_SUFFIXES) {
    const probed = `${rawCandidate}${suffix}`;
    if (existsSync(probed) && !isPathInsidePluginRoot(pluginRootCanonical, pluginRootKey, probed)) {
      throw new Error(`Client import "${specifier}" resolves outside plugin directory "${pluginDir}"`);
    }
  }
}

export function wrapInModuleLoader(pluginId: string, cjsBody: string, sourceLabel: string): string {
  return [
    `window.__ModuleLoader__.load({ id: ${JSON.stringify(pluginId)}, factory: (require) => {`,
    "var module = { exports: {} }; var exports = module.exports;",
    cjsBody,
    "return module.exports;",
    "} });",
    `//# sourceURL=qianji-plugin://${encodeURIComponent(pluginId)}/${encodeURIComponent(sourceLabel)}`,
  ].join("\n");
}

export function looksLikeEsmSource(filePath: string, raw: string): boolean {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".ts") || lower.endsWith(".tsx") || lower.endsWith(".jsx") || lower.endsWith(".mts") || lower.endsWith(".mjs")) {
    return true;
  }
  return /^\s*(?:import\s|export\s)/m.test(raw);
}

async function scanPluginSourceFiles(dir: string, acc: Set<string>, depth = 0): Promise<void> {
  if (depth > 6) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await scanPluginSourceFiles(full, acc, depth + 1);
    } else if (entry.isFile() && TRACKABLE_SOURCE_EXT.has(extname(entry.name).toLowerCase())) {
      acc.add(resolve(full));
    }
  }
}

function isRealFilesystemInputPath(inputKey: string): boolean {
  if (/^[a-zA-Z]:[\\/]/.test(inputKey)) return true;
  return !inputKey.includes(":");
}

export async function bundleClientEntryToCjs(
  pluginId: string,
  pluginDir: string,
  entryFile: string,
): Promise<{ cjs: string; inputs: Set<string> }> {
  const pluginRootCanonical = canonicalPath(pluginDir);
  const pluginRootKey = pathComparisonKey(pluginRootCanonical);
  if (!isPathInsidePluginRoot(pluginRootCanonical, pluginRootKey, entryFile)) {
    throw new Error(`Client entry "${entryFile}" escapes plugin directory "${pluginDir}"`);
  }
  const entryCanonical = canonicalPath(entryFile);

  const externalSet = new Set<string>(CLIENT_SHARED_EXTERNALS);
  const inputs = new Set<string>([entryCanonical]);
  const boundaryAndCssPlugin: BundlerPlugin = {
    name: "qianji-client-boundary-and-css",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (externalSet.has(args.path)) {
          return { path: args.path, external: true };
        }
        if (args.path.startsWith(".") || isAbsolute(args.path)) {
          const baseDir = args.resolveDir || (args.importer ? dirname(args.importer) : pluginRootCanonical);
          assertImportInsidePluginRoot(pluginDir, pluginRootCanonical, pluginRootKey, args.path, baseDir);
        }
        return undefined;
      });
      build.onLoad({ filter: /\.css$/i }, async (args) => {
        const absPath = canonicalPath(args.path);
        if (!isPathInsidePluginRoot(pluginRootCanonical, pluginRootKey, absPath)) {
          throw new Error(`Client CSS import "${args.path}" escapes plugin directory "${pluginDir}"`);
        }
        inputs.add(absPath);
        const cssText = await readFile(absPath, "utf8");
        const relKey = relative(pluginRootCanonical, absPath).replace(/\\/g, "/") || absPath;
        return {
          contents: buildCssModuleSnippet(pluginId, relKey, cssText, isGlobalCssPath(absPath)),
          loader: "js",
        };
      });
    },
  };

  const verifyRecordedInputs = (
    metaInputs: Record<string, unknown> | undefined,
    metafileBaseDir: string,
  ) => {
    if (metaInputs === undefined) return;
    for (const inputKey of Object.keys(metaInputs)) {
      if (!isRealFilesystemInputPath(inputKey)) continue;
      const resolvedInput = resolveBundlerMetafileInput(inputKey, pluginRootCanonical, metafileBaseDir);
      if (!isPathInsidePluginRoot(pluginRootCanonical, pluginRootKey, resolvedInput)) {
        throw new Error(`Client bundle input "${inputKey}" escapes plugin directory "${pluginDir}"`);
      }
      inputs.add(resolvedInput);
    }
  };

  const bun = (globalThis as { Bun?: BunGlobalWithBuild }).Bun;
  if (bun !== undefined) {
    const bunBaseDir = process.cwd();
    const result = await bun.build({
      entrypoints: [entryCanonical],
      format: "cjs",
      target: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      jsx: { runtime: "automatic", development: false },
      external: [...CLIENT_SHARED_EXTERNALS],
      plugins: [boundaryAndCssPlugin],
      metafile: true,
    });
    if (!result.success || result.outputs[0] === undefined) {
      const details = result.logs.map((item) => (typeof item === "string" ? item : item.message ?? String(item))).join("; ");
      throw new Error(`Failed to bundle client plugin ${entryFile}${details !== "" ? `: ${details}` : ""}`);
    }
    if (result.metafile?.inputs) {
      verifyRecordedInputs(result.metafile.inputs, bunBaseDir);
    } else {
      await scanPluginSourceFiles(pluginRootCanonical, inputs);
    }
    return { cjs: await result.outputs[0].text(), inputs };
  }

  const esbuild = loadNodeEsbuild();
  let built;
  try {
    built = await esbuild.build({
      entryPoints: [entryCanonical],
      absWorkingDir: pluginRootCanonical,
      bundle: true,
      write: false,
      format: "cjs",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      external: [...CLIENT_SHARED_EXTERNALS],
      plugins: [boundaryAndCssPlugin],
      metafile: true,
      logLevel: "silent",
    });
  } catch (error) {
    const msg = errorMessage(error);
    throw new Error(`Failed to bundle client plugin ${entryFile}: ${msg}`, { cause: error });
  }
  const first = built.outputFiles[0];
  if (first === undefined) {
    throw new Error(`esbuild produced no output for ${entryFile}`);
  }
  verifyRecordedInputs(built.metafile?.inputs, pluginRootCanonical);
  return { cjs: first.text, inputs };
}
