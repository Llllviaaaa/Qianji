/** A repository path written in a source comment has to exist, so moving a file updates its mentions. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");

/**
 * Prefixes that can only mean a path from the repository root. A bare `src/…`
 * is left alone: in a comment it is often relative to a package, or an example.
 */
const REPO_PATH =
  /(?<![\w./@-])((?:packages|tests|docs|scripts|src-tauri|src\/(?:builtin-plugins|components|kernel|store|sdk|hooks|styles))\/[\w./-]+?\.(?:tsx|ts|rs|mjs|md|css|json|yml))(?![\w-])/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(tsx?|mjs|css)$/.test(file) && !file.split(sep).includes("node_modules"))
    .map((file) => `${dir}/${file.split(sep).join("/")}`);
}

describe("paths mentioned in source comments", () => {
  it("exist", () => {
    const missing: string[] = [];
    for (const file of ["src", "packages", "plugins", "scripts"].flatMap(sourceFiles)) {
      for (const line of readFileSync(join(root, file), "utf8").split("\n")) {
        if (!/^\s*(\/\/|\/\*|\*)/.test(line)) continue;
        for (const [, path = ""] of line.matchAll(REPO_PATH)) {
          if (!existsSync(join(root, path))) missing.push(`${file}: ${path}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
