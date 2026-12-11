import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { leavesDirectory } from "@qianji/kernel";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "test") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("path containment", () => {
  it("recognises paths that climb out or switch drive", () => {
    for (const outside of ["..", "../x", "..\\x", "/etc", "D:\\other", "\\\\server\\share"]) {
      expect(leavesDirectory(outside), outside).toBe(true);
    }
    for (const inside of ["", "a", "a/b", "..cache", "..cache/x"]) {
      expect(leavesDirectory(inside), inside).toBe(false);
    }
  });

  it("is not re-implemented with a prefix test", () => {
    const handRolled = sources(join(root, "packages"))
      .filter((file) => /\.startsWith\((["`])\.\.(\/|\$\{[^}]*\})?\1\)/.test(readFileSync(file, "utf8")))
      .map((file) => relative(root, file).replaceAll("\\", "/"));
    expect(handRolled).toEqual([
      "packages/kernel/src/path-containment.ts",
      // These two judge path strings written in a prompt or a rule glob, not `path.relative` results.
      "packages/prompt-context/src/context-files.ts",
      "packages/prompt-context/src/rule-parser.ts",
      // Rewrites metafile keys, where a leading ".." selects which base to resolve against.
      "packages/host/src/plugin-manifest.ts",
    ].sort());
  });
});
