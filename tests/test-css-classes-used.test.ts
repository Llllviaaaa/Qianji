/**
 * Every class a stylesheet under src/ styles must be one some source can put on
 * an element. Without this, deleting a component leaves its rules behind.
 *
 * A class counts as producible when its name appears in the sources, or the
 * sources build it from a fixed start or end (`tone-${x}`, `${x}__icon`).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");

/** Class names that libraries generate at run time. */
const FROM_LIBRARIES = /^(hljs|cm-|xterm|katex|mermaid|language[-_]|ͼ|token|function_|class_|inherited__|contains-task-list|task-list|footnote|math)/;

function files(path: string, extension: RegExp): string[] {
  if (!statSync(path).isDirectory()) return extension.test(path) ? [path] : [];
  return readdirSync(path)
    .filter((name) => name !== "node_modules" && name !== "dist")
    .flatMap((name) => files(join(path, name), extension));
}

const sources = ["src", "packages", "plugins", "index.html"]
  .flatMap((entry) => files(join(REPO_ROOT, entry), /\.([cm]?[jt]sx?|html|json)$/))
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

const words = new Set(sources.match(/[A-Za-z_][A-Za-z0-9_-]*/g));
const starts = [...new Set([...sources.matchAll(/([A-Za-z_][A-Za-z0-9_-]*[-_])(?=\$\{|["'`]\s*\+)/g)].map((m) => m[1] ?? ""))];
const ends = [...new Set([...sources.matchAll(/\}([-_]+[A-Za-z0-9_-]+)/g)].map((m) => m[1] ?? ""))];

/** Built from a single letter, too short a start to recognise: DiffInlineComments renders `p${priority}`. */
const PRIORITY_CLASS = /^p[0-3]$/;

const producible = (name: string) =>
  words.has(name) ||
  PRIORITY_CLASS.test(name) ||
  FROM_LIBRARIES.test(name) ||
  starts.some((start) => name.startsWith(start)) ||
  ends.some((end) => name.endsWith(end));

/** Class names a selector needs: not those inside `[...]`, `:not()`, `:is()` and the like. */
function requiredClasses(css: string): string[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  return code.split("{").slice(0, -1).flatMap((chunk) => {
    let selector = chunk.slice(Math.max(chunk.lastIndexOf(";"), chunk.lastIndexOf("}")) + 1).trim();
    if (selector.startsWith("@")) return [];
    selector = selector.replace(/\[[^\]]*\]/g, "");
    for (let previous = ""; previous !== selector; ) {
      previous = selector;
      selector = selector.replace(/:(not|has|is|where)\([^()]*\)/g, "");
    }
    return [...selector.matchAll(/\.(-?[_A-Za-z][_A-Za-z0-9-]*)/g)].map((m) => m[1] ?? "");
  });
}

describe("stylesheets", () => {
  const stylesheets = files(join(REPO_ROOT, "src"), /\.css$/);

  it("style only classes that something can render", () => {
    expect(stylesheets.length).toBeGreaterThan(10);
    const unused = stylesheets.flatMap((file) =>
      [...new Set(requiredClasses(readFileSync(file, "utf8")))]
        .filter((name) => !producible(name))
        .map((name) => `${relative(REPO_ROOT, file).split(sep).join("/")}: .${name}`),
    );
    expect(unused).toEqual([]);
  });
});
