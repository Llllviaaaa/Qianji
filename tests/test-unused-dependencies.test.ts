/**
 * A package.json lists a runtime dependency only if something imports it.
 * devDependencies are not checked: most are tools and type packages that are
 * never named in an import.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "dist" ? [] : files(path);
    return /\.([cm]?[jt]sx?|css)$/.test(entry.name) ? [path] : [];
  });
}

function specifiersIn(path: string): string[] {
  const text = readFileSync(path, "utf8");
  if (path.endsWith(".css")) return [...text.matchAll(/@(?:import|plugin)\s+(?:url\()?["']([^"']+)["']/g)].map((match) => match[1] ?? "");
  return ts.preProcessFile(text, true, true).importedFiles.map((ref) => ref.fileName);
}

function unused(manifestDir: string, searched: readonly string[], alsoRead: readonly string[] = []): string[] {
  const manifest = JSON.parse(readFileSync(join(manifestDir, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
  };
  const specifiers = searched
    .flatMap((dir) => files(join(REPO_ROOT, dir)))
    .concat(alsoRead.map((file) => join(REPO_ROOT, file)))
    .flatMap(specifiersIn);
  return Object.keys(manifest.dependencies ?? {}).filter(
    (name) => !specifiers.some((specifier) => specifier === name || specifier.startsWith(`${name}/`)),
  );
}

describe("runtime dependencies", () => {
  it("are all imported somewhere, in the root package", () => {
    expect(unused(REPO_ROOT, ["src", "packages", "plugins", "scripts"], ["vite.config.ts"])).toEqual([]);
  });

  it("are all imported by the workspace package that declares them", () => {
    const dirs = readdirSync(join(REPO_ROOT, "packages"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(REPO_ROOT, "packages", entry.name, "package.json")))
      .map((entry) => `packages/${entry.name}`);
    expect(dirs.length).toBeGreaterThan(10);
    expect(dirs.flatMap((dir) => unused(join(REPO_ROOT, dir), [dir]).map((name) => `${dir}: ${name}`))).toEqual([]);
  });
});
