import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCodeReviewCommand, buildCodeReviewPrompt, CODE_REVIEW_MODES, codeReviewArgs, deriveLatestCodeReviewComments,
  parseReviewArgs, reviewScopeForFilter, type CodeReviewScope,
} from "@qianji/protocol";
import { readReviewDiff } from "../plugins/code-review/gitReview";
import { sessionReviewPaths } from "../plugins/code-review/host";
import { groupReviewComments } from "../src/builtin-plugins/code-review/commentOwnership";
import type { SessionEvent } from "@qianji/session";

const repos: string[] = [];
afterEach(() => {
  for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "qj-review-"));
  repos.push(cwd);
  const git = (...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false",
    "-c", "user.name=QJTest", "-c", "user.email=test@example.invalid", ...args], { cwd, windowsHide: true, stdio: "pipe" });
  const write = (file: string, data: string | Buffer) => writeFileSync(join(cwd, file), data);
  git("init", "-b", "main");
  git("config", "core.autocrlf", "false");
  write("both.txt", "initial\n");
  write("work.txt", "initial\n");
  write(".gitignore", "ignored*\n");
  git("add", ".");
  git("commit", "-m", "baseline");
  git("checkout", "-b", "feature");
  write("branch.txt", "branch-only\n");
  git("add", ".");
  git("commit", "-m", "feature");
  write("both.txt", "staged-only\n");
  git("add", "both.txt");
  write("both.txt", "new-worktree\n");
  write("work.txt", "unstaged-only\n");
  mkdirSync(join(cwd, "docs"));
  write("docs/新 文件.txt", "untracked-only\n");
  write("ignored.txt", "ignored-secret\n");
  return { cwd, write, git };
}

