import type { Context } from "@deepseek-ai/cordis";
import "@qianji/commands";
import { errorMessage } from "@qianji/protocol";
import { textOutput, type ToolEnv } from "@qianji/tools";
import { createRenameApplier } from "./apply.ts";
import { querySymbol, type Query, type RenamePreview } from "./symbols.ts";
import { loadEngine, type Engine } from "./workspace.ts";

export const name = "code-insights";
export const inject = ["tools", "commands"];

const usage = [
  "在工作区内查询 TypeScript 或 JavaScript 符号。行、列从 1 开始，列按 UTF-16 计。",
  "/symbol definition src/main.ts:8:12",
  "/symbol references src/main.ts:8:12",
  "/symbol rename src/main.ts:8:12 newName",
  "重命名只生成预览，应用时会检查所有源码版本和编辑权限。",
].join("\n");

export function apply(ctx: Context): void {
  let engine: Engine | undefined;
  const previews = new Map<string, RenamePreview>();
  const applyPreview = createRenameApplier(ctx);
  ctx.effect(() => () => previews.clear());

  const inspect = (query: Query, env: ToolEnv) => {
    try {
      engine ??= loadEngine(__dirname);
      const { text, details, preview } = querySymbol(engine, query, env.cwd, env.sessionId, env.signal);
      if (preview) {
        for (const [id, item] of previews) if (item.expires <= Date.now()) previews.delete(id);
        if (previews.size >= 32) {
          const oldest = previews.keys().next().value;
          if (oldest) previews.delete(oldest);
        }
        previews.set(preview.id, preview);
      }
      return { ...textOutput(text), details };
    } catch (error) {
      return textOutput("无法查询符号。" + errorMessage(error), true);
    }
  };

  ctx.effect(() => ctx.tools.register<Query & Record<string, unknown>>({
    name: "code_symbol",
    description: "用 TypeScript 语言服务查询工作区 TS/JS 定义、引用（含声明）或重命名预览。行和 UTF-16 列号均从 1 开始。rename 仅生成预览。",
    readOnly: true,
    parameters: {
      type: "object", additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["definition", "references", "rename"] },
        path: { type: "string", description: "工作区相对文件路径" },
        line: { type: "integer", minimum: 1 },
        column: { type: "integer", minimum: 1 },
        newName: { type: "string", description: "rename 时提供的新标识符" },
      },
      required: ["action", "path", "line", "column"],
    },
    execute: inspect,
  }));

  ctx.effect(() => ctx.tools.register({
    name: "symbol_rename_apply",
    description: "用标准 edit 工具写入本会话的重命名预览。仅在用户要求应用后调用，参数逐项复制 code_symbol 给出的 previewId、newName 和 files。",
    readOnly: false,
    parameters: {
      type: "object", additionalProperties: false,
      properties: {
        previewId: { type: "string" }, newName: { type: "string" },
        files: { type: "array", items: { type: "string" } },
      },
      required: ["previewId", "newName", "files"],
    },
    async execute(args, env) {
      const preview = typeof args.previewId === "string" && previews.get(args.previewId);
      if (!preview || preview.sessionId !== env.sessionId || preview.newName !== args.newName ||
          JSON.stringify([...preview.changes.keys()]) !== JSON.stringify(args.files)) {
        return textOutput("未找到匹配本会话、名称和文件列表的预览，请重新预览。", true);
      }
      previews.delete(preview.id);
      try {
        return await applyPreview(preview, env);
      } catch (error) {
        return textOutput(errorMessage(error), true);
      }
    },
  }));

  ctx.effect(() => ctx.commands.register({
    name: "symbol", source: "plugin",
    description: "查找 TS/JS 定义、引用，或预览跨文件重命名",
    argsHint: "definition | references | rename 文件:行:列 [新名称]",
    execute(raw, env) {
      const match = /^(definition|references|rename)\s+(.+):(\d+):(\d+)(?:\s+(\S+))?$/.exec(raw.trim());
      if (!match) return { output: usage, isError: raw.trim() !== "" };
      const [, action, path, line, column, newName] = match;
      const result = inspect({
        action: action as Query["action"], path: path.replace(/^"(.*)"$/, "$1"),
        line: Number(line), column: Number(column), newName,
      }, { ...env, sessionId: env.sessionId ?? "" });
      return {
        output: result.content.map((p) => p.type === "text" ? p.text : "").join("\n"),
        isError: result.isError,
      };
    },
  }));
}
