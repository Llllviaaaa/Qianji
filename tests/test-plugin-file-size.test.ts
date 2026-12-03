/**
 * Architectural file-size guardrail for bundled plugins (`plugins/`).
 *
 * Enforces that every `.ts` and `.tsx` source file under `plugins/` stays
 * strictly within `PLUGIN_FILE_LINE_BUDGET` physical lines with zero oversized
 * exceptions, preventing bundled plugin entry points from growing back into
 * monoliths.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");
const PLUGINS_ROOT = join(REPO_ROOT, "plugins");
const PLUGIN_FILE_LINE_BUDGET = 500;

function collectPluginSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : collectPluginSourceFiles(fullPath);
    }
    return /\.tsx?$/.test(entry.name) ? [fullPath] : [];
  });
}

function countPhysicalLines(absolutePath: string): number {
  return readFileSync(absolutePath, "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/\n$/, "")
    .split("\n").length;
}

function toRepoRelative(absolutePath: string): string {
  return relative(REPO_ROOT, absolutePath).split(sep).join("/");
}

const PLUGIN_FILES = collectPluginSourceFiles(PLUGINS_ROOT).sort();

describe("bundled plugin file-size guardrail", () => {
  it("discovers TypeScript sources under plugins/", () => {
    expect(PLUGIN_FILES.length).toBeGreaterThan(0);
  });

  it(`keeps every plugins/**/*.ts(x) file within ${PLUGIN_FILE_LINE_BUDGET} physical lines`, () => {
    const violations: string[] = [];
    for (const file of PLUGIN_FILES) {
      const lines = countPhysicalLines(file);
      if (lines > PLUGIN_FILE_LINE_BUDGET) {
        violations.push(
          `${toRepoRelative(file)}: ${lines} lines, above the ${PLUGIN_FILE_LINE_BUDGET}-line budget; decompose into cohesive submodules`,
        );
      }
    }
    expect(violations).toEqual([]);
  });
});
