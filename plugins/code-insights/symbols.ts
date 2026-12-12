import type * as ts from "typescript";
import { randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import {
  inside, localPath, openLanguageService, captureSourceProject, type Engine, type Project,
} from "./workspace.ts";

export type Operation = "definition" | "references" | "rename";
export interface Query {
  action: Operation;
  path: string;
  line: number;
  column: number;
  newName?: string;
}
export interface Change {
  start: number;
  end: number;
  replacement: string;
}
export interface RenamePreview {
  id: string;
  root: string;
  version: string;
  newName: string;
  changes: Map<string, Change[]>;
  sessionId: string;
  expires: number;
}
interface Location {
  path: string;
  line: number;
  column: number;
  excerpt: string;
  replacement?: string;
}

function positionOf(file: ts.SourceFile, line: number, column: number): number {
  const starts = file.getLineStarts();
  const start = starts[line - 1];
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column) || column < 1 || start === undefined) {
    throw new Error("行号和列号从 1 开始，请检查输入。");
  }
  const pos = start + column - 1;
  if (pos >= (starts[line] ?? file.text.length) || /[\r\n]/.test(file.text[pos])) {
    throw new Error("列号超出所选行。");
  }
  return pos;
}

function describeLocation(project: Project, program: ts.Program, hit: ts.DocumentSpan, replacement?: string): Location {
  const source = program.getSourceFile(hit.fileName);
  const info = project.get(hit.fileName);
  if (!source || !info) throw new Error("目标位于可编辑源码范围外。");
  const { line, character } = source.getLineAndCharacterOfPosition(hit.textSpan.start);
  const starts = source.getLineStarts();
  const excerpt = source.text.slice(starts[line], starts[line + 1] ?? source.text.length).trim().slice(0, 140);
  return { path: localPath(project.root, info.path), line: line + 1, column: character + 1, excerpt, replacement };
}

function locationText(locations: Location[], total: number) {
  const lines = locations.map((p) =>
    p.path + ":" + p.line + ":" + p.column + "  " + p.excerpt + (p.replacement ? "  → " + p.replacement : ""));
  if (locations.length < total) lines.push("另有 " + (total - locations.length) + " 处未显示。");
  return lines.join("\n");
}

function validName(ts: Engine["ts"], name: string): boolean {
  if (!name || name.length > 128 || name.includes("\\") || name !== name.trim()) return false;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, name);
  return scanner.scan() === ts.SyntaxKind.Identifier && scanner.scan() === ts.SyntaxKind.EndOfFileToken;
}

function identifierAt(ts: Engine["ts"], node: ts.Node, pos: number): ts.Identifier | undefined {
  if (ts.isIdentifier(node)) return node.getStart() <= pos && pos < node.end ? node : undefined;
  return node.forEachChild((child) => child.pos <= pos && pos < child.end ? identifierAt(ts, child, pos) : undefined);
}

function rename(
  engine: Engine, service: ts.LanguageService, program: ts.Program, project: Project, file: ts.SourceFile,
  pos: number, newName: string, sessionId: string, signal: AbortSignal,
) {
  const { ts } = engine;
  if (!validName(ts, newName)) throw new Error("新名称需要是有效的标识符，不能使用保留字。");
  const info = service.getRenameInfo(file.fileName, pos);
  if (!info.canRename) throw new Error(info.localizedErrorMessage);
  const identifier = identifierAt(ts, file, pos);
  if (!identifier || info.fileToRename) throw new Error("请选择源码中的标识符，暂不支持文件名或路径重命名。");
  if (identifier.text === newName) throw new Error("新名称与原名称相同。");
  const hits = service.findRenameLocations(file.fileName, pos, false, false, { providePrefixAndSuffixTextForRename: true });
  if (!hits?.length) throw new Error("没有找到可重命名的位置。");
  if (hits.length > 2000) throw new Error("变更超过 2000 处，请缩小分析范围。");
  const changes = new Map<string, Change[]>();
  const locations: Location[] = [];
  const checker = program.getTypeChecker();
  for (const hit of hits) {
    signal.throwIfAborted();
    const replacement = (hit.prefixText ?? "") + newName + (hit.suffixText ?? "");
    const loc = describeLocation(project, program, hit, replacement);
    const source = program.getSourceFile(hit.fileName);
    const { start, length } = hit.textSpan;
    const node = source && identifierAt(ts, source, start);
    if (node && checker.getSymbolsInScope(node, ts.SymbolFlags.Value | ts.SymbolFlags.Type | ts.SymbolFlags.Alias)
      .some((symbol) => symbol.name === newName)) {
      throw new Error(loc.path + ":" + loc.line + " 所在作用域已使用该名称，请选择其他名称。");
    }
    const list = changes.get(loc.path) ?? [];
    list.push({ start, end: start + length, replacement });
    changes.set(loc.path, list);
    if (locations.length < 60) locations.push(loc);
  }
  if (changes.size > 30) throw new Error("一次最多重命名 30 个文件，请缩小分析范围。");
  const preview: RenamePreview = {
    id: randomUUID(), root: project.root, version: project.version, newName,
    changes, sessionId, expires: Date.now() + 10 * 60_000,
  };
  const files = [...changes.keys()];
  const apply = { previewId: preview.id, newName, files };
  const text = [
    "重命名预览  " + identifier.text + " → " + newName + "（" + files.length + " 个文件，共 " + hits.length + " 处）",
    locationText(locations, hits.length),
    "尚未写入。确认后可在本会话 10 分钟内调用 symbol_rename_apply，参数为 " + JSON.stringify(apply),
  ].join("\n");
  return { text, preview, details: { action: "rename", total: hits.length, locations, ...apply } };
}

export function querySymbol(engine: Engine, query: Query, cwd: string, sessionId: string, signal: AbortSignal) {
  const { action, path, line, column, newName } = query;
  if (!path || isAbsolute(path) || !inside(cwd, resolve(cwd, path))) throw new Error("请提供工作区内的相对文件路径。");
  const project = captureSourceProject(cwd, signal);
  const source = project.get(resolve(project.root, path));
  if (!source) throw new Error("找不到源码文件。仅分析工作区内的 TypeScript 和 JavaScript，跳过依赖、链接和构建目录。");
  const service = openLanguageService(engine, project, source.path);
  try {
    const program = service.getProgram();
    const file = program?.getSourceFile(source.path);
    if (!program || !file) throw new Error("语言服务无法打开该源码文件。");
    const pos = positionOf(file, line, column);
    signal.throwIfAborted();
    if (action === "rename") {
      if (!sessionId) throw new Error("请先在会话中发起重命名预览。");
      return rename(engine, service, program, project, file, pos, newName ?? "", sessionId, signal);
    }
    if (action !== "definition" && action !== "references") throw new Error("未知符号查询。");
    const hits = (action === "definition"
      ? service.getDefinitionAtPosition(source.path, pos)
      : service.getReferencesAtPosition(source.path, pos)) ?? [];
    const local = hits.filter((hit) => project.get(hit.fileName));
    const locations = local.slice(0, 60).map((hit) => describeLocation(project, program, hit));
    const title = action === "definition" ? "工作区定义" : "工作区引用（含声明）";
    const text = title + "共 " + local.length + " 处\n" + locationText(locations, local.length);
    return { text, details: { action, total: local.length, locations }, preview: undefined };
  } finally {
    service.dispose();
  }
}
