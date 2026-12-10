/**
 * Tauri command arguments and results are declared once in Rust and again in
 * TypeScript, and nothing else compares them: a renamed parameter or field only
 * shows up at run time. For every `invoke` call in the renderer:
 * - each argument it passes is a parameter of the command, and each required
 *   parameter is passed;
 * - each field of the result type it declares is one the Rust struct sends.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "..");

function files(dir: string, extension: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : files(path, extension);
    return extension.test(entry.name) ? [path] : [];
  });
}

const camelCase = (name: string) => name.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

/** Split at commas that are not inside `<>` or `()`. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [""];
  let depth = 0;
  for (const char of list) {
    if (char === "<" || char === "(") depth += 1;
    if (char === ">" || char === ")") depth -= 1;
    if (char === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

const rust = files(join(repoRoot, "src-tauri", "src"), /\.rs$/).map((file) =>
  readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, ""),
);

interface Command {
  readonly params: ReadonlyMap<string, { readonly required: boolean }>;
  readonly result: string;
}

/** Parameters Tauri fills in itself. */
const INJECTED = /\b(AppHandle|State|Window|WebviewWindow|Webview)\b/;

const commands = new Map<string, Command>();
for (const source of rust) {
  const pattern = /#\[tauri::command(?:\(async\))?\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\(/g;
  for (const match of source.matchAll(pattern)) {
    let end = match.index + match[0].length;
    for (let depth = 1; depth > 0; end += 1) {
      if (source[end] === "(") depth += 1;
      if (source[end] === ")") depth -= 1;
    }
    const list = source.slice(match.index + match[0].length, end - 1);
    const result = /^\s*->\s*([^{]+)\{/.exec(source.slice(end))?.[1]?.trim() ?? "";
    const params = new Map<string, { required: boolean }>();
    for (const part of splitTopLevel(list)) {
      const [name = "", ...type] = part.split(":");
      const declared = type.join(":").trim();
      if (INJECTED.test(declared)) continue;
      params.set(camelCase(name.trim().replace(/^mut\s+/, "")), { required: !declared.startsWith("Option<") });
    }
    commands.set(match[1] ?? "", { params, result });
  }
}

/** Serialized field names of every Rust struct that derives `Serialize`. */
const structs = new Map<string, ReadonlySet<string>>();
for (const source of rust) {
  const pattern = /#\[derive\([^\]]*\bSerialize\b[^\]]*\)\]\s*((?:#\[[^\]]*\]\s*)*)(?:pub(?:\([^)]*\))?\s+)?struct\s+(\w+)\s*\{([\s\S]*?)\n\s*\}/g;
  for (const match of source.matchAll(pattern)) {
    const camel = /rename_all\s*=\s*"camelCase"/.test(match[1] ?? "");
    const fields = new Set<string>();
    let attributes = "";
    for (const line of (match[3] ?? "").split("\n").map((raw) => raw.trim())) {
      if (line.startsWith("#[")) {
        attributes += line;
        continue;
      }
      const name = /^(?:pub(?:\([^)]*\))?\s+)?(\w+)\s*:/.exec(line)?.[1];
      if (name === undefined) continue;
      const renamed = /\brename\s*=\s*"([^"]+)"/.exec(attributes)?.[1];
      if (!/\bskip\b|\bskip_serializing\b(?!_if)/.test(attributes)) fields.add(renamed ?? (camel ? camelCase(name) : name));
      attributes = "";
    }
    structs.set(match[2] ?? "", fields);
  }
}

const renderer = files(join(repoRoot, "src"), /\.tsx?$/)
  .concat(files(join(repoRoot, "packages", "protocol", "src"), /\.ts$/))
  .map((file) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));

const interfaces = new Map<string, ts.InterfaceDeclaration>();
interface Call {
  readonly where: string;
  readonly command: string;
  readonly args: readonly string[] | null;
  readonly resultType: string | undefined;
}
const calls: Call[] = [];

function argumentNames(node: ts.Expression | undefined): readonly string[] | null {
  if (node === undefined) return [];
  if (!ts.isObjectLiteralExpression(node)) return null;
  if (node.properties.some(ts.isSpreadAssignment)) return null;
  return node.properties.map((property) => property.name?.getText() ?? "");
}

for (const source of renderer) {
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node)) interfaces.set(node.name.text, node);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "invoke") {
      const [command, args] = node.arguments;
      if (command !== undefined && ts.isStringLiteral(command)) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        calls.push({
          where: `${relative(repoRoot, source.fileName).replaceAll("\\", "/")}:${line}`,
          command: command.text,
          args: argumentNames(args),
          resultType: node.typeArguments?.[0]?.getText(),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

/** Field names of an interface, including those it inherits. */
function interfaceFields(name: string): string[] | null {
  const declaration = interfaces.get(name);
  if (declaration === undefined) return null;
  const inherited = (declaration.heritageClauses ?? []).flatMap((clause) =>
    clause.types.flatMap((type) => interfaceFields(type.expression.getText()) ?? []),
  );
  return inherited.concat(
    declaration.members.filter(ts.isPropertySignature).map((member) => member.name.getText().replace(/["']/g, "")),
  );
}

/** The struct a command returns, looking through `Result`, `Vec` and `Option`. */
const structOf = (result: string) =>
  (result.match(/\w+/g) ?? []).find((word) => structs.has(word));

describe("Tauri command contract", () => {
  const checkedArgs = calls.filter((call) => call.args !== null && commands.has(call.command));
  const checkedResults = calls.flatMap((call) => {
    const struct = structOf(commands.get(call.command)?.result ?? "");
    const type = call.resultType?.replace(/\[\]|\s*\|\s*(null|undefined)/g, "").trim();
    const fields = type === undefined ? null : interfaceFields(type);
    return struct === undefined || fields === null ? [] : [{ ...call, type, struct, fields }];
  });

  it("reads enough of both sides to mean something", () => {
    expect(commands.size).toBeGreaterThan(50);
    expect(checkedArgs.length).toBeGreaterThan(40);
    expect(checkedResults.length).toBeGreaterThan(10);
  });

  it("passes only arguments the command declares", () => {
    const unknown = checkedArgs.flatMap((call) =>
      (call.args ?? [])
        .filter((arg) => !commands.get(call.command)?.params.has(arg))
        .map((arg) => `${call.where} ${call.command}: no parameter "${arg}"`),
    );
    expect(unknown).toEqual([]);
  });

  it("passes every required argument", () => {
    const missing = checkedArgs.flatMap((call) =>
      [...(commands.get(call.command)?.params ?? [])]
        .filter(([name, param]) => param.required && !call.args?.includes(name))
        .map(([name]) => `${call.where} ${call.command}: missing "${name}"`),
    );
    expect(missing).toEqual([]);
  });

  it("declares only result fields that Rust sends", () => {
    const absent = checkedResults.flatMap((call) =>
      call.fields
        .filter((field) => !structs.get(call.struct)?.has(field))
        .map((field) => `${call.where} ${call.command}: ${call.type}.${field} is not a field of ${call.struct}`),
    );
    expect(absent).toEqual([]);
  });
});
