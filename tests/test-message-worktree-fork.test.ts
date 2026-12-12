import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context, Service } from "@deepseek-ai/cordis";
import { AgentLoop } from "@qianji/agent-loop";
import { mergeAssistantTurn } from "@qianji/protocol";
import type { RpcHandler } from "@qianji/rpc";
import { afterEach, describe, expect, it } from "vitest";
import { corePlugins } from "../packages/host/src/agent-plugins.ts";
import { createHost } from "../packages/host/src/host.ts";
import worktreeFork from "../plugins/worktree-fork/host.ts";
import worktreeCompare from "../plugins/worktree-compare/host.ts";
import { compareDirectories, summarizeWorktreeDiff } from "../plugins/worktree-compare/gitStats.ts";
import type { Comparison } from "../plugins/worktree-compare/shared.ts";
import { CREATE_FORK, PREVIEW_FORK, type ForkPreview, type ForkResult } from "../plugins/worktree-fork/shared.ts";
import { inspectWorktree, withWorktree } from "../plugins/worktree-fork/worktree.ts";
import { assistantMessageOf, completeAssistant, startAssistant } from "../src/lib/transcript";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const release of cleanup.splice(0).reverse()) await release();
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, windowsHide: true, encoding: "utf8" });
}

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "qj-fork-"));
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const repo = join(root, "项目 with spaces");
  const cwd = join(repo, "sub");
  const dataDir = join(root, "host");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(dataDir);
  git(repo, "init", "-q");
  git(repo, "config", "core.autocrlf", "false");
  writeFileSync(join(cwd, "f.txt"), "base\n");
  writeFileSync(join(repo, ".gitignore"), "*.secret\n");
  git(repo, "add", ".");
  git(repo, "-c", "user.email=test@example.org", "-c", "user.name=Test", "commit", "--no-gpg-sign", "-qm", "initial");
  writeFileSync(join(cwd, "f.txt"), "staged\n");
  git(repo, "add", ".");
  writeFileSync(join(cwd, "f.txt"), "working\n");
  writeFileSync(join(repo, "新的 文件.bin"), Buffer.from([0, 1, 255]));
  writeFileSync(join(repo, "private.secret"), "secret");

  const handlers = new Map<string, RpcHandler>();
  class Rpc extends Service {
    static provide = "rpc";
    constructor(ctx: Context) { super(ctx, "rpc"); }
    method(name: string, handler: RpcHandler) {
      handlers.set(name, handler);
      return () => { handlers.delete(name); };
    }
  }
  const host = createHost({ dataDir, version: "test", plugins: [...corePlugins(), [AgentLoop], [Rpc], [worktreeFork], [worktreeCompare]] });
  await host.start();
  cleanup.push(() => host.stop());
  const source = host.ctx.sessions.create({ cwd, model: { provider: "scripted", model: "m" } });
  source.append("custom", { ns: "qianji-permissions", data: { permission: "full-access" } });
  source.append("custom", { ns: "permission-grants", data: { always: true } });
  source.append("user", { content: [{ type: "text", text: "one" }] });
  const answer = source.append("assistant", {
    content: [{ type: "text", text: "answer" }], model: { provider: "scripted", model: "m" },
    stop: "stop", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  });
  source.append("user", { content: [{ type: "text", text: "later" }] });
  const call = async <T>(name: string, params = {}): Promise<T> => {
    const handler = handlers.get(name);
    if (!handler) throw new Error("Missing " + name);
    return await handler({ sessionId: source.id, seq: answer.seq, ...params }, {
      signal: new AbortController().signal, notify: () => {},
    }) as T;
  };
  return { host, source, repo, cwd, dataDir, answer, call };
}

describe("worktree-compare", () => {
  it("checks ancestry and compares committed, dirty and untracked paths without their contents or pre-fork usage", async () => {
    const { call, host, repo, source } = await setup();
    await expect(call("worktreeCompare.get")).rejects.toThrow("分叉会话");
    const { revision, head } = await call<ForkPreview>(PREVIEW_FORK);
    const { sessionId, cwd } = await call<ForkResult>(CREATE_FORK, { revision, copy: false });
    const fork = await host.ctx.sessions.get(sessionId);
    if (!fork) throw new Error("missing session");
    writeFileSync(join(cwd, "f.txt"), "not leaked\nsecond line\n");
    git(cwd, "add", ".");
    git(cwd, "-c", "user.email=test@example.org", "-c", "user.name=Test", "commit", "--no-gpg-sign", "-qm", "changed");
    fork.append("tool-call", { name: "bash", callId: "x", args: { command: "npm test -- some-name" } });
    fork.append("tool-result", { name: "bash", callId: "x", isError: true, content: [{ type: "text", text: "private log" }] });
    source.append("tool-call", { name: "bash", callId: "y", args: { command: "echo npm test" } });
    const result = await call<Comparison>("worktreeCompare.get", { sessionId, cwd: "invalid", other: "untrusted" });
    expect(result.ancestor).toBe(head);
    expect(result.common).toBe(1);
    expect(result.total).toBe(2);
    expect(result.fork).toMatchObject({ commits: 1, added: 2, removed: 1, metrics: { turns: 0, checks: [{ type: "test", result: "error" }] } });
    expect(result.source).toMatchObject({ commits: 0, added: 1, removed: 1, untracked: 1, metrics: { turns: 0, checks: [] } });
    expect(JSON.stringify(result)).not.toMatch(/not leaked|private log|some-name|private.secret/);
    expect(git(repo, "show", ":sub/f.txt")).toBe("staged\n");
    await host.ctx.sessions.delete(source.id);
    await expect(call("worktreeCompare.get", { sessionId })).rejects.toThrow("原会话");
  }, 15000);

  it("rejects unrelated repositories, same checkouts, and ambiguous duplicate paths", async () => {
    const left = await setup();
    const right = await setup();
    const signal = new AbortController().signal;
    await expect(compareDirectories(left.repo, right.repo, signal)).rejects.toThrow("同一个 Git");
    await expect(compareDirectories(left.repo, left.cwd, signal)).rejects.toThrow("共用");
    expect(() => summarizeWorktreeDiff("0\t1\tfile\0", "file\0")).toThrow("同一路径");
    const stats = summarizeWorktreeDiff("-\t-\tbinary\0" + "4\t1\tnew\tname\0", "文本\0");
    expect(stats.files.get("binary")?.kind).toBe("binary");
    expect(stats.files.get("new\tname")?.added).toBe(4);
    expect(stats.files.get("文本")?.kind).toBe("untracked");
  });
});

