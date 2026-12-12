import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubReader, GitHubReadError, type Observation } from "../plugins/pr-watch/github.ts";
import { Inbox } from "../plugins/pr-watch/inbox.ts";
import { buildRepairDraft, comparisonUrl, parsePull } from "../plugins/pr-watch/shared.ts";
import { PullCard } from "../plugins/pr-watch/client.tsx";
import { verifyPluginDirectory } from "../packages/host/src/plugin-verify.ts";

const sha = "a".repeat(40);
const key = "qianji/demo#7";
const directory: string[] = [];
function dataDir() {
  const path = mkdtempSync(join(tmpdir(), "qj-pr-watch-"));
  directory.push(path);
  return path;
}
afterEach(() => {
  for (const dir of directory.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
});

describe("PR 收件箱（离线）", () => {
  it("verifies the plugin's own Host and Client entries, and rejects arbitrary hosts and API paths", async () => {
    const report = await verifyPluginDirectory(resolve("plugins/pr-watch"));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(parsePull("https://github.com/Qianji/Demo/pull/7")).toBe(key);
    for (const bad of ["https://github.com.evil/a/b/pull/7", "a/..#7", "owner/repo#1;cmd", "a/b#-2", "a/b#3?a=1"]) {
      expect(() => parsePull(bad)).toThrow();
    }
  });

  it("only makes fixed gh GET requests, handles mixed checks and discussions and never requests run logs", async () => {
    const lines = (...objects: object[]) => objects.map(obj => JSON.stringify(obj)).join("\n");
    const run = vi.fn(async (args: string[]) => {
      expect(args.slice(0, 5)).toEqual(["api", "--hostname", "github.com", "--method", "GET"]);
      const path = args[5];
      expect(path).not.toMatch(/\/logs|\/auth|token/);
      if (path === "user") return lines({ login: "dev-1" });
      if (path.startsWith("search/issues?")) return lines({ url: "https://github.com/qianji/demo/pull/7" });
      if (path.endsWith("/pulls/7")) return lines({ sha, state: "open", merged: false });
      expect(args).toContain("--paginate");
      if (path.includes("/check-runs?")) return lines({ id: 2, conclusion: "failure" }, { id: 3, conclusion: "success" });
      if (path.includes("/statuses?")) return lines(
        { id: 7, state: "success", context: "build" }, { id: 6, state: "failure", context: "build" },
        { id: 8, state: "error", context: "lint" },
      );
      if (path.includes("/issues/7/comments?")) return lines({ id: 4 });
      if (path.includes("/pulls/7/comments?")) return lines({ id: 5 });
      if (path.includes("/pulls/7/reviews?")) return lines({ id: 9 });
      throw new Error("unexpected API call");
    });
    const reader = new GitHubReader(run);
    const signal = new AbortController().signal;
    expect(await reader.mine(signal)).toEqual([key]);
    expect((await reader.observe(key, signal)).events).toEqual([
      { kind: "check", id: 2 }, { kind: "status", id: 8 }, { kind: "comment", id: 4 },
      { kind: "inline", id: 5 }, { kind: "review", id: 9 },
    ]);
    expect(run).toHaveBeenCalledTimes(8);
    await expect(reader.observe("a/b#1;command", signal)).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(8);
    expect(await reader.mine(signal, true)).toEqual([key]);
    expect(run.mock.calls[1][0][5]).toContain("author:dev-1");
    expect(run.mock.calls.at(-1)?.[0][5]).toContain("review-requested:dev-1");
  });

  it("pins only the displayed version, independently of discussion status and across restarts", async () => {
    const dir = dataDir();
    const data: Observation = { sha, state: "open", events: [{ kind: "check", id: 1 }] };
    const inbox = new Inbox(dir, async () => data);
    await inbox.action("add", key);
    await inbox.action("markVersion", key, sha);
    expect(inbox.list()[0].events[0].read).toBe(false);
    expect(comparisonUrl(inbox.list()[0])).toBeUndefined();
    inbox.dispose();
    const next = new Inbox(dir, async () => data);
    data.sha = "c".repeat(40);
    await next.poll();
    await expect(next.action("markVersion", key, sha)).rejects.toThrow("版本已变");
    await next.action("read", key);
    const row = next.list()[0];
    expect(comparisonUrl(row)).toBe("https://github.com/qianji/demo/compare/" + sha + ".." + data.sha);
    expect(renderToStaticMarkup(createElement(PullCard, { row, busy: false, run: vi.fn() }))).toContain("复制版本对比链接");
    await next.action("markVersion", key, data.sha);
    expect(comparisonUrl(next.list()[0])).toBeUndefined();
  });

  it("baselines discussions, persists read/paused state, deduplicates across polls and restarts, and stops on merge", async () => {
    const dir = dataDir();
    const data: Observation = { sha, state: "open", events: [{ kind: "comment", id: 3 }, { kind: "check", id: 7 }] };
    const observe = vi.fn(async () => data);
    const before = new Inbox(dir, observe);
    await before.action("add", key);
    expect(before.list()[0].events.map(event => event.id)).toEqual([7]);
    data.events.push({ kind: "inline", id: 4 });
    await before.poll();
    await before.poll();
    expect(before.list()[0].events.map(event => event.id)).toEqual([4, 7]);
    await before.action("read", key);
    await before.action("pause", key);
    before.dispose();

    const inbox = new Inbox(dir, observe);
    await inbox.poll();
    expect(observe).toHaveBeenCalledTimes(3);
    expect(inbox.list()[0].events.every(event => event.read)).toBe(true);
    data.events.push({ kind: "review", id: 8 });
    await inbox.action("resume", key);
    expect(inbox.list()[0].events.filter(event => !event.read).map(event => event.id)).toEqual([8]);
    data.sha = "b".repeat(40);
    await inbox.poll();
    const row = inbox.list()[0];
    expect(row.events.map(event => event.id)).toEqual([7, 8, 4, 7]);
    expect(row.failures).toBe(1);
    expect(buildRepairDraft(row)).toContain("不要提交、推送");
    expect(buildRepairDraft(row)).toContain(data.sha);
    expect(renderToStaticMarkup(createElement(PullCard, { row, busy: false, run: () => {} }))).toContain("准备修复草稿");
    data.state = "merged";
    await inbox.poll();
    await inbox.poll();
    expect(inbox.list()[0].active).toBe(false);
    expect(observe).toHaveBeenCalledTimes(6);
    await inbox.action("remove", key);
    expect(new Inbox(dir, observe).list()).toEqual([]);
    inbox.dispose();
  });

  it("fences stale responses after pause, coalesces refresh, and refuses to persist raw errors or overwrite corrupt state", async () => {
    const dir = dataDir();
    let finish: (result: Observation) => void = () => {};
    const read = vi.fn(() => new Promise<Observation>(resolve => { finish = resolve; }));
    const inbox = new Inbox(dir, read);
    const request = inbox.action("add", key);
    const again = inbox.action("refresh", key);
    expect(read).toHaveBeenCalledTimes(1);
    await inbox.action("pause", key);
    expect(read.mock.calls).toHaveLength(1);
    finish({ sha, state: "open", events: [{ kind: "check", id: 12 }] });
    await Promise.all([request, again]);
    expect(inbox.list()[0]).toMatchObject({ active: false, events: [] });
    read.mockRejectedValueOnce(new Error("private gh log + credential"));
    await inbox.action("resume", key);
    const file = join(dir, "pr-watch.json");
    expect(readFileSync(file, "utf8")).not.toContain("private gh log");
    read.mockRejectedValueOnce(new GitHubReadError("未找到 gh。"));
    await inbox.poll();
    expect(inbox.list()[0].problem).toContain("未找到 gh");
    inbox.dispose();
    writeFileSync(file, "{bad");
    expect(() => new Inbox(dir, read)).toThrow("原文件未覆盖");
    expect(readFileSync(file, "utf8")).toBe("{bad");
  });
});
