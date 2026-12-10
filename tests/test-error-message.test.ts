/** Thrown values are turned into text by `errorMessage` from `@qianji/protocol`, never inline. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const HOME = "packages/protocol/src/utils.ts";
const INLINE = /([\w.]+)\s+instanceof\s+Error\s*\?\s*\1\.message\s*:\s*String\(\s*\1\s*\)/;
const SKIP = new Set(["node_modules", "dist", "test", "plugin-types", "bundled-plugins"]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("error message extraction", () => {
  it("is not re-implemented inline", () => {
    const offenders = ["src", "packages", "plugins"]
      .flatMap((top) => sources(join(root, top)))
      .filter((path) => INLINE.test(readFileSync(path, "utf8")))
      .map((path) => relative(root, path).split(sep).join("/"))
      .filter((path) => path !== HOME);
    expect(offenders, "use errorMessage from @qianji/protocol").toEqual([]);
  });
});
