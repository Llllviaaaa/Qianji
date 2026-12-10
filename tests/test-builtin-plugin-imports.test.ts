/**
 * A helper that a built-in plugin and the host UI both need lives in the plugin, because the
 * plugin may not import host code (ADR 0023). Only the host UI may import it from there: kernel
 * services, stores and libraries must not depend on any plugin (ADR 0026).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "..");
const MAY_IMPORT_PLUGINS = ["src/components/", "src/kernel/primitives/", "src/kernel/runtime/registerDefaultBuiltinPlugins.ts"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const importers = sourceFiles(join(repoRoot, "src"))
  .map((file) => ({ file: relative(repoRoot, file).replaceAll("\\", "/"), text: readFileSync(file, "utf8") }))
  .filter(({ file }) => !file.startsWith("src/builtin-plugins/"))
  .filter(({ text }) => /(?:from\s+|import\s*\(\s*)["'][^"']*builtin-plugins\//.test(text))
  .map(({ file }) => file);

describe("imports of built-in plugin modules", () => {
  it("are found by this scan", () => {
    expect(importers).toContain("src/kernel/runtime/registerDefaultBuiltinPlugins.ts");
  });

  it("come only from the host UI and the plugin registry", () => {
    expect(importers.filter((file) => !MAY_IMPORT_PLUGINS.some((allowed) => file.startsWith(allowed)))).toEqual([]);
  });
});
