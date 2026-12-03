/**
 * Renderer AST reachability guardrail (ADR 0025).
 *
 * Walks the TypeScript module graph starting from the renderer entrypoints
 * (`src/main.tsx` and the E2E Vite HTML entrypoint `src/dev/tauriStub.ts`)
 * using `ts.preProcessFile` + `ts.resolveModuleName`, and asserts that ZERO
 * non-ambient `.ts`/`.tsx` files under `src/` are unreachable dead code.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");
const SRC_ROOT = join(REPO_ROOT, "src");
const ENTRYPOINTS = [
  resolve(REPO_ROOT, "src/main.tsx"),
  resolve(REPO_ROOT, "src/dev/tauriStub.ts"),
];

function normalizePath(filePath: string): string {
  return resolve(filePath).replace(/\\/g, "/");
}

function collectRendererSourceFiles(dir: string): Set<string> {
  const result = new Set<string>();
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        result.add(normalizePath(fullPath));
      }
    }
  };
  walk(dir);
  return result;
}

function computeReachableSrcFiles(): { allFiles: Set<string>; reachable: Set<string> } {
  const configPath = join(REPO_ROOT, "tsconfig.json");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) {
    throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n"));
  }
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, REPO_ROOT);
  const allFiles = collectRendererSourceFiles(SRC_ROOT);
  const visited = new Set<string>();
  const queue = ENTRYPOINTS.map(normalizePath);

  const host: ts.ModuleResolutionHost = {
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    directoryExists: ts.sys.directoryExists,
    getCurrentDirectory: () => REPO_ROOT,
    getDirectories: ts.sys.getDirectories,
  };

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || visited.has(current) || !existsSync(current)) continue;
    visited.add(current);

    const source = readFileSync(current, "utf8");
    const preProcessed = ts.preProcessFile(source, true, true);
    for (const ref of preProcessed.importedFiles) {
      const resolved = ts.resolveModuleName(ref.fileName, current, parsed.options, host);
      const target = resolved.resolvedModule?.resolvedFileName;
      if (target === undefined) continue;
      const normalized = normalizePath(target);
      if (allFiles.has(normalized) && !visited.has(normalized)) {
        queue.push(normalized);
      }
    }
  }

  return { allFiles, reachable: visited };
}

describe("Renderer AST reachability guardrail", () => {
  it("keeps ZERO unreachable non-ambient .ts/.tsx files under src/ from main.tsx and tauriStub.ts", () => {
    const { allFiles, reachable } = computeReachableSrcFiles();

    const unreachable = [...allFiles]
      .filter((file) => !reachable.has(file))
      .map((file) => relative(REPO_ROOT, file).replace(/\\/g, "/"))
      .sort();

    expect(unreachable).toEqual([]);
    expect(reachable.has(normalizePath(resolve(REPO_ROOT, "src/dev/devFixtures.ts")))).toBe(true);
    expect(reachable.has(normalizePath(resolve(REPO_ROOT, "src/components/ui/index.ts")))).toBe(true);
    expect(
      reachable.has(normalizePath(resolve(REPO_ROOT, "src/builtin-plugins/bot-mode/computer-studio/index.ts"))),
    ).toBe(true);
  });
});
