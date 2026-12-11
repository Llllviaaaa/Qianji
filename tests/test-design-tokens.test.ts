/**
 * A `--qj-*` token used without a fallback must be defined in the stylesheets;
 * otherwise the browser silently drops the declaration that uses it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.(css|tsx?)$/.test(entry.name) ? [path] : [];
  });
}

const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");

describe("design tokens", () => {
  it("are all defined when used without a fallback", () => {
    const sources = files(join(root, "src")).map((path) => [path, withoutComments(readFileSync(path, "utf8"))] as const);
    const defined = new Set(
      sources
        .filter(([path]) => path.endsWith(".css"))
        .flatMap(([, text]) => [...text.matchAll(/(--qj-[\w-]+)\s*:/g)].map((match) => match[1])),
    );
    const undefinedUses = sources.flatMap(([, text]) =>
      [...text.matchAll(/var\(\s*(--qj-[\w-]+)\s*\)/g)].map((match) => match[1]).filter((name) => !defined.has(name)),
    );
    expect([...new Set(undefinedUses)]).toEqual([]);
  });
});
