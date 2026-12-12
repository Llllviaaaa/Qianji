import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type * as ts from "typescript";

export type Compiler = typeof ts;
export type Engine = { ts: Compiler; libDir: string };

/** Only the installed plugin or Qianji's own source checkout can supply executable code. */
export function loadEngine(pluginDir: string): Engine {
  const root = resolve(pluginDir, "../..");
  let libDir = join(pluginDir, "vendor");
  if (!existsSync(join(libDir, "typescript.js")) &&
      pluginDir === join(root, "plugins", "code-insights") &&
      existsSync(join(root, "packages", "host", "src", "plugin-bridge.ts")) &&
      JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name === "qianji") {
    libDir = join(root, "node_modules", "typescript", "lib");
  }
  try {
    const compiler = join(libDir, "typescript.js");
    if (!existsSync(compiler)) throw new Error();
    const ts = createRequire(join(pluginDir, "host.ts"))(compiler) as Compiler;
    if (typeof ts.createLanguageService !== "function") throw new Error();
    return { ts, libDir };
  } catch {
    throw new Error("千机缺少 TypeScript 语言服务，请修复插件安装或在千机开发仓库安装依赖。");
  }
}

const languages = /\.[cm]?[jt]sx?$/i;
const ignored = new Set(["node_modules", "dist", "build", "out", "target", "coverage", "vendor", "__generated__"]);
const configNames = new Set(["tsconfig.json", "jsconfig.json"]);
const key = (p: string) => process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p);
export const localPath = (root: string, p: string) => relative(root, p).replaceAll("\\", "/");

export function inside(root: string, p: string): boolean {
  const rel = relative(root, p);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

export interface Source {
  path: string;
  text: string;
  hash: string;
}

export function readSource(root: string, path: string): Source {
  const st = lstatSync(path);
  if (!st.isFile() || st.nlink !== 1 || !inside(root, path) || key(realpathSync(path)) !== key(path)) {
    throw new Error("只支持工作区内的普通文件，已跳过链接文件。");
  }
  if (st.size > 1024 * 1024) throw new Error("源码文件超过 1 MiB，无法安全分析 " + localPath(root, path));
  const bytes = readFileSync(path);
  const text = bytes.toString("utf8");
  if (text.includes("\0") || !Buffer.from(text).equals(bytes)) throw new Error("仅支持 UTF-8 源码 " + localPath(root, path));
  return { path, text: text.replace(/^\uFEFF/, ""), hash: createHash("sha256").update(bytes).digest("hex") };
}

/** Snapshot regular workspace sources, never follow links or read package executables. */
export function captureSourceProject(cwd: string, signal: AbortSignal) {
  const root = realpathSync(cwd);
  const sources = new Map<string, Source>();
  const directories = new Set<string>();
  const hash = createHash("sha256");
  let bytes = 0, entries = 0;
  function visit(dir: string) {
    directories.add(key(dir));
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      signal.throwIfAborted();
      if (++entries > 50000) throw new Error("目录较大，请在子项目内发起符号查询。");
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory() && !ignored.has(entry.name.toLowerCase())) {
        if (key(realpathSync(path)) === key(path)) visit(path);
      } else if (entry.isFile() && (languages.test(entry.name) || configNames.has(entry.name))) {
        const source = readSource(root, path);
        bytes += Buffer.byteLength(source.text);
        if (sources.size >= 4096 || bytes > 32 * 1024 * 1024) {
          throw new Error("源码范围超过 4096 个文件或 32 MiB，请在子项目内发起符号查询。");
        }
        hash.update(path).update("\0").update(source.hash);
        sources.set(key(path), source);
      }
    }
  }
  visit(root);
  return { root, sources, directories, version: hash.digest("hex"), get: (path: string) => sources.get(key(path)) };
}

export type Project = ReturnType<typeof captureSourceProject>;

function optionsFor(ts: Compiler, project: Project, file: string): ts.CompilerOptions {
  let config: ts.CompilerOptions = {};
  for (let dir = dirname(file); inside(project.root, dir); dir = dirname(dir)) {
    const source = project.get(join(dir, "tsconfig.json")) ?? project.get(join(dir, "jsconfig.json"));
    if (source) {
      // Ignore plugins, references and extends. No tsserver plugins or user code are executed.
      const options = ts.parseConfigFileTextToJson(source.path, source.text).config?.compilerOptions ?? {};
      const { baseUrl, paths, jsx, strict, moduleResolution, module } = options;
      config = ts.convertCompilerOptionsFromJson({ baseUrl, paths, jsx, strict, moduleResolution, module }, dir).options;
      if (config.paths && !config.baseUrl) config.baseUrl = dir;
      break;
    }
    if (dir === project.root) break;
  }
  return {
    ...config,
    target: ts.ScriptTarget.ESNext, module: config.module ?? ts.ModuleKind.ESNext,
    moduleResolution: config.moduleResolution ?? ts.ModuleResolutionKind.Bundler,
    jsx: config.jsx ?? ts.JsxEmit.Preserve, types: [], allowJs: true, noEmit: true, skipLibCheck: true,
  };
}

export function openLanguageService(engine: Engine, project: Project, file: string) {
  const { ts, libDir } = engine;
  const options = optionsFor(ts, project, file);
  const read = (path: string) => {
    const source = project.get(path);
    if (source) return source.text;
    // Only trusted TypeScript declarations may live outside the workspace.
    if (key(dirname(path)) === key(libDir) && /^lib(?:\.[a-z0-9.-]+)?\.d\.ts$/i.test(basename(path))) {
      return existsSync(path) ? readFileSync(path, "utf8") : undefined;
    }
    return undefined;
  };
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...project.sources.values()].map((s) => s.path).filter((p) => languages.test(p)),
    getScriptVersion: (path) => project.get(path)?.hash ?? "lib",
    getScriptSnapshot: (path) => {
      const text = read(path);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => project.root,
    getDefaultLibFileName: (opts) => join(libDir, ts.getDefaultLibFileName(opts)),
    fileExists: (path) => read(path) !== undefined,
    readFile: read,
    directoryExists: (path) => project.directories.has(key(path)) || key(path) === key(libDir),
    useCaseSensitiveFileNames: () => process.platform !== "win32",
    getDirectories: () => [],
    readDirectory: () => [],
  };
  return ts.createLanguageService(host);
}