describe("worktree-fork", () => {
  it("forks exactly through the selected final answer, without copying approvals or dirty files by default", async () => {
    const { call, repo, host, source, answer } = await setup();
    const persisted = assistantMessageOf(answer);
    const live = completeAssistant(startAssistant([], 1), persisted)[0];
    expect(mergeAssistantTurn([{ ...live, entryId: "1" }, live]).entryId).toBe(String(answer.seq));
    const preview = await call<ForkPreview>(PREVIEW_FORK);
    expect(preview.count).toBe(2);
    const result = await call<ForkResult>(CREATE_FORK, { revision: preview.revision, copy: false });
    const child = await host.ctx.sessions.get(result.sessionId);
    expect(child?.header.forkedFrom).toEqual({ sessionId: source.id, seq: answer.seq });
    expect(child?.header.cwd).toBe(result.cwd);
    expect(child?.events.map(event => event.type)).toEqual(["model", "user", "assistant", "label"]);
    expect(child?.events.map(event => event.seq)).toEqual([1, 2, 3, 4]);
    expect(source.lastSeq).toBe(answer.seq + 1);
    expect(git(result.cwd, "branch", "--show-current").trim()).toBe(result.branch);
    expect(git(result.cwd, "rev-parse", "HEAD").trim()).toBe(preview.head);
    expect(readFileSync(join(result.cwd, "f.txt"), "utf8")).toBe("base\n");
    expect(git(result.cwd, "status", "--porcelain")).toBe("");
    expect(git(repo, "show", ":sub/f.txt")).toBe("staged\n");
  });

  it("keeps staged and unstaged edits separate, handles Unicode and binary files, and preserves source", async () => {
    const { call, repo, cwd } = await setup();
    const preview = await call<ForkPreview>(PREVIEW_FORK);
    const before = git(repo, "status", "--porcelain");
    const result = await call<ForkResult>(CREATE_FORK, { revision: preview.revision, copy: true });
    expect(git(result.cwd, "show", ":sub/f.txt")).toBe("staged\n");
    expect(readFileSync(join(result.cwd, "f.txt"), "utf8")).toBe("working\n");
    expect(readFileSync(join(result.cwd, "..", "新的 文件.bin"))).toEqual(Buffer.from([0, 1, 255]));
    expect(existsSync(join(result.cwd, "..", "private.secret"))).toBe(false);
    writeFileSync(join(result.cwd, "f.txt"), "independent");
    expect(readFileSync(join(cwd, "f.txt"), "utf8")).toBe("working\n");
    expect(git(repo, "status", "--porcelain")).toBe(before);
    expect(git(repo, "show", ":sub/f.txt")).toBe("staged\n");
  });

  it("rejects stale listings, non-answer events and rewound history, rolling back a failed session creation", async () => {
    const { call, source, repo, dataDir, cwd } = await setup();
    const before = git(repo, "worktree", "list", "--porcelain");
    const branches = git(repo, "branch", "--list");
    await expect(call(PREVIEW_FORK, { seq: 4 })).rejects.toThrow("已完成");
    const preview = await call<ForkPreview>(PREVIEW_FORK);
    writeFileSync(join(cwd, "f.txt"), "changed again\n");
    await expect(call(CREATE_FORK, { revision: preview.revision, copy: true })).rejects.toThrow("重新预览");
    writeFileSync(join(cwd, "f.txt"), "working\n");
    writeFileSync(join(repo, "新的 文件.bin"), Buffer.from([0, 2, 255]));
    await expect(call(CREATE_FORK, { revision: preview.revision, copy: true })).rejects.toThrow("重新预览");
    writeFileSync(join(repo, "more"), "new");
    await expect(call(CREATE_FORK, { revision: preview.revision, copy: true })).rejects.toThrow("重新预览");
    source.append("rewind", { toSeq: 2 });
    await expect(call(PREVIEW_FORK)).rejects.toThrow("已完成");
    await expect(withWorktree(dataDir, await inspectWorktree(cwd), false, async () => {
      throw new Error("storage failed");
    })).rejects.toThrow("storage failed");
    expect(git(repo, "worktree", "list", "--porcelain")).toBe(before);
    expect(git(repo, "branch", "--list")).toBe(branches);
  });
});