describe("review plugin scope contract", () => {
  it("resolves each panel filter to the same command, prompt parameters and isolated comment group", () => {
    const scopes = CODE_REVIEW_MODES.map(mode => reviewScopeForFilter(mode, "main", ["work.txt", "both.txt", "work.txt"]));
    const messages: Array<{ role: string; id: string; content: string }> = [];
    for (const scope of scopes) {
      if (!scope) throw new Error("no scope");
      const command = buildCodeReviewCommand(scope);
      expect(parseReviewArgs(command.slice("/review".length))).toEqual(scope);
      expect(buildCodeReviewPrompt(scope)).toContain(JSON.stringify(codeReviewArgs(scope)));
      messages.push({ id: command, role: "user", content: command });
      messages.push({ id: scope.mode, role: "assistant", content:
        '::code-comment{title="finding" body="proof" file="both.txt" start=2}' });
    }
    messages.push({ id: "unrelated", role: "user", content: "现在做别的" });
    messages.push({ id: "extra", role: "assistant", content: '::code-comment{title="unrelated" body="a" file="b"}' });
    for (const scope of scopes) {
      expect(deriveLatestCodeReviewComments(messages, scope).map(c => c.messageId)).toEqual([scope?.mode]);
    }
    expect(deriveLatestCodeReviewComments(messages, { mode: "session", files: ["work.txt"] })).toEqual([]);
    expect(deriveLatestCodeReviewComments(messages, { mode: "base-branch", baseBranch: "main2" })).toEqual([]);
    expect(reviewScopeForFilter("session", null, [])).toBeNull();
    expect(reviewScopeForFilter("base-branch", null, [])).toBeNull();
    expect(parseReviewArgs("main")).toEqual(parseReviewArgs("--base main"));
    expect(() => parseReviewArgs("--unknown")).toThrow();
    expect(() => parseReviewArgs("--session")).toThrow();
    expect(() => parseReviewArgs("--file ../outside")).toThrow();
  });

  it("never duplicates a finding across suffix matches or two versions of a patch", () => {
    const messages = [
      { id: "q", role: "user", content: "/review" },
      { id: "a", role: "assistant", content: [
        '::code-comment{title="new" body="new file" file="src/a.ts" start=1}',
        '::code-comment{title="ambiguous" body="which version" file="both.ts" start=1}',
        '::code-comment{title="gone" body="old file" file="gone.ts" start=1}',
      ].join("\n") },
    ];
    const comments = deriveLatestCodeReviewComments(messages, { mode: "uncommitted" });
    const grouped = groupReviewComments(comments, ["a.ts", "src/a.ts", "both.ts", "both.ts"], "/repo");
    expect(grouped.byPath.get("src/a.ts")?.map(c => c.title)).toEqual(["new"]);
    expect(grouped.byPath.has("a.ts")).toBe(false);
    expect(grouped.unplaced.map(c => c.title)).toEqual(["ambiguous", "gone"]);
  });

  it("does not mix staged, unstaged, new, session, single-file and branch patches", async () => {
    const { cwd } = fixture();
    const read = async (scope: CodeReviewScope) => readReviewDiff(cwd, codeReviewArgs(scope), 24000);
    const all = await readReviewDiff(cwd, {}, 24000);
    expect(all.omitted).toEqual([]);
    expect(all.text).toContain("+staged-only");
    expect(all.text).toContain("+new-worktree");
    expect(all.text).toContain("+unstaged-only");
    expect(all.text).toContain("+untracked-only");
    expect(all.text).not.toContain("branch-only");
    expect(all.text).not.toContain("ignored-secret");
    const staged = await readReviewDiff(cwd, { stagedOnly: true }, 24000);
    expect(staged.text).toEqual((await read({ mode: "staged" })).text);
    expect(staged.files).toEqual(["both.txt"]);
    expect(staged.text).toContain("+staged-only");
    expect(staged.text).not.toContain("new-worktree");
    const unstaged = await read({ mode: "unstaged" });
    expect(unstaged.text).toContain("-staged-only");
    expect(unstaged.text).not.toContain("+staged-only");
    expect(unstaged.text).toContain("+new-worktree");
    expect(unstaged.text).toContain("+untracked-only");
    const untracked = await read({ mode: "untracked" });
    expect(untracked.files).toEqual(["docs/新 文件.txt"]);
    expect(untracked.text).toContain("+untracked-only");
    const single = await read({ mode: "uncommitted", filePath: "docs/新 文件.txt" });
    expect(single.files).toEqual(untracked.files);
    const session = await read({ mode: "session", files: ["both.txt", "docs/新 文件.txt"] });
    expect(session.text).not.toContain("work.txt");
    expect(session.text).toContain("+staged-only");
    expect(session.text).toContain("+untracked-only");
    const branch = await read({ mode: "base-branch", baseBranch: "main" });
    expect(branch.files).toEqual(["branch.txt"]);
    expect(branch.text).toContain("+branch-only");
    expect(branch.text).not.toContain("new-worktree");
  });

  it("reports omissions, errors and budgets without substituting an all-files review", async () => {
    const { cwd, write } = fixture();
    write("blob.bin", Buffer.from([0, 2, 30]));
    write("huge.txt", "a".repeat(12000));
    const result = await readReviewDiff(cwd, { mode: "untracked" }, 4000);
    expect(result.text.length).toBeLessThanOrEqual(4000);
    expect(result.text).toContain("未完整覆盖");
    expect(result.text).toContain("二进制");
    expect(result.text).toContain("已截断");
    expect(result.omitted.join(" ")).toContain("huge.txt");
    const absent = await readReviewDiff(cwd, { filePath: "absent.txt" }, 4000);
    expect(absent.text).toContain("absent.txt");
    expect(absent.text).not.toContain("工作区干净");
    await expect(readReviewDiff(cwd, { base: "missing" }, 4000)).rejects.toThrow(/Git/);
    await expect(readReviewDiff(cwd, { mode: "session", files: [] }, 4000)).rejects.toThrow();
    await expect(readReviewDiff(cwd, { mode: "session", files: ["a"], filePath: "b" }, 4000)).rejects.toThrow();
    await expect(readReviewDiff(cwd, { mode: "staged", base: "main" }, 4000)).rejects.toThrow();
    await expect(readReviewDiff(cwd, { version: 2 }, 4000)).rejects.toThrow();
  });

  it("uses successful edits in the active session branch, relative to the repository root", () => {
    const cwd = join(tmpdir(), "project");
    const events: SessionEvent[] = [
      { seq: 1, ts: "", type: "tool-call", data: { callId: "a", name: "write", args: { path: "a.ts" } } },
      { seq: 2, ts: "", type: "tool-result", data: { callId: "a", name: "write", content: [], isError: false } },
      { seq: 3, ts: "", type: "tool-call", data: { callId: "b", name: "edit", args: { path: "b.ts" } } },
      { seq: 4, ts: "", type: "tool-result", data: { callId: "b", name: "edit", content: [], isError: false } },
      { seq: 5, ts: "", type: "rewind", data: { toSeq: 2 } },
      { seq: 6, ts: "", type: "tool-call", data: { callId: "c", name: "edit", args: { path: "c.ts" } } },
      { seq: 7, ts: "", type: "tool-result", data: { callId: "c", name: "edit", content: [], isError: true } },
    ];
    expect(sessionReviewPaths(events, cwd, join(cwd, "src"))).toEqual(["src/a.ts"]);
  });
});
