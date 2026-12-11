#!/usr/bin/env node
// Lists pairs of functions in different files whose structure is nearly identical once identifiers are blanked.
// A review aid, not a gate: every hit needs a human or agent to decide whether the two mean the same thing.
// Usage: node scripts/find-similar-functions.mjs [threshold=0.5]
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const threshold = Number(process.argv[2] ?? 0.5);
const MIN_TOKENS = 60;
const SHINGLE = 6;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", "test", "tests", "dist", "plugin-types"].includes(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

const functions = [];
for (const file of ["src", "plugins", "packages"].flatMap((dir) => walk(join(root, dir)))) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const path = relative(root, file).replaceAll("\\", "/");
  const visit = (node) => {
    let name;
    let body;
    if (ts.isFunctionDeclaration(node) && node.name && node.body) [name, body] = [node.name.text, node.body];
    else if (ts.isVariableDeclaration(node) && node.initializer && ts.isArrowFunction(node.initializer)) {
      [name, body] = [node.name.getText(source), node.initializer.body];
    }
    // Lower-case names only: duplicated components are the subject of PD-04.
    if (body && /^[a-z]/.test(name)) {
      const tokens = [];
      const scan = (child) => {
        if (ts.isTypeNode(child)) return;
        if (child.getChildCount(source) > 0) return child.getChildren(source).forEach(scan);
        if (ts.isIdentifier(child)) tokens.push("I");
        else if (ts.isStringLiteralLike(child)) tokens.push(`s:${child.text.slice(0, 24)}`);
        else tokens.push(child.getText(source));
      };
      scan(body);
      if (tokens.length >= MIN_TOKENS) {
        const shingles = new Set();
        for (let i = 0; i + SHINGLE <= tokens.length; i += 1) shingles.add(tokens.slice(i, i + SHINGLE).join(" "));
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        functions.push({ name, path, line, size: tokens.length, shingles });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const pairs = [];
for (let i = 0; i < functions.length; i += 1) {
  for (let j = i + 1; j < functions.length; j += 1) {
    const a = functions[i];
    const b = functions[j];
    if (a.path === b.path || Math.min(a.size, b.size) / Math.max(a.size, b.size) < 0.6) continue;
    let shared = 0;
    for (const shingle of a.shingles) if (b.shingles.has(shingle)) shared += 1;
    const score = shared / (a.shingles.size + b.shingles.size - shared);
    if (score >= threshold) pairs.push({ score, a, b });
  }
}
pairs.sort((x, y) => y.a.size * y.score - x.a.size * x.score);
pairs.forEach(({ score, a, b }, index) => {
  console.log(`${index + 1}. ${score.toFixed(2)} ${a.name} ${a.path}:${a.line}  ~  ${b.name} ${b.path}:${b.line}`);
});
console.log(`${pairs.length} pairs from ${functions.length} functions at threshold ${threshold}`);
