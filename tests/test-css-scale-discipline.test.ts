import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "vitest";

/**
 * Host stylesheets pick a step from the type and radius scales in
 * `src/styles/tokens.css`; they do not write a pixel value. Before the scales
 * the UI carried 23 pixel font sizes (11.5px, 12.5px, 13.5px ...) and 23 pixel
 * radii, so neighbouring components never quite matched. This test keeps that
 * from coming back.
 */
const REPO_ROOT = resolve(__dirname, "..");
const TOKENS_CSS = "src/styles/tokens.css";

function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules") out.push(...cssFiles(path));
    } else if (name.endsWith(".css")) {
      out.push(path);
    }
  }
  return out;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
}

interface Hit {
  readonly where: string;
  readonly text: string;
}

function scan(pattern: RegExp): Hit[] {
  const hits: Hit[] = [];
  for (const file of cssFiles(join(REPO_ROOT, "src"))) {
    const rel = relative(REPO_ROOT, file).replaceAll("\\", "/");
    if (rel === TOKENS_CSS) continue;
    const css = stripComments(readFileSync(file, "utf8"));
    for (const match of css.matchAll(pattern)) {
      const line = css.slice(0, match.index).split("\n").length;
      hits.push({ where: `${rel}:${line}`, text: match[0].trim() });
    }
  }
  return hits;
}

const tokensCss = readFileSync(join(REPO_ROOT, TOKENS_CSS), "utf8");

describe("css scale discipline", () => {
  it("writes font-size as a --qj-fs-* step, never a pixel literal", () => {
    const hits = scan(/(?<![\w-])font-size\s*:\s*\d+(?:\.\d+)?px/g);
    assert.deepEqual(
      hits,
      [],
      `use var(--qj-fs-*) from src/styles/tokens.css instead of a pixel font-size:\n${hits.map((h) => `  ${h.where}  ${h.text}`).join("\n")}`,
    );
  });

  it("writes border-radius as a --qj-radius-* step; only 1-3px (hairlines, bubble tails) stay literal", () => {
    const offenders = scan(/(?<![\w-])border-radius\s*:\s*[^;{}]+/g).filter((hit) =>
      hit.text
        .replace(/^border-radius\s*:\s*/, "")
        .split(/[\s/]+/)
        .some((part) => /^\d+(?:\.\d+)?px$/.test(part) && parseFloat(part) >= 4),
    );
    assert.deepEqual(
      offenders,
      [],
      `use var(--qj-radius-*) from src/styles/tokens.css instead of a pixel radius:\n${offenders.map((h) => `  ${h.where}  ${h.text}`).join("\n")}`,
    );
  });

  it("writes font-weight as 400, 500, 600 or 700: odd weights (445, 540, 560 ...) make neighbouring text uneven", () => {
    const offenders = scan(/(?<![\w-])font(?:-weight)?\s*:\s*(?:[a-z-]+\s+)*\d{3}(?!\d)/g).filter((hit) => {
      const weight = /(\d{3})(?!\d)/.exec(hit.text.replace(/^font(?:-weight)?\s*:\s*/, ""))?.[1];
      return weight !== undefined && ![400, 500, 600, 700].includes(Number(weight));
    });
    assert.deepEqual(
      offenders,
      [],
      `use 400, 500, 600 or 700:\n${offenders.map((h) => `  ${h.where}  ${h.text}`).join("\n")}`,
    );
  });

  it("does not add colour literals: pick a --qj-* semantic token or a --qj-gray-* / --qj-black-NN / --qj-white-NN step", () => {
    // Ratchet. 1038 literals (170 distinct greys) collapsed onto 24 grays plus black and white alpha steps.
    // What is left is chromatic (status, brand, syntax) and the legacy styles.css. Lower this when you remove some.
    const COLOUR_LITERAL_CEILING = 388;
    const literals = scan(
      /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])|(?<![\w-])(?:rgba?|hsla?)\(/g,
    );
    assert.ok(
      literals.length <= COLOUR_LITERAL_CEILING,
      `${literals.length} colour literals outside tokens.css, ceiling ${COLOUR_LITERAL_CEILING}. Use var(--qj-*) tokens; the newest are near:\n${literals
        .slice(-5)
        .map((h) => `  ${h.where}  ${h.text}`)
        .join("\n")}`,
    );
  });

  it("only references --qj-fs-* and --qj-radius-* steps that tokens.css defines", () => {
    const defined = new Set([...tokensCss.matchAll(/(--qj-(?:fs|radius)-[\w-]+)\s*:/g)].map((m) => m[1]));
    assert.ok(defined.size >= 20, "tokens.css should define the type and radius scales");
    const unknown = scan(/var\(\s*(--qj-(?:fs|radius)-[\w-]+)/g).filter((hit) => {
      const name = /var\(\s*(--qj-(?:fs|radius)-[\w-]+)/.exec(hit.text)?.[1];
      return name !== undefined && !defined.has(name);
    });
    assert.deepEqual(unknown, [], `undefined scale step:\n${unknown.map((h) => `  ${h.where}  ${h.text}`).join("\n")}`);
  });
});
