import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { writeJsonAtomic } from "@qianji/kernel";
import { ErrorCode, isRecord } from "@qianji/protocol";
import { RpcError } from "@qianji/rpc";
import {
  MAX_FOCUS, MAX_NAME, MAX_TEMPLATES, paths, type Recipe, type SavedTemplate, type TemplateRef, type WorkflowPath,
} from "./shared.ts";

function invalidRecipe(message: string): never {
  throw new RpcError(ErrorCode.InvalidParams, message);
}

function checkedText(value: unknown, limit: number, field: string) {
  if (typeof value !== "string" || !value.trim() || value.length > limit || value.includes("\0")) {
    invalidRecipe(`请填写${field}，最多 ${limit} 字。`);
  }
  return value.trim();
}

/** Only declarative input is accepted. A recipe cannot pick its tools, model, scope or arbitrary executable steps. */
export function parseRecipe(value: unknown): Recipe {
  if (!isRecord(value) || Object.keys(value).some(key => !["goal", "criteria", "budget", "path", "focus"].includes(key))) {
    invalidRecipe("模板仅支持任务、标准、预算、步骤组合和关注点。");
  }
  const goal = checkedText(value.goal, 3000, "任务目标");
  const criteria = checkedText(value.criteria, 3000, "验收标准");
  if (typeof value.path !== "string" || !Object.hasOwn(paths, value.path)) invalidRecipe("步骤组合无效。");
  const path = value.path as WorkflowPath;
  const budget = value.budget ?? null;
  if (budget !== null && (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0)) {
    invalidRecipe("请填写正数预算或留空。");
  }
  const raw = value.focus === undefined ? {} : value.focus;
  if (!isRecord(raw) || Object.keys(raw).some(key => !paths[path].some(stage => stage === key))) {
    invalidRecipe("关注点仅适用于已选择的步骤。");
  }
  const focus: Recipe["focus"] = {};
  for (const stage of paths[path]) {
    if (raw[stage] !== undefined) focus[stage] = checkedText(raw[stage], MAX_FOCUS, "步骤关注点");
  }
  return { goal, criteria, budget, path, focus };
}

function readRecipeRef(raw: unknown): TemplateRef {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id || typeof raw.revision !== "string" || !raw.revision) {
    invalidRecipe("模板标识无效。");
  }
  return { id: raw.id, revision: raw.revision };
}

function recipeTitle(value: unknown) {
  const title = checkedText(value, MAX_NAME, "模板名称");
  if (/[\r\n]/.test(title)) invalidRecipe("模板名称不能换行。");
  return title;
}

export function projectFolder(cwd: string): string {
  try {
    if (isAbsolute(cwd) && statSync(cwd).isDirectory()) return realpathSync(cwd);
  } catch {
    // Never fall back to the Host working directory.
  }
  invalidRecipe("项目目录不可用，请检查原会话的工作目录。");
}

function templateFile(dataDir: string, cwd: string): string {
  const project = projectFolder(cwd);
  const key = createHash("sha256").update(process.platform === "win32" ? project.toLowerCase() : project).digest("hex");
  return join(dataDir, "workflow-runner", key + ".json");
}

function readTemplates(file: string): SavedTemplate[] {
  if (!existsSync(file)) return [];
  try {
    if (statSync(file).size > 6 * 1024 * 1024) throw new Error();
    const state: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(state) || state.version !== 1 || !Array.isArray(state.templates) ||
      state.templates.length > MAX_TEMPLATES) throw new Error();
    const ids = new Set<string>();
    return state.templates.map((item: unknown) => {
      const ref = readRecipeRef(item);
      if (!isRecord(item) || typeof item.updated !== "number" || !Number.isSafeInteger(item.updated) || ids.has(ref.id)) {
        throw new Error();
      }
      ids.add(ref.id);
      return { ...ref, title: recipeTitle(item.title), recipe: parseRecipe(item.recipe), updated: item.updated };
    });
  } catch {
    throw new RpcError(ErrorCode.InternalError, "项目模板文件损坏或无法读取，原文件未覆盖。请检查千机数据目录下的 workflow-runner 文件夹。");
  }
}

export class ProjectTemplates {
  private readonly file: string;
  readonly rows: SavedTemplate[];

  constructor(dataDir: string, cwd: string) {
    this.file = templateFile(dataDir, cwd);
    this.rows = readTemplates(this.file);
  }

  match(raw: unknown) {
    const ref = readRecipeRef(raw);
    const item = this.rows.find(t => t.id === ref.id && t.revision === ref.revision);
    if (!item) invalidRecipe("模板已更改、删除或不属于此项目，请刷新模板后重试。");
    return item;
  }

  private commit(rows: SavedTemplate[]) {
    try {
      writeJsonAtomic(this.file, { version: 1, templates: rows }, { mode: 0o600 });
    } catch {
      throw new RpcError(ErrorCode.InternalError, "无法写入项目模板，请检查千机数据目录是否可写。");
    }
  }

  save(params: Record<string, unknown>) {
    const existing = params.source === undefined ? undefined : this.match(params.source);
    const title = recipeTitle(params.title);
    const recipe = parseRecipe(params.recipe);
    if (this.rows.some(t => t.id !== existing?.id && t.title.toLowerCase() === title.toLowerCase())) {
      invalidRecipe("此项目已有同名模板，请换个名称或更新原模板。");
    }
    if (!existing && this.rows.length >= MAX_TEMPLATES) invalidRecipe(`每个项目最多保存 ${MAX_TEMPLATES} 个模板。`);
    const saved: SavedTemplate = {
      id: existing?.id ?? randomUUID(), revision: randomUUID(), title, recipe, updated: Date.now(),
    };
    this.commit([saved, ...this.rows.filter(item => item.id !== saved.id)]);
    return saved;
  }

  remove(raw: unknown) {
    const current = this.match(raw);
    this.commit(this.rows.filter(item => item.id !== current.id));
    return { removed: true };
  }
}
