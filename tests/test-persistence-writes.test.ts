import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, lstatSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { saveMemory } from "../packages/memory/src/index.ts";

const repoRoot = join(import.meta.dirname, "..");

/**
 * Files that may write without `writeFileAtomic` / `writeJsonAtomic`. App state that is
 * rewritten in place does not belong here: a crash halfway through loses it.
 */
const DIRECT_WRITES: Record<string, string> = {
  "packages/browser/src/profile-lock.ts": "creates a lock file exclusively",
  "packages/host/src/bot/computer/local-exec.ts": "edits the user's files in place, as the model asked",
  "packages/host/src/crash-guard.ts": "fallback while the process is already crashing",
  "packages/host/src/diagnostics.ts": "new export file",
  "packages/host/src/plugin-installer.ts": "file in a staging directory",
  "packages/host/src/plugin-scaffold.ts": "new project files",
  "packages/host/src/sessions-rpc.ts": "export to a path the user chose",
  "packages/kernel/src/atomic-fs.ts": "the atomic writer",
  "packages/session-jsonl/src/index.ts": "creates new session logs; existing ones are only appended to",
  "packages/subagents/src/worktree.ts": "new patch file",
  "packages/tool-bash/src/index.ts": "generated file in the user's workspace",
  "packages/tool-bash/src/spill.ts": "new overflow file",
  "packages/tool-fs/src/index.ts": "edits the user's files in place, keeping their permissions and links",
  "packages/tool-output/src/index.ts": "new overflow file",
  "plugins/observability/exporter.ts": "new export file",
};

const FS_WRITE_IMPORT = /import\s*\{[^}]*\bwriteFile(?:Sync)?\b[^}]*\}\s*from\s*"node:fs(?:\/promises)?"|\bfs\.(?:promises\.)?writeFile(?:Sync)?\(/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "test") return [];
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.ts$/.test(entry.name) ? [full] : [];
  });
}

const temp = mkdtempSync(join(tmpdir(), "qianji-persist-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

describe("persisted state", () => {
  it("is written atomically unless the file is listed with a reason", () => {
    const direct = ["packages", "plugins"]
      .flatMap((root) => sourceFiles(join(repoRoot, root)))
      .filter((file) => FS_WRITE_IMPORT.test(readFileSync(file, "utf8")))
      .map((file) => relative(repoRoot, file).replaceAll("\\", "/"))
      .sort();
    expect(direct).toEqual(Object.keys(DIRECT_WRITES).sort());
  });

  it("replaces a memory file without leaving temporary files", async () => {
    const dir = mkdtempSync(join(temp, "plain-"));
    const file = join(dir, "nested", "memory.md");
    await saveMemory(file, "one\n");
    await saveMemory(file, "two\n");
    expect(readFileSync(file, "utf8")).toBe("two\n");
    expect(readdirSync(join(dir, "nested"))).toEqual(["memory.md"]);
  });

  it("writes through a memory file that is a symlink", async (context) => {
    const dir = mkdtempSync(join(temp, "link-"));
    const real = join(dir, "real.md");
    const link = join(dir, "memory.md");
    writeFileSync(real, "old\n");
    try {
      symlinkSync(real, link, "file");
    } catch {
      context.skip(); // Windows needs a privilege to create file links.
    }
    await saveMemory(link, "new\n");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe("new\n");
  });
});
