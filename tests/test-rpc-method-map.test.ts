/**
 * `RpcMethodMap` (@qianji/protocol) is where a method's params and result are
 * declared, and `RpcNotificationMap` where a notification's payload is; the
 * compiler checks both ends against them. These tests keep a method or a
 * notification from slipping past that check.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as protocol from "../packages/protocol/src/index.ts";

const root = join(import.meta.dirname, "..");

function sources(dir: string): ts.SourceFile[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.split(sep).includes("node_modules"))
    .map((file) => {
      const path = join(root, dir, file);
      return ts.createSourceFile(relative(root, path).split(sep).join("/"), readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    });
}

function visit(node: ts.Node, fn: (node: ts.Node) => void): void {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

/** `"a.b"`, or the value of an exported `X_METHODS.key` / `X_NOTIFICATIONS.key` constant. */
function methodName(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isComputedPropertyName(node)) return methodName(node.expression);
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && /_(METHODS|NOTIFICATIONS)$/.test(node.expression.text)) {
    const constants = (protocol as Record<string, unknown>)[node.expression.text] as Record<string, string> | undefined;
    return constants?.[node.name.text];
  }
  return undefined;
}

const protocolFiles = sources("packages/protocol/src");
const domainMaps = new Map<string, string[]>();
const composed = new Set<string>();
for (const file of protocolFiles) {
  visit(file, (node) => {
    if (!ts.isInterfaceDeclaration(node) || !node.name.text.endsWith("RpcMethodMap")) return;
    if (node.name.text === "RpcMethodMap") {
      for (const type of node.heritageClauses?.flatMap((clause) => [...clause.types]) ?? []) composed.add(type.expression.getText());
      return;
    }
    domainMaps.set(
      node.name.text,
      node.members.flatMap((member) => (member.name && ts.isStringLiteral(member.name) ? [member.name.text] : [])),
    );
  });
}
const declared = new Set([...domainMaps.values()].flat());

const registered = new Set<string>();
const untypedLoops: string[] = [];
const hostFiles = readdirSync(join(root, "packages")).flatMap((name) => {
  try {
    return sources(`packages/${name}/src`);
  } catch {
    return [];
  }
});
for (const file of hostFiles) {
  const hasTypedTable = file.text.includes("RpcMethodTable<");
  visit(file, (node) => {
    // methods: RpcMethodTable<…> = { "a.b": handler }
    if (ts.isVariableDeclaration(node) && node.type?.getText().startsWith("RpcMethodTable<") && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      for (const property of node.initializer.properties) {
        const name = property.name && methodName(property.name);
        if (name !== undefined) registered.add(name);
      }
    }
    // rpc.method("a.b", handler)
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    if (node.expression.name.text !== "method" || !/(\brpc|^this)$/.test(node.expression.expression.getText())) return;
    const [first] = node.arguments;
    if (first === undefined) return;
    const name = methodName(first);
    if (name !== undefined) registered.add(name);
    else if (!hasTypedTable) untypedLoops.push(file.fileName);
  });
}

describe("RPC method map", () => {
  it("composes every domain map into RpcMethodMap", () => {
    expect([...composed].sort()).toEqual([...domainMaps.keys()].sort());
  });

  it("declares every method the Host registers", () => {
    expect(registered.size).toBeGreaterThan(150);
    expect([...registered].filter((name) => !declared.has(name)), "declare the method in a *RpcMethodMap").toEqual([]);
  });

  it("declares no method the Host does not register", () => {
    expect([...declared].filter((name) => !registered.has(name))).toEqual([]);
  });

  it("types every table of handlers that is registered in a loop", () => {
    expect(untypedLoops, "type the table as RpcMethodTable so its handlers are checked").toEqual([]);
  });

  it("leaves a declared method's types to the map at every renderer call", () => {
    const overrides: string[] = [];
    for (const file of sources("src")) {
      visit(file, (node) => {
        if (!ts.isCallExpression(node) || !node.typeArguments || !ts.isPropertyAccessExpression(node.expression)) return;
        const [first] = node.arguments;
        const name = node.expression.name.text === "call" && first ? methodName(first) : undefined;
        if (name !== undefined && declared.has(name)) overrides.push(`${file.fileName}: ${name}`);
      });
    }
    expect(overrides, "an explicit type argument skips the params check; remove it").toEqual([]);
  });
});

const declaredNotifications = new Set<string>();
for (const file of protocolFiles) {
  visit(file, (node) => {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== "RpcNotificationMap") return;
    for (const member of node.members) {
      if (member.name && ts.isStringLiteral(member.name)) declaredNotifications.add(member.name.text);
    }
  });
}

/** The name a call sends: `rpc.broadcast("a/b", …)`, `subscriber.notify(…)`, `this.broadcaster?.(…)`. */
function sentNotification(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  if (!["broadcast", "broadcaster", "notify"].includes(node.expression.name.text)) return undefined;
  const [first] = node.arguments;
  const name = first && methodName(first);
  // `notifications/…` belongs to the MCP protocol, which `packages/mcp` speaks to other servers.
  return name?.includes("/") && !name.startsWith("notifications/") ? name : undefined;
}

describe("RPC notification map", () => {
  const sent = new Set<string>();
  for (const file of hostFiles) {
    visit(file, (node) => {
      const name = sentNotification(node);
      if (name !== undefined) sent.add(name);
    });
  }

  it("declares every notification the Host sends", () => {
    expect(sent.size).toBeGreaterThan(15);
    expect([...sent].filter((name) => !declaredNotifications.has(name)), "declare it in RpcNotificationMap").toEqual([]);
  });

  it("declares no notification the Host does not send", () => {
    expect([...declaredNotifications].filter((name) => !sent.has(name))).toEqual([]);
  });

  it("leaves a declared payload's type to the map at every renderer listener", () => {
    const overrides: string[] = [];
    for (const file of sources("src")) {
      visit(file, (node) => {
        if (!ts.isCallExpression(node) || !node.typeArguments || !ts.isPropertyAccessExpression(node.expression)) return;
        const [first] = node.arguments;
        const name = node.expression.name.text === "onNotification" && first ? methodName(first) : undefined;
        if (name !== undefined && declaredNotifications.has(name)) overrides.push(`${file.fileName}: ${name}`);
      });
    }
    expect(overrides, "remove the explicit type argument").toEqual([]);
  });
});
