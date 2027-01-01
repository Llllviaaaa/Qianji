import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  CODE_REVIEW_MODES, CODE_REVIEW_VERSION, parseReviewArgs, reviewFilePath, sessionReviewScope,
  type CodeReviewDiffArgs, type CodeReviewMode,
} from "@qianji/protocol";

type Channel = "staged" | "unstaged" | "untracked" | "base-branch";
interface Change { channel: Channel; file: string }
const labels = { staged: "已暂存", unstaged: "未暂存", untracked: "未跟踪", "base-branch": "基线对比" };
const diffOptions = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--no-renames"];
const MAX_FILES = 80;

export function git(cwd: string, args: string[], signal?: AbortSignal, noIndex = false): Promise<string> {
  return new Promise((ok, fail) => {
    execFile(
      "git",
      ["--no-optional-locks", "--literal-pathspecs", "-c", "core.quotePath=false", ...args],
      { cwd, signal, maxBuffer: 4 * 1024 * 1024, timeout: 15_000, windowsHide: true, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error && !(noIndex && error.code === 1 && stdout.startsWith("diff --git "))) {
          fail(new Error("Git " + args[0] + " 失败，" + (stderr.trim() || error.message).slice(0, 500)));
        } else {
          ok(stdout);
        }
      },
    );
  });
}

export async function reviewRoot(cwd: string, signal?: AbortSignal): Promise<string> {
  const root = (await git(cwd, ["rev-parse", "--show-toplevel"], signal)).replace(/\r?\n$/, "");
  if (!root) throw new Error("工作区不是有效的 Git 仓库。");
  return root;
}

export function relativeReviewFile(root: string, cwd: string, path: string): string {
  return reviewFilePath(relative(root, resolve(cwd, path)));
}

/** Reject incomplete or contradictory arguments instead of broadening the requested scope. */
function resolveArgs(args: CodeReviewDiffArgs): { mode: CodeReviewMode; files: string[]; base?: string } {
  if (args.version !== undefined && args.version !== CODE_REVIEW_VERSION) throw new Error("不支持的审查协议版本。");
  const mode = args.mode ?? (args.base !== undefined ? "base-branch" : args.stagedOnly ? "staged" : "uncommitted");
  if (!CODE_REVIEW_MODES.includes(mode)) throw new Error("不支持的审查范围。");
  if ((args.stagedOnly && mode !== "staged") || (args.base !== undefined && mode !== "base-branch") ||
      (args.files !== undefined && mode !== "session")) throw new Error("审查参数与所选范围冲突。");
  if (mode === "base-branch") {
    if (!args.base || parseReviewArgs("--base " + args.base).mode !== "base-branch") throw new Error("缺少审查基线。");
  }
  const single = args.filePath === undefined ? undefined : reviewFilePath(args.filePath);
  if (mode === "session") {
    const scope = sessionReviewScope(args.files ?? []);
    if (scope.mode !== "session" || (single && !scope.files.includes(single))) throw new Error("文件不在本会话范围内。");
    return { mode, files: single ? [single] : [...scope.files] };
  }
  return { mode, files: single ? [single] : [], base: args.base?.trim() };
}

function pathsOf(stdout: string): string[] {
  return stdout.split("\0").filter(path => path.length > 0);
}

