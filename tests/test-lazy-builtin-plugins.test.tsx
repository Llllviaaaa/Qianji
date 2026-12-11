/** `bot-mode` and `swarm` load their views on demand (ADR 0027). */
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { createElement, lazy } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { SlotHost, SlotRegistry } from "@qianji/client-slots";
import { loadLazyViews } from "./helpers/lazyViews";

const REPO_ROOT = resolve(__dirname, "..");

/** Every local file the entry pulls in without a dynamic `import()`. */
function staticImports(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const source = ts.createSourceFile(entry, readFileSync(entry, "utf8"), ts.ScriptTarget.Latest);
  for (const node of source.statements) {
    const typeOnly = ts.isImportDeclaration(node)
      ? node.importClause?.isTypeOnly === true
      : ts.isExportDeclaration(node) && node.isTypeOnly;
    if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || typeOnly) continue;
    const specifier = node.moduleSpecifier;
    if (specifier === undefined || !ts.isStringLiteral(specifier) || !specifier.text.startsWith(".")) continue;
    const base = resolve(dirname(entry), specifier.text);
    const target = [".ts", ".tsx", "/index.ts"].map((suffix) => base + suffix).find((path) => existsSync(path));
    if (target !== undefined) staticImports(target, seen);
  }
  return seen;
}

describe("lazy built-in plugins", () => {
  it.each(["bot-mode", "swarm"])("keeps the %s views out of the startup bundle", (plugin) => {
    const reached = [...staticImports(resolve(REPO_ROOT, "src/builtin-plugins", plugin, "index.ts"))];
    const views = reached.filter((file) => file.endsWith(".tsx")).map((file) => relative(REPO_ROOT, file));
    expect(reached.length).toBeGreaterThan(1);
    expect(views).toEqual([]);
  });

  it("shows the other entries of a slot while a lazy one is still loading", async () => {
    const registry = new SlotRegistry();
    const Late = lazy(async () => ({ default: () => <span>late entry</span> }));
    registry.register("shell.overlays", { id: "eager", pluginId: "a", order: 1, component: () => <span>eager entry</span> });
    registry.register("shell.overlays", { id: "late", pluginId: "b", order: 2, component: Late });
    const render = () =>
      renderToStaticMarkup(createElement(SlotHost, { slotKey: "shell.overlays", kind: "list", scope: "root", registry }));

    const before = render();
    expect(before).toContain("eager entry");
    expect(before).not.toContain("late entry");

    await loadLazyViews(registry, ["shell.overlays"]);
    expect(render()).toContain("late entry");
  });
});
