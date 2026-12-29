import { expect, test } from "vitest";
import { projectAttention, projectTasks } from "../src/builtin-plugins/core-home/recentProjectTask";

const cwd = "D:/试点/门店";
const task = (day: number) => ({ file: `harness:d${day}`, sessionId: "d" + day, messageCount: 1, cwd, updatedAt: day });
const failure = (day: number) => ({
  sessionFile: task(day).file, kind: "completion" as const, read: false, outcome: "error" as const, cwd,
});

test("90 days of project history prioritize outstanding approvals over unanswered failures and newer chats", () => {
  const catalog = Array.from({ length: 90 }, (_, i) => task(i + 1));
  const tasks = projectTasks([...catalog, { ...task(91), cwd: "D:/另一个/门店" }], "d:\\试点\\门店");
  const attention = projectAttention(tasks, [task(91).file, task(71).file, task(4).file, task(4).file],
    [task(4).file, task(71).file, task(34).file], [
      failure(91), { ...failure(80), cwd: "D:/另一个/门店" }, failure(71), failure(34),
      { ...failure(30), outcome: "max-turns" }, { ...failure(15), outcome: "unknown" }, failure(1),
    ]);
  expect([...attention]).toEqual([
    [task(4), "待确认"], [task(71), "待确认"], [task(1), "任务失败"], [task(15), "待核对"], [task(30), "未完成"],
  ]);
  expect(tasks[0]).toEqual(task(90));
  expect(projectAttention([], [task(4).file], [], [failure(1)]).size).toBe(0);
});

test("no reminders for old approvals, stopped tasks or superseded failures", () => {
  const tasks = projectTasks([task(1), task(2), task(3), task(4), task(5)], cwd);
  const attention = projectAttention(tasks, [], [], [
    { ...failure(5), outcome: "done" }, failure(5), { ...failure(4), read: true }, failure(4),
    { ...failure(3), outcome: "aborted" }, { ...failure(2), kind: "question" }, { ...failure(1), kind: "approval" },
  ]);
  expect(attention.size).toBe(0);
});
