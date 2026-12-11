/**
 * `@qianji/protocol` is the one definition of the data it describes. No other
 * module declares an object type (3+ members) or a string union (3+ values)
 * identical to a named type protocol exports; import or alias it instead.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { AGENT_MODES, BOT_ACTION_KINDS, FREQUENCIES, PERMISSION_MODES, UNATTENDED_PERMISSIONS } from "@qianji/protocol";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const PROTOCOL = "packages/protocol/";
const SKIP = new Set(["node_modules", "dist", "test", "plugin-types", "bundled-plugins"]);

/** `Name @ file` of look-alikes that are a different concept, with the reason. */
const DIFFERENT_CONCEPTS: Readonly<Record<string, string>> = {
  "AppearanceScope @ src/lib/appearanceCatalog.ts": "Where a theme was loaded from; skill scopes only happen to use the same words.",
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

interface Declaration {
  readonly shape: string;
  readonly name: string;
  readonly file: string;
}

function declarations(path: string): Declaration[] {
  const file = relative(root, path).split(sep).join("/");
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const normalize = (node: ts.Node) =>
    node
      .getText(source)
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
      .replace(/\breadonly\s+/g, "")
      .replace(/[\s;,]+/g, "");
  const found: Declaration[] = [];
  const addMembers = (name: string, members: ts.NodeArray<ts.TypeElement>) => {
    if (members.length >= 3) found.push({ shape: `{${members.map(normalize).sort().join("|")}}`, name, file });
  };
  const visit = (node: ts.Node) => {
    if (ts.isInterfaceDeclaration(node) && !node.heritageClauses) addMembers(node.name.text, node.members);
    if (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)) addMembers(node.name.text, node.type.members);
    // Protocol's `const LIST: readonly Name[] = [...]` spells out a vocabulary too,
    // including one whose type is derived (`Exclude<...>`) rather than written as a union.
    if (
      file.startsWith(PROTOCOL)
      && ts.isVariableDeclaration(node)
      && node.type
      && ts.isTypeOperatorNode(node.type)
      && ts.isArrayTypeNode(node.type.type)
      && node.initializer
      && ts.isArrayLiteralExpression(node.initializer)
      && node.initializer.elements.length >= 3
      && node.initializer.elements.every(ts.isStringLiteral)
    ) {
      const values = node.initializer.elements.map((element) => (element as ts.StringLiteral).text);
      found.push({ shape: values.sort().join("|"), name: node.type.type.elementType.getText(source), file });
    }
    if (ts.isUnionTypeNode(node) && node.types.length >= 3) {
      const values = node.types.map((type) =>
        ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal) ? type.literal.text : null,
      );
      if (values.every((value) => value !== null)) {
        const parent = node.parent as ts.Node & { name?: ts.Node };
        found.push({ shape: [...values].sort().join("|"), name: parent.name?.getText(source) ?? "(inline)", file });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("protocol types", () => {
  it("are not redeclared outside @qianji/protocol", () => {
    const all = ["src", "packages", "plugins"].flatMap((top) => sources(join(root, top))).flatMap(declarations);
    const canonical = new Map(
      all.filter((d) => d.file.startsWith(PROTOCOL) && /^[A-Z]/.test(d.name)).map((d) => [d.shape, d.name]),
    );
    const copies = all
      .filter((d) => !d.file.startsWith(PROTOCOL) && canonical.has(d.shape))
      .map((d) => `${d.name} @ ${d.file} (use ${canonical.get(d.shape)})`)
      .filter((line) => !Object.keys(DIFFERENT_CONCEPTS).some((key) => line.startsWith(`${key} (`)));
    expect([...new Set(copies)].sort()).toEqual([]);
  });

  it("owns the lists of permission modes, agent modes, schedule frequencies and bot action kinds", () => {
    const lists = [PERMISSION_MODES, UNATTENDED_PERMISSIONS, AGENT_MODES, FREQUENCIES, BOT_ACTION_KINDS].map(
      (list) => new RegExp(`\\[\\s*${list.map((value) => `"${value}"`).join(",\\s*")}\\s*,?\\s*\\]`),
    );
    const offenders = ["src", "packages", "plugins"]
      .flatMap((top) => sources(join(root, top)))
      .map((path) => [relative(root, path).split(sep).join("/"), readFileSync(path, "utf8")] as const)
      .filter(([file, text]) => !file.startsWith(PROTOCOL) && lists.some((list) => list.test(text)))
      .map(([file]) => file);
    expect(offenders, "import the list from @qianji/protocol").toEqual([]);
  });
});
