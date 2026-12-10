/**
 * Typed Cordis service access (ADR 0026).
 *
 * A service that a package declares on Cordis `Context` (`declare module
 * "@deepseek-ai/cordis" { interface Context { name: Type } }`) is already typed
 * at `ctx.get("name")`. Casting it to a hand-written structural shape
 * (`ctx.get("permissions") as { modes(...): ... }`) forks the contract: the copy
 * drifts from the real interface and hides breaking changes from the compiler.
 * Read typed services directly; extend the contract interface instead.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(__dirname, "..");

/** Files allowed to cast a typed service, with the reason. Keep this short. */
const ALLOWED_CASTS: Readonly<Record<string, string>> = {
  "packages/tool-fs/src/observation.ts#sessions":
    "Replays raw historical event shapes defensively and deliberately has no @qianji/session dependency.",
};

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

const PACKAGE_SOURCES = readdirSync(join(REPO_ROOT, "packages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((entry) => sourceFiles(join(REPO_ROOT, "packages", entry.name, "src")));
const HOST_SIDE_SOURCES = [...PACKAGE_SOURCES, ...sourceFiles(join(REPO_ROOT, "plugins"))];

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
}

function rel(path: string): string {
  return relative(REPO_ROOT, path).split(sep).join("/");
}

/** Every `Context` property declared through `declare module "@deepseek-ai/cordis"` under packages/. */
function typedServiceNames(): Set<string> {
  const names = new Set<string>();
  for (const file of PACKAGE_SOURCES) {
    const source = parse(file);
    const visit = (node: ts.Node): void => {
      if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name) && node.name.text === "@deepseek-ai/cordis") {
        node.body?.forEachChild((member) => {
          if (!ts.isInterfaceDeclaration(member) || member.name.text !== "Context") return;
          for (const property of member.members) {
            if (ts.isPropertySignature(property) && property.name !== undefined && ts.isIdentifier(property.name)) {
              names.add(property.name.text);
            }
          }
        });
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return names;
}

describe("typed Cordis service access", () => {
  const services = typedServiceNames();

  it("finds the core service declarations", () => {
    for (const name of ["sessions", "tools", "agents", "ui", "permissions", "rpc"]) {
      expect(services.has(name), name).toBe(true);
    }
  });

  it("never casts a typed service to a structural shape", () => {
    const violations: string[] = [];
    const used = new Set<string>();
    for (const file of HOST_SIDE_SOURCES) {
      const source = parse(file);
      const visit = (node: ts.Node): void => {
        if (ts.isAsExpression(node)) {
          let inner: ts.Expression = node.expression;
          while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
          if (
            ts.isCallExpression(inner)
            && ts.isPropertyAccessExpression(inner.expression)
            && inner.expression.name.text === "get"
            && inner.arguments.length >= 1
          ) {
            const first = inner.arguments[0];
            if (first !== undefined && ts.isStringLiteral(first) && services.has(first.text)) {
              const key = `${rel(file)}#${first.text}`;
              if (Object.hasOwn(ALLOWED_CASTS, key)) {
                used.add(key);
              } else {
                const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
                violations.push(`${rel(file)}:${line} casts typed service "${first.text}"; use ctx.get("${first.text}") as declared`);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(violations).toEqual([]);
    expect(Object.keys(ALLOWED_CASTS).filter((key) => !used.has(key))).toEqual([]);
  });
});
