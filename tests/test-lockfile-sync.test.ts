/** `package-lock.json` records each workspace's dependencies; a stale entry breaks reproducible installs. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const readJson = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));

describe("package-lock.json", () => {
  it("matches the dependencies declared by every package", () => {
    const locked = readJson("package-lock.json").packages as Record<string, { dependencies?: Record<string, string> }>;
    const names = readdirSync(join(root, "packages")).filter((name) =>
      existsSync(join(root, "packages", name, "package.json")),
    );
    for (const name of names) {
      const declared = readJson(`packages/${name}/package.json`).dependencies ?? {};
      expect(locked[`packages/${name}`]?.dependencies ?? {}, `packages/${name}: run npm install --package-lock-only`).toEqual(declared);
    }
  });
});
