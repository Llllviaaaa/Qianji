import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { devNull } from "node:os";
import type { Delta } from "./shared.ts";

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(key)));
function readWorktreeGit(cwd: string, signal: AbortSignal) {
  return (...args: string[]): Promise<string> => new Promise((accept, reject) => {
    execFile("git", ["--no-optional-locks", "--literal-pathspecs", "-c", "core.hooksPath=" + devNull,
      "-c", "core.fsmonitor=false", ...args], {
      cwd, signal, env, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 15000, encoding: "buffer",
    }, (error, stdout) => {
      if (error) return reject(new Error("读取 Git 失败。请确认两个工作树仍在本机、有共同历史，且文件清单未超过 8 MiB。"));
      const text = stdout.toString("utf8");
      if (!Buffer.from(text).equals(stdout)) return reject(new Error("路径无法按 UTF-8 显示，已停止对比。"));
      accept(text.replace(/\r?\n$/, ""));
    });
  });
}

async function identity(cwd: string, signal: AbortSignal) {
  const git = readWorktreeGit(cwd, signal);
  const root = await realpath(await git("rev-parse", "--show-toplevel"));
  const common = await realpath(await git("rev-parse", "--path-format=absolute", "--git-common-dir"));
  const run = readWorktreeGit(root, signal);
  const head = await run("rev-parse", "--verify", "HEAD");
  return { run, head, root, common };
}

export function summarizeWorktreeDiff(records: string, others: string) {
  const files = new Map<string, Delta>();
  let added = 0;
  let removed = 0;
  for (const row of records.split("\0").filter(Boolean)) {
    const match = row.match(/^(\d+|-)\t(\d+|-)\t([\s\S]+)$/);
    if (!match) throw new Error("无法识别 Git 变更记录，请确认冲突已经解决。");
    const path = match[3];
    if (files.has(path)) throw new Error("发现重复变动，请先检查未合并的文件。");
    if (match[1] === "-" || match[2] === "-") files.set(path, { kind: "binary", path });
    else {
      const plus = Number(match[1]);
      const minus = Number(match[2]);
      added += plus;
      removed += minus;
      files.set(path, { kind: "tracked", path, added: plus, removed: minus });
    }
  }
  const names = others.split("\0").filter(Boolean);
  for (const path of names) {
    if (files.has(path)) throw new Error("同一路径同时存在删除和未跟踪文件，请核对暂存状态后重试。");
    files.set(path, { kind: "untracked", path });
  }
  return { files, added, removed, untracked: names.length };
}

async function stats(tree: Awaited<ReturnType<typeof identity>>, base: string) {
  const { run, head } = tree;
  const [tracked, others, branch, count, conflicts] = await Promise.all([
    run("diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--numstat", "-z", base, "--"),
    run("ls-files", "--others", "--exclude-standard", "-z"), run("branch", "--show-current"),
    run("rev-list", "--count", base + ".." + head), run("ls-files", "--unmerged", "-z"),
  ]);
  if (conflicts) throw new Error("存在未解决的冲突，请处理后重试。");
  if (await run("rev-parse", "--verify", "HEAD") !== head) throw new Error("读取期间提交已变化，请刷新重试。");
  const { files, ...totals } = summarizeWorktreeDiff(tracked, others);
  return { files, summary: { head, branch: branch || "HEAD", commits: Number(count), count: files.size, ...totals } };
}

export async function compareDirectories(original: string, current: string, signal: AbortSignal) {
  const [a, b] = await Promise.all([identity(original, signal), identity(current, signal)]);
  if (a.common !== b.common) throw new Error("两个目录不属于同一个 Git 仓库。");
  if (a.root === b.root) throw new Error("这两个会话共用工作目录。请先从回复分叉到新工作树。");
  const ancestor = await a.run("merge-base", a.head, b.head);
  const [left, right] = await Promise.all([stats(a, ancestor), stats(b, ancestor)]);
  const paths = [...new Set([...left.files.keys(), ...right.files.keys()])];
  const both = (p: string) => left.files.has(p) && right.files.has(p);
  const common = paths.filter(both).length;
  paths.sort((x, y) => Number(both(y)) - Number(both(x)) || x.localeCompare(y));
  const files = paths.slice(0, 300).map(path => ({ path, left: left.files.get(path), right: right.files.get(path) }));
  return { ancestor, common, total: paths.length, files, source: left.summary, fork: right.summary };
}
