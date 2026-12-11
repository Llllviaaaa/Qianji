/**
 * No source file imports itself through others at runtime. Type-only imports
 * are ignored. `tests/test-package-boundaries.test.ts` covers cycles between
 * packages; this covers cycles between files.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const SKIP = new Set(["node_modules", "dist", "test", "plugin-types", "bundled-plugins"]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

const files = ["src", "packages", "plugins"].flatMap((top) => sources(join(root, top)));
const known = new Set(files);

/** The renderer's `@qianji/client*` path aliases, from tsconfig.json. */
const aliases = new Map(
  Object.entries(
    ts.parseConfigFileTextToJson("tsconfig.json", readFileSync(join(root, "tsconfig.json"), "utf8")).config
      .compilerOptions.paths as Record<string, string[]>,
  ).map(([name, [target]]) => [name, resolve(root, target ?? "")]),
);

function resolveImport(from: string, specifier: string): string | undefined {
  const aliased = from.startsWith(join(root, "src") + sep) ? aliases.get(specifier) : undefined;
  if (aliased === undefined && !specifier.startsWith(".")) return undefined;
  const base = aliased ?? resolve(dirname(from), specifier);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((path) => known.has(path));
}

/** Whether the statement still imports something once types are erased. */
function isRuntimeEdge(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return false;
    const clause = node.exportClause;
    return !clause || !ts.isNamedExports(clause) || clause.elements.some((element) => !element.isTypeOnly);
  }
  const clause = node.importClause;
  if (!clause) return true;
  if (clause.isTypeOnly) return false;
  const bindings = clause.namedBindings;
  return !!clause.name || !bindings || !ts.isNamedImports(bindings) || bindings.elements.some((element) => !element.isTypeOnly);
}

function importsOf(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((node) => {
    if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier) return [];
    if (!isRuntimeEdge(node)) return [];
    const target = resolveImport(file, (node.moduleSpecifier as ts.StringLiteral).text);
    return target ? [target] : [];
  });
}

/** Strongly connected components with more than one file (Tarjan). */
function cycles(graph: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const found: string[][] = [];
  const visit = (node: string): number => {
    const own = index.size;
    index.set(node, own);
    low.set(node, own);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const reached = index.has(next) ? (stack.includes(next) ? index.get(next) : undefined) : visit(next);
      if (reached !== undefined) low.set(node, Math.min(low.get(node) ?? own, reached));
    }
    const lowest = low.get(node) ?? own;
    if (lowest === own) {
      const component = stack.splice(stack.indexOf(node));
      if (component.length > 1) found.push(component.map((file) => relative(root, file).split(sep).join("/")).sort());
    }
    return lowest;
  };
  for (const file of graph.keys()) if (!index.has(file)) visit(file);
  return found;
}

describe("source files", () => {
  it("have no runtime import cycles", () => {
    expect(cycles(new Map(files.map((file) => [file, importsOf(file)])))).toEqual([]);
  });
});
