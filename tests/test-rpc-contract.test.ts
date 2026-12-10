/**
 * Every RPC method a client calls by name must be registered on the Host side. The method
 * name is a plain string, so without this a typo or a removed handler only fails at runtime.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "test" || entry.name === "dist") return [];
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const METHOD = String.raw`[a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+`;
/** `rpc.method("a.b", handler)` */
const DIRECT = new RegExp(String.raw`\.method\(\s*["'](${METHOD})["']`, "g");
/** `{ "a.b": handler }` tables, in files that register them in a loop. */
const TABLE = new RegExp(String.raw`^\s*["'](${METHOD})["']\s*:\s*(?:async\b|\(|[A-Za-z_]\w*\s*[,(=\n])`, "gm");
/** `something.call<Result>("a.b", …)`, `callHostRpc("a.b")`, `request("a.b")`. */
const CALL = new RegExp(
  String.raw`\b[\w.]*(?:[Cc]all|[Rr]equest|[Rr]pc)\w*\??\.?(?:<(?:[^<>()]|<(?:[^<>]|<[^<>]*>)*>|\([^()]*\))*>)?\(\s*["'](${METHOD})["']`,
  "g",
);

const sources = ["src", "packages", "plugins"]
  .flatMap((root) => sourceFiles(join(repoRoot, root)))
  .map((file) => ({ file: relative(repoRoot, file).replaceAll("\\", "/"), text: readFileSync(file, "utf8") }));

const registered = new Set<string>();
const called = new Map<string, string>();
for (const { file, text } of sources) {
  for (const match of text.matchAll(DIRECT)) registered.add(match[1] ?? "");
  if (text.includes(".method(")) for (const match of text.matchAll(TABLE)) registered.add(match[1] ?? "");
  for (const match of text.matchAll(CALL)) called.set(match[1] ?? "", file);
}

describe("RPC method names", () => {
  it("are all found by this scan", () => {
    // Guards the patterns themselves: if they stop matching, the check below passes vacuously.
    expect(called.size).toBeGreaterThan(130);
    expect(registered.size).toBeGreaterThan(150);
  });

  it("called by a client are registered on the Host", () => {
    const missing = [...called].filter(([method]) => !registered.has(method)).map(([method, file]) => `${method} (${file})`);
    expect(missing).toEqual([]);
  });
});
