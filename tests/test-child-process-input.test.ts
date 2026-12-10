import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { spawnGit } from "../packages/kernel/src/git-process.ts";

const repoRoot = join(import.meta.dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "test") return [];
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("input written to a child process", () => {
  it("does not become an uncaught exception when git exits without reading it", async () => {
    // Far more than a pipe buffer, so the write is still pending when git exits.
    const result = await spawnGit(process.cwd(), ["rev-parse", "--verify", "no-such-ref"], {
      input: Buffer.alloc(32 * 1024 * 1024, 97),
    });
    expect(result.ok).toBe(false);
    expect(result.code).not.toBe(0);
  });

  it("reports a git that cannot be started instead of rejecting", async () => {
    const result = await spawnGit(process.cwd(), ["status"], { env: { PATH: "" }, input: "x" });
    expect(result).toMatchObject({ ok: false });
  });

  it("is always paired with a stdin error listener", () => {
    const unguarded = ["packages", "plugins"]
      .flatMap((root) => sourceFiles(join(repoRoot, root)))
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        return /\bstdin\??\.(?:write|end)\(/.test(text) && !/\bstdin\??\.on\(\s*"error"/.test(text);
      })
      .map((file) => relative(repoRoot, file).replaceAll("\\", "/"));
    expect(unguarded).toEqual([]);
  });
});
