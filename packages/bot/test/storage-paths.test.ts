import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { migrateStorageSubdirs } from "../src/storage-paths.ts";

it("moves the active browser profile and leaves the retired desktop profile untouched", () => {
  const root = mkdtempSync(join(tmpdir(), "qianji-bot-storage-"));
  try {
    const from = join(root, "from");
    const to = join(root, "to");
    const active = "browser-profile";
    const retired = "win-pip-browser-profile";
    for (const name of [active, retired]) {
      mkdirSync(join(from, name), { recursive: true });
      writeFileSync(join(from, name, "marker"), name);
    }

    migrateStorageSubdirs(from, to);

    expect(readFileSync(join(to, active, "marker"), "utf8")).toBe(active);
    expect(existsSync(join(from, active))).toBe(false);
    expect(existsSync(join(to, retired))).toBe(false);
    expect(readFileSync(join(from, retired, "marker"), "utf8")).toBe(retired);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
