import type { Context } from "@deepseek-ai/cordis";
import "@qianji/commands";
import {
  buildCodeReviewPrompt, CODE_REVIEW_MODES, CODE_REVIEW_VERSION, errorMessage,
  fileEditKind, parseReviewArgs, toolFilePath, type CodeReviewDiffArgs,
} from "@qianji/protocol";
import "@qianji/rpc";
import { currentBranch, type SessionEvent } from "@qianji/session";
import { textOutput } from "@qianji/tools";
import { git, readReviewDiff, relativeReviewFile, reviewRoot } from "./gitReview.ts";

export const name = "code-review";
export const inject = ["tools", "commands", "rpc", "sessions"];

export interface CodeReviewConfig {
  defaultScope?: string;
  fileLimit?: number;
  skipGenerated?: boolean;
  suggestFixes?: boolean;
  checkTests?: boolean;
  maxDiffChars?: number;
  strictSeverityFilter?: boolean;
}

export interface CodeReviewSummary {
  isRepo: boolean;
  branch: string;
  changedFiles: number;
}

function clampMaxChars(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 24000;
  return Math.max(4000, Math.min(100000, Math.round(raw)));
}

/** Match successful edit calls on the active branch only, excluding failed and rewound calls. */
export function sessionReviewPaths(events: readonly SessionEvent[], root: string, cwd: string): string[] {
  const pending = new Map<string, string>();
  const paths = new Set<string>();
  for (const event of currentBranch([...events])) {
    if (event.type === "tool-call") {
      pending.delete(event.data.callId);
      if (fileEditKind(event.data.name) === null) continue;
      const path = toolFilePath(event.data.args);
      if (path) pending.set(event.data.callId, path);
    }
    if (event.type === "tool-result") {
      const path = pending.get(event.data.callId);
      pending.delete(event.data.callId);
      if (path && !event.data.isError) paths.add(relativeReviewFile(root, cwd, path));
    }
  }
  return [...paths];
}

export function apply(ctx: Context, rawConfig: CodeReviewConfig = {}): void {
  const defaultArg = rawConfig.defaultScope && ["staged", "unstaged", "untracked"].includes(rawConfig.defaultScope)
    ? "--" + rawConfig.defaultScope : "";
  const maxDiffChars = clampMaxChars(rawConfig.maxDiffChars);
  const strictSeverity = rawConfig.strictSeverityFilter !== false;

  ctx.effect(
    () => ctx.tools.register<CodeReviewDiffArgs & Record<string, unknown>>({
      name: "code_review_diff",
      description: "只读查看 Git 变更。默认分别读取暂存、未暂存和未跟踪差异。按提示词传入审查范围，遗漏时加 filePath 补查。",
      readOnly: true,
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          version: { type: "integer", enum: [CODE_REVIEW_VERSION] },
          mode: { type: "string", enum: [...CODE_REVIEW_MODES], description: "unstaged 包含未跟踪文件。session 必须同时提供 files。" },
          base: { type: "string", description: "base-branch 指定的基准分支或提交号" },
          files: { type: "array", items: { type: "string" }, description: "本会话改动的仓库相对路径列表" },
          filePath: { type: "string", description: "在当前范围内仅查看此仓库相对路径" },
          stagedOnly: { type: "boolean", description: "兼容旧版，仅查看已暂存区" },
        },
      },
      async execute(args, env) {
        try {
          const result = await readReviewDiff(env.cwd, args, maxDiffChars, env.signal, {
            fileLimit: rawConfig.fileLimit, skipGenerated: rawConfig.skipGenerated === true,
          });
          return {
            ...textOutput(result.text),
            details: { version: CODE_REVIEW_VERSION, mode: result.mode, files: result.files, omitted: result.omitted, spans: result.spans },
          };
        } catch (error) {
          return textOutput("未能读取审查范围，" + errorMessage(error), true);
        }
      },
    }),
    "code-review: code_review_diff",
  );

  ctx.effect(
    () => ctx.commands.register({
      name: "review",
      argsHint: "[--staged | --unstaged | --untracked | --session | --file 路径 | --base 分支]",
      description: "按 Git 范围审查代码，未指定时使用代码审查设置中的默认范围。",
      source: "plugin",
      async execute(rawArgs, env) {
        try {
          let sessionPaths: string[] | undefined;
          if (rawArgs.trim() === "--session") {
            const session = env.sessionId ? await ctx.sessions.get(env.sessionId) : undefined;
            if (!session) throw new Error("请先选择已有会话。");
            sessionPaths = sessionReviewPaths(session.events, await reviewRoot(env.cwd, env.signal), env.cwd);
          }
          let args = rawArgs.trim() || defaultArg;
          if (args.startsWith("--file ")) {
            const raw = args.slice(7).trim();
            const path = raw.startsWith('"') ? JSON.parse(raw) : raw;
            const relative = relativeReviewFile(await reviewRoot(env.cwd, env.signal), env.cwd, path);
            args = "--file " + JSON.stringify(relative);
          }
          const scope = parseReviewArgs(args, sessionPaths);
          const guidance = [
            rawConfig.suggestFixes === false ? "仅列出问题、依据和影响，不展开修复方案。" : "对确认的问题给出简短、可操作的修改建议。",
            rawConfig.checkTests === false ? "" : "留意当前范围中缺失的回归测试。无法确定时不要推测覆盖率。",
          ].filter(Boolean);
          return { prompt: [buildCodeReviewPrompt(scope, strictSeverity), ...guidance].join("\n") };
        } catch (error) {
          return { output: "无法发起审查，" + errorMessage(error), isError: true };
        }
      },
    }),
    "code-review: /review command",
  );

  ctx.effect(
    () => ctx.rpc.method("codeReview.summary", async (rawParams): Promise<CodeReviewSummary> => {
      const p = typeof rawParams === "object" && rawParams !== null ? rawParams as Record<string, unknown> : {};
      const cwd = typeof p.cwd === "string" && p.cwd.trim() !== "" ? p.cwd.trim() : process.cwd();
      let root: string;
      try {
        root = await reviewRoot(cwd);
      } catch (error) {
        if (!errorMessage(error).includes("not a git repository")) throw error;
        return { isRepo: false, branch: "", changedFiles: 0 };
      }
      const [branch, status] = await Promise.all([
        git(root, ["branch", "--show-current"]),
        git(root, ["status", "--porcelain", "--untracked-files=all"]),
      ]);
      return { isRepo: true, branch: branch.trim() || "HEAD", changedFiles: status.split(/\r?\n/).filter(Boolean).length };
    }),
    "code-review: codeReview.summary",
  );
}

export default { name, inject, apply };
