import { expect, test, vi } from "vitest";
import { projectDraftSnapshot, projectTasks } from "../src/builtin-plugins/core-home/recentProjectTask";
import type { SessionInfo } from "../src/types";

test("home drafts follow project boundaries and stable order, without touching unrelated work", () => {
  const task = (id: string, updatedAt: number, cwd = "/Work") => ({
    cwd, updatedAt, sessionId: id, file: "harness:" + id, messageCount: 2,
  }) satisfies SessionInfo;
  const oldest = task("quote", 1);
  const newest = task("contract", 7);
  const second = task("schedule", 2);
  const tasks = projectTasks(Object.freeze([
    oldest, task("other", 22, "/work"), { ...task("bot", 20), file: "bot-harness:bot" },
    { ...task("empty", 15), messageCount: 0 }, second, newest,
  ]), "/Work");
  const drafts = new Set(["schedule", "quote", "other", "bot"]);
  const has = vi.fn((key: string) => drafts.has(key));
  const read = projectDraftSnapshot(tasks, has);
  const before = read();
  expect(has.mock.calls.flat()).toEqual(["contract", "schedule", "quote"]);
  expect(before).toEqual([second, oldest]);
  expect(read()).toBe(before);
  drafts.delete("quote");
  drafts.add("contract");
  expect(read()).toEqual([newest, second]);
  expect(read()).not.toBe(before);
});
