/**
 * Architectural hygiene guardrails for the Tauri desktop shell (src-tauri/src/).
 *
 * Enforces:
 * 1. Zero `use crate::*;` glob-prelude imports across `src-tauri/src/**\/*.rs`.
 * 2. Zero blanket glob re-imports in the crate root `src-tauri/src/lib.rs`
 *    outside `#[cfg(test)]` modules.
 * 3. Every `.rs` source file under `src-tauri/src/` stays within the physical
 *    line budget with zero oversized exceptions.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");
const RUST_SRC_ROOT = join(REPO_ROOT, "src-tauri", "src");
const RUST_FILE_LINE_BUDGET = 600;

function collectRustFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) return collectRustFiles(fullPath);
    return entry.name.endsWith(".rs") ? [fullPath] : [];
  });
}

function countPhysicalLines(absolutePath: string): number {
  return readFileSync(absolutePath, "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/\n$/, "")
    .split("\n").length;
}

function stripBlockComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "));
}

function toRepoRelative(absolutePath: string): string {
  return relative(REPO_ROOT, absolutePath).split(sep).join("/");
}

const RUST_FILES = collectRustFiles(RUST_SRC_ROOT).sort();

describe("Rust desktop shell hygiene guardrails", () => {
  it("discovers Rust sources under src-tauri/src/", () => {
    expect(RUST_FILES.length).toBeGreaterThan(0);
  });

  it("forbids `use crate::*;` glob-prelude imports in all src-tauri/src/**/*.rs files", () => {
    const violations: string[] = [];
    const crateGlobPattern = /\buse\s+crate::(?:\*|\{[^}]*\*[^}]*\})\s*;/;

    for (const file of RUST_FILES) {
      const cleaned = stripBlockComments(readFileSync(file, "utf8"));
      const lines = cleaned.replace(/\r\n/g, "\n").split("\n");
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        const codeOnly = line.replace(/\/\/.*$/, "");
        if (crateGlobPattern.test(codeOnly)) {
          violations.push(`${toRepoRelative(file)}:${index + 1}: ${line.trim()}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("forbids crate-root glob imports in src-tauri/src/lib.rs outside #[cfg(test)]", () => {
    const libPath = join(RUST_SRC_ROOT, "lib.rs");
    const cleaned = stripBlockComments(readFileSync(libPath, "utf8"));
    const beforeTests = cleaned.split(/#\[cfg\(test\)\]/)[0] ?? cleaned;
    const globUsePattern = /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+[^;]*::(?:\*|\{[^}]*\*[^}]*\})\s*;/;
    const violations: string[] = [];

    const lines = beforeTests.replace(/\r\n/g, "\n").split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      const codeOnly = line.replace(/\/\/.*$/, "");
      if (globUsePattern.test(codeOnly)) {
        violations.push(`src-tauri/src/lib.rs:${index + 1}: ${line.trim()}`);
      }
    }

    expect(violations).toEqual([]);
  });

  it(`keeps every src-tauri/src/**/*.rs file within ${RUST_FILE_LINE_BUDGET} physical lines`, () => {
    const violations: string[] = [];
    for (const file of RUST_FILES) {
      const lines = countPhysicalLines(file);
      if (lines > RUST_FILE_LINE_BUDGET) {
        violations.push(
          `${toRepoRelative(file)}: ${lines} lines, above the ${RUST_FILE_LINE_BUDGET}-line budget; decompose into cohesive submodules`,
        );
      }
    }
    expect(violations).toEqual([]);
  });
});
