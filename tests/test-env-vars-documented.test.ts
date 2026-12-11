/** An environment variable the Host or the shell reads is listed where someone setting it would look. */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

/** `env.NAME`, `process.env.NAME`, Rust's `env::var("NAME")`, and names kept in a constant or table. */
const READS = [
  /\benv(?:\.|\[")((?:QIANJI|GITHUB|GOOGLE)_[A-Z0-9_]+)/g,
  /env::var(?:_os)?\("(QIANJI_[A-Z0-9_]+)/g,
  /(?:env|_ENV)\s*[:=]\s*"(QIANJI_[A-Z0-9_]+)"/g,
];
/** Set for child processes, not read from the user's environment. */
const OUTPUT_ONLY = new Set(["QIANJI_SANDBOX"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|rs)$/.test(file) && !file.split(sep).includes("node_modules"))
    .map((file) => `${dir}/${file.split(sep).join("/")}`);
}

/** `A_{B,C}_D` in the table stands for `A_B_D` and `A_C_D`. */
function expand(name: string): string[] {
  const group = /\{([^}]+)\}/.exec(name);
  if (!group) return [name];
  return (group[1] ?? "").split(",").flatMap((part) => expand(name.replace(group[0], part)));
}

describe("environment variables", () => {
  const packageSources = readdirSync(join(root, "packages")).flatMap((name) => {
    try {
      return sourceFiles(`packages/${name}/src`);
    } catch {
      return [];
    }
  });
  const used = new Set<string>();
  for (const file of [...packageSources, ...sourceFiles("src-tauri/src")]) {
    const text = read(file);
    for (const pattern of READS) {
      for (const [, name = ""] of text.matchAll(pattern)) used.add(name);
    }
  }
  const documented = new Set(
    `${read("docs/architecture/ARCHITECTURE_MAP.md")}\n${read(".env.example")}`
      .match(/\b(?:QIANJI|GITHUB|GOOGLE)_[A-Z0-9_{},]+/g)
      ?.flatMap(expand),
  );

  it("are all documented", () => {
    expect(used.size).toBeGreaterThan(10);
    expect([...used].filter((name) => !documented.has(name) && !OUTPUT_ONLY.has(name)).sort()).toEqual([]);
  });
});
