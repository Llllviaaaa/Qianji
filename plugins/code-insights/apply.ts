import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { errorMessage } from "@qianji/protocol";
import { textOutput, type ToolCall, type ToolEnv, type ToolOutput } from "@qianji/tools";
import { readSource, captureSourceProject } from "./workspace.ts";
import type { RenamePreview } from "./symbols.ts";

type Next = () => Promise<ToolOutput>;
type AfterApproval = (env: ToolEnv, next: Next) => Promise<ToolOutput>;

export function createRenameApplier(ctx: Context) {
  const pending = new WeakMap<ToolCall, AfterApproval>();
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  // The edit pipeline reaches this point only after normal permission checks.
  // Hold each write until all remaining files have passed those same checks.
  ctx.on("tools/execute", (call, env, next) => pending.get(call)?.(env, next) ?? next());

  return async (preview: RenamePreview, env: ToolEnv): Promise<ToolOutput> => {
    if (!ctx.get("permissions") || !ctx.tools.hasPolicy() || !ctx.tools.get("read") || !ctx.tools.get("edit")) {
      return textOutput("缺少权限服务、读取或编辑工具，无法应用重命名。", true);
    }
    const signal = AbortSignal.any([lifetime.signal, env.signal]);
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (preview.sessionId !== env.sessionId || preview.expires <= Date.now() || preview.root !== realpathSync(env.cwd)) {
        throw new Error("重命名预览已失效，请在当前会话中重新预览。");
      }
    };
    const checkSnapshot = () => {
      assertCurrent();
      const project = captureSourceProject(env.cwd, signal);
      if (preview.version !== project.version) throw new Error("工作区源码已变化，请重新预览。");
      return project;
    };
    const project = checkSnapshot();
    const files = [...preview.changes].map(([path, changes]) => {
      const source = project.get(join(project.root, path));
      if (!source) throw new Error("文件已移动，请重新预览。");
      let newText = source.text;
      let last = source.text.length;
      for (const { start, end, replacement } of changes.sort((a, b) => b.start - a.start)) {
        if (end > last || start < 0 || end <= start) throw new Error("重命名范围存在冲突。");
        newText = newText.slice(0, start) + replacement + newText.slice(end);
        last = start;
      }
      return { path, source, newText };
    });
    const applied: string[] = [];
    const diffs: unknown[] = [];
    const run = async (index: number, parentSignal: AbortSignal): Promise<ToolOutput> => {
      assertCurrent();
      const { path, source, newText } = files[index];
      const call: ToolCall = {
        id: randomUUID(), name: "edit",
        args: { path, edits: [{ oldText: source.text, newText }] },
      };
      const expected = JSON.stringify(call.args);
      pending.set(call, async (childEnv, next) => {
        if (index + 1 < files.length) {
          const later = await run(index + 1, childEnv.signal);
          if (later.isError) return later;
        } else {
          // Recheck every file, including dependencies, after the last confirmation dialog.
          checkSnapshot();
        }
        assertCurrent();
        childEnv.signal.throwIfAborted();
        if (JSON.stringify(call.args) !== expected || childEnv.cwd !== env.cwd ||
            readSource(project.root, source.path).hash !== source.hash) {
          return textOutput("编辑参数或文件版本已变化，请重新预览。", true);
        }
        const result = await next();
        if (!result.isError) {
          applied.push(path);
          if (result.details) diffs.push(result.details);
        }
        return result;
      });
      try {
        // Keep workspace-local compilers out of this bundled-language-service operation.
        const editEnv = { ...env, signal: parentSignal, skipWorkspaceDiagnostics: true };
        return await ctx.tools.execute(call, editEnv);
      } finally {
        pending.delete(call);
      }
    };
    try {
      // A language-service snapshot is not a session observation. Run every standard read
      // before asking for edits, so the file plugin can enforce its own read and version guards.
      for (const { path, source } of files) {
        assertCurrent();
        const call = { id: randomUUID(), name: "read", args: { path } };
        const read = await ctx.tools.execute(call, { ...env, signal });
        if (read.isError) {
          const message = read.content.map((part) => part.type === "text" ? part.text : "").join(" ");
          throw new Error("无法读取 " + path + "。" + message);
        }
        if (call.args.path !== path || readSource(project.root, source.path).hash !== source.hash) {
          throw new Error("读取目标或文件版本已变化，请重新预览。");
        }
      }
      const result = await run(0, signal);
      if (result.isError || applied.length !== files.length) {
        const message = result.content.map((part) => part.type === "text" ? part.text : "").join(" ");
        throw new Error(message || "编辑没有完整执行。");
      }
      return { ...textOutput("重命名已应用到 " + applied.length + " 个文件。"), details: { applied, diffs } };
    } catch (error) {
      const summary = applied.length ? "已修改 " + applied.join("、") + "。请检查剩余文件。" : "未写入文件。";
      return { ...textOutput(summary + errorMessage(error), true), details: { applied, diffs } };
    }
  };
}
