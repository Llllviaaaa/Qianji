import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, realpath, stat } from "node:fs/promises";
import { devNull } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ForkPreview } from "./shared.ts";

// Neither Git's index refresh nor a post-checkout hook should change the source checkout.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(name),
));

function git(cwd: string, args: string[], input?: Buffer): Promise<Buffer> {
  return new Promise((accept, reject) => {
    const child = execFile("git", ["--no-optional-locks", "-c", `core.hooksPath=${devNull}`, ...args], {
      cwd, encoding: "buffer", windowsHide: true, timeout: 60_000, maxBuffer: 32 * 1024 * 1024, env,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.toString().trim() || error.message));
      else accept(stdout);
    });
    child.stdin?.on("error", (error) => reject(error));
    child.stdin?.end(input);
  });
}

function inside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
}

function changePatch(repo: string, staged: boolean, head: string) {
  const args = ["diff", "--binary", "--full-index", "--no-ext-diff", "--no-textconv", "--no-renames"];
  return git(repo, staged ? [...args, "--cached", head, "--"] : [...args, "--"]);
}

export async function inspectWorktree(cwd: string) {
  const source = await realpath(cwd);
  const repo = await realpath((await git(source, ["rev-parse", "--show-toplevel"])).toString().trimEnd());
  if (!inside(repo, source)) throw new Error("无法确定工作区在仓库中的相对位置。");
  const head = (await git(repo, ["rev-parse", "--verify", "HEAD"]).catch(() => {
    throw new Error("尚未找到 HEAD，请先确认仓库已有初始提交。");
  })).toString().trim();
  const status = await git(repo, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
  const entries = status.toString().split("\0").filter(Boolean);
  const changes = entries.map((entry) => ({ status: entry.slice(0, 2), path: entry.slice(3) }));
  let reason = changes.some(({ status }) => /U|AA|DD/.test(status))
    ? "存在尚未解决的冲突。请先解决冲突，或仅使用 HEAD。"
    : !Buffer.from(status.toString()).equals(status)
      ? "有非 UTF-8 文件名，无法安全复制。"
      : undefined;
  // A second edit to an already dirty file does not alter porcelain status.
  const hash = createHash("sha256").update(head).update(status);
  if (!reason && changes.length > 0) {
    try {
      for (const staged of [true, false]) {
        hash.update(createHash("sha256").update(await changePatch(repo, staged, head)).digest());
      }
      for (const entry of changes) {
        if (entry.status !== "??") continue;
        const path = resolve(repo, entry.path);
        if (!inside(repo, path) || !(await lstat(path)).isFile() || !inside(repo, await realpath(path))) {
          reason = "无法安全复制链接、嵌套仓库或特殊文件。";
          break;
        }
        const fileHash = createHash("sha256");
        for await (const chunk of createReadStream(path)) fileHash.update(chunk);
        hash.update(fileHash.digest());
      }
    } catch {
      reason = "文件无法读取或差异超过 32 MiB，仅可从当前提交分叉。";
    }
  }
  const preview: ForkPreview = {
    head, revision: hash.update(reason ?? "").digest("hex"),
    count: changes.length, files: changes.slice(0, 100), reason,
  };
  return { repo, subdir: relative(repo, source), preview, changes };
}

type WorktreePlan = Awaited<ReturnType<typeof inspectWorktree>>;

async function copyUntracked(repo: string, target: string, path: string): Promise<void> {
  const from = resolve(repo, path);
  const to = resolve(target, path);
  if (!inside(repo, from) || !inside(target, to) || path.split(/[\\/]/).some(part => part.toLowerCase() === ".git")) {
    throw new Error(`文件不在工作树内，无法复制 ${path}`);
  }
  if (!(await lstat(from)).isFile() || !inside(repo, await realpath(from))) {
    throw new Error(`无法复制链接、嵌套仓库或特殊文件 ${path}`);
  }
  // A parent path in HEAD may be a symlink. Never mkdir or copy through one.
  let cursor = target;
  for (const part of relative(target, dirname(to)).split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    await mkdir(cursor).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    if (!(await lstat(cursor)).isDirectory()) throw new Error(`工作树路径冲突 ${path}`);
  }
  await copyFile(from, to, constants.COPYFILE_EXCL);
}

async function copyChanges(plan: WorktreePlan, target: string): Promise<void> {
  for (const staged of [true, false]) {
    const patch = await changePatch(plan.repo, staged, plan.preview.head);
    if (patch.length > 0) {
      await git(target, ["apply", "--whitespace=nowarn", ...(staged ? ["--index"] : []), "-"], patch);
    }
  }
  for (const entry of plan.changes) {
    if (entry.status === "??") await copyUntracked(plan.repo, target, entry.path);
  }
  const [before, after] = await Promise.all([inspectWorktree(plan.repo), inspectWorktree(target)]);
  if (before.preview.revision !== plan.preview.revision || after.preview.revision !== plan.preview.revision) {
    throw new Error("未提交文件清单已变化或未完整复制，请重新预览。");
  }
}

/** The only cleanup targets are the new random worktree and its own unchanged branch. */
export async function withWorktree<T>(
  dataDir: string, plan: WorktreePlan, copy: boolean,
  commit: (cwd: string, branch: string) => Promise<T>,
): Promise<T> {
  if (copy && plan.preview.reason) throw new Error(plan.preview.reason);
  const root = join(await realpath(dataDir), "worktrees");
  if (inside(plan.repo, root)) throw new Error("千机工作树目录位于当前仓库中，无法安全分叉。");
  await mkdir(root, { recursive: true });
  const base = await realpath(root);
  if (inside(plan.repo, base)) throw new Error("工作树目录指向当前仓库，无法安全分叉。");
  const name = `fork-${randomUUID().slice(0, 12)}`;
  const branch = `qianji/${name}`;
  const target = join(base, name);
  const { head } = plan.preview;
  await git(plan.repo, ["worktree", "add", "--detach", target, head]);
  let branched = false;
  try {
    if (copy) await copyChanges(plan, target);
    const cwd = join(target, plan.subdir);
    if (!(await stat(cwd)).isDirectory() || !inside(target, await realpath(cwd))) {
      throw new Error("当前工作区的子目录不在新工作树中。");
    }
    await git(target, ["switch", "-c", branch]);
    branched = true;
    return await commit(cwd, branch);
  } catch (error) {
    try {
      await git(plan.repo, ["worktree", "remove", "--force", target]);
      if (branched) await git(plan.repo, ["update-ref", "-d", `refs/heads/${branch}`, head]);
    } catch (cleanup) {
      throw new Error(`${String(error)}。回收工作树失败，请检查 ${target} 与 ${branch}（${String(cleanup)}）。`, { cause: cleanup });
    }
    throw error;
  }
}