export async function readReviewDiff(
  cwd: string, args: CodeReviewDiffArgs, limit: number, signal?: AbortSignal,
  preferences: { fileLimit?: number; skipGenerated?: boolean } = {},
) {
  const { fileLimit } = preferences;
  const maxFiles = typeof fileLimit === "number" && Number.isFinite(fileLimit)
    ? Math.min(MAX_FILES, Math.max(1, Math.floor(fileLimit))) : MAX_FILES;
  const selected = new Set<string>();
  const { mode, files, base } = resolveArgs(args);
  const root = await reviewRoot(cwd, signal);
  const run = (command: string[], noIndex = false) => git(root, command, signal, noIndex);
  const wanted = new Set(files);
  const changes: Change[] = [];
  const commands = new Map<Channel, string[]>();
  const add = (channel: Channel, names: string[]) => {
    for (const file of names) {
      if (!wanted.size || wanted.has(file)) changes.push({ channel, file });
    }
  };
  const includeAll = mode === "uncommitted" || mode === "session";
  if (includeAll || mode === "staged") commands.set("staged", ["diff", "--cached", ...diffOptions]);
  if (includeAll || mode === "unstaged") commands.set("unstaged", ["diff", ...diffOptions]);
  if (mode === "base-branch" && base) {
    const sha = (await run(["rev-parse", "--verify", "--end-of-options", base + "^{commit}"])).trim();
    commands.set("base-branch", ["diff", ...diffOptions, sha + "...HEAD"]);
  }
  for (const [channel, cmd] of commands) add(channel, pathsOf(await run([...cmd, "--name-only", "-z", "--"])));
  if (includeAll || mode === "unstaged" || mode === "untracked") {
    add("untracked", pathsOf(await run(["ls-files", "--others", "--exclude-standard", "-z", "--"])));
  }

  const seen = new Set(changes.map(change => change.file));
  const sections: string[] = [];
  const spans: { file: string; channel: Channel; from: number; to: number }[] = [];
  const omitted: string[] = [];
  for (const path of wanted) if (!seen.has(path)) omitted.push(path + "（当前范围无差异或文件已忽略）");
  let used = 0;
  // Reserve space for coverage and the partial-result warning even when the first file is huge.
  const allowance = Math.floor(limit * 0.8);
  for (const [i, { file, channel }] of changes.entries()) {
    if (signal?.aborted) throw new Error("审查已取消。");
    const label = labels[channel] + " " + file;
    if (preferences.skipGenerated && !args.filePath &&
        /(^|\/)(?:dist|build|coverage|out|\.next|node_modules)\/|\.(?:min|generated)\.[^/]+$/i.test(file)) {
      omitted.push(label + "（按设置跳过生成文件）");
      continue;
    }
    if (used >= allowance || i >= MAX_FILES || (!selected.has(file) && selected.size >= maxFiles)) {
      omitted.push(label + "（超出本次预算）");
      continue;
    }
    selected.add(file);
    let patch: string;
    if (channel === "untracked") {
      const stat = await lstat(join(root, file));
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) {
        omitted.push(label + "（非常规文件或超过 4 MiB）");
        continue;
      }
      patch = await run(["diff", "--no-index", ...diffOptions, "--", "/dev/null", file], true);
    } else {
      const cmd = commands.get(channel);
      if (!cmd) throw new Error("缺少审查命令。");
      patch = await run([...cmd, "--", file]);
    }
    if (!patch.trim()) {
      omitted.push(label + "（未取得差异，工作区可能已变化）");
      continue;
    }
    if (/^Binary files |^GIT binary patch/m.test(patch)) omitted.push(label + "（二进制内容）");
    const heading = "\n=== " + label + " ===\n";
    const block = heading + patch;
    const remaining = allowance - used;
    if (block.length > remaining) omitted.push(label + "（差异已截断）");
    sections.push(block.slice(0, remaining));
    if (remaining > heading.length) {
      spans.push({ file, channel, from: used + heading.length, to: used + Math.min(block.length, remaining) });
    }
    used += Math.min(block.length, remaining);
  }

  const coverage = "审查范围 " + mode + (base ? " " + base + "...HEAD" : "") + "，共 " + seen.size + " 个文件。";
  const advice = omitted.length ? "未完整覆盖 " + omitted.length + " 项，请按相同范围传 filePath 补查。\n" : "";
  const list = omitted.map(item => "- " + item).join("\n");
  const space = limit - used - coverage.length - advice.length - 32;
  const summary = list.length > space ? list.slice(0, Math.max(0, space)) + "\n…遗漏清单已截断" : list;
  const body = sections.join("") || (omitted.length ? "" : "当前范围无变更。");
  const text = [coverage, advice + summary, body].filter(Boolean).join("\n");
  // UTF-16 offsets into the actual tool response, so reviewers need not guess paths from Git headers.
  const offset = text.length - body.length;
  return { text, omitted, files: [...seen], mode,
    spans: spans.map(({ file, channel, from, to }) => ({ file, channel, from: from + offset, to: to + offset })) };
}
