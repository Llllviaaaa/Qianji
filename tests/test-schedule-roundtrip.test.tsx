import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { nextRunAfter, validateTask } from "../packages/schedule/src/core.ts";
import { runFromHost, scheduleClient, taskFromHost, taskToHost } from "../src/lib/scheduleClient";
import { harnessRuntimes } from "../src/lib/harnessRuntime";
import { parseNaturalScheduleInput } from "../src/builtin-plugins/bot-mode/botScheduleParser";
import { BotScheduledNlQuickBar } from "../src/builtin-plugins/bot-mode/BotScheduledEditorPane";
import { parseLocalRunAt, toDatetimeLocalValue } from "../src/builtin-plugins/bot-mode/scheduleLocalTime";
import { duplicateTask, needsAttention, workspaceName } from "../src/components/schedule/scheduleView";

const now = new Date(2026, 11, 12, 21, 30).getTime();
const base = {
  id: "task", name: "检查", prompt: "检查文档", cwd: "/new", scope: "agent" as const,
  model: { provider: "test", model: "sample" }, hour: 9, minute: 0, weekday: 1,
  permissionMode: "ask" as const, enabled: true, lastStatus: "" as const, lastMessage: "",
};

describe("schedule editing keeps the saved timing and historic data", () => {
  it("requests the task list only once for an empty overview and surfaces RPC failures", async () => {
    const call = vi.spyOn(harnessRuntimes, "call");
    try {
      call.mockResolvedValueOnce({ tasks: [] }).mockResolvedValueOnce({ runs: [] });
      expect(await scheduleClient.overview()).toEqual({ tasks: [], runs: [] });
      expect(call.mock.calls.map(([method]) => method)).toEqual(["schedule.list", "schedule.runs"]);
      call.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ runs: [] });
      await expect(scheduleClient.overview()).rejects.toThrow("offline");
    } finally {
      call.mockRestore();
    }
  });

  it("labels only the actual default workspace even if a project is called quick-chat", () => {
    expect(workspaceName("/repos/quick-chat", "/data/quick-chat")).toBe("quick-chat");
    expect(workspaceName("/data/chat/", "/data/chat")).toBe("默认工作区");
  });

  it("copies the task configuration without inheriting history or activating another run", () => {
    const task = { ...base, frequency: "once" as const, runAt: now, lastRunAt: now,
      lastStatus: "timed-out" as const, lastMessage: "failed", nextRunAt: now + 123 };
    expect(duplicateTask(task)).toMatchObject({
      id: "", enabled: false, name: "检查（副本）", prompt: base.prompt, model: base.model,
      runAt: null, lastStatus: "", lastRunAt: null, nextRunAt: null, lastMessage: "",
    });
    expect(task.enabled).toBe(true);
    expect(needsAttention(task.lastStatus)).toBe(true);
    expect(needsAttention("interrupted")).toBe(true);
    expect(needsAttention("cancelled")).toBe(false);
  });

  it.each([5, 7, 30])("round trips %i minutes and calculates the actual next run", (intervalMinutes) => {
    const task = { ...base, frequency: "interval" as const, intervalMinutes };
    const stored = validateTask(taskToHost(task));
    expect(nextRunAfter(stored, now)).toBe(now + intervalMinutes * 60_000);
    expect(taskFromHost(stored)).toMatchObject(task);
    expect(taskToHost(taskFromHost(stored))).toMatchObject({ intervalMinutes, scope: "agent", model: base.model });
  });

  it("keeps the selected local date, not just an hour of day", () => {
    const runAt = new Date(2026, 11, 14, 23, 45).getTime();
    const input = toDatetimeLocalValue(runAt);
    expect(input).toBe("2026-12-14T23:45");
    expect(parseLocalRunAt(input)).toBe(runAt);
    expect(parseLocalRunAt("2026-02-30T23:45")).toBeUndefined();
    expect(parseLocalRunAt("")).toBeUndefined();
    const task = { ...base, frequency: "once" as const, runAt };
    expect(taskFromHost(validateTask(taskToHost(task)))).toMatchObject(task);
  });

  it("prefers the historic workspace and labels fallback only for legacy runs", () => {
    const run = { id: "r", taskId: "task", taskName: "旧名称", trigger: "manual" as const,
      status: "success" as const, startedAt: now, output: "" };
    const task = { ...base, frequency: "daily" as const };
    expect(runFromHost({ ...run, cwd: "/old" }, task)).toMatchObject({ cwd: "/old", taskName: "旧名称" });
    expect(runFromHost({ ...run, cwd: "/old" }, undefined).cwd).toBe("/old");
    expect(runFromHost(run, task)).toMatchObject({ cwd: "/new", cwdFromCurrentTask: true });
  });
});

describe("Bot schedule requests", () => {
  it.each([
    ["明晚八点提醒我喝水", new Date(2026, 11, 13, 20).getTime()],
    ["明天下午三点半提醒我喝水", new Date(2026, 11, 13, 15, 30).getTime()],
    ["两小时后提醒我喝水", now + 120 * 60_000],
    ["半小时后提醒我喝水", now + 30 * 60_000],
    ["120分钟后提醒我喝水", now + 120 * 60_000],
  ] as const)("recognizes %s as one reminder", (input, runAt) => {
    expect(parseNaturalScheduleInput(input, now)).toMatchObject({
      matched: true, frequency: "once", runAt, cleanPrompt: "提醒我喝水", nameSuggestion: "喝水",
    });
  });

  it("takes the whole weekday range before matching a single weekday", () => {
    expect(parseNaturalScheduleInput("周一到周五早上9点提醒我打卡", now)).toMatchObject({
      matched: true, frequency: "weekdays", hour: 9, minute: 0, nameSuggestion: "打卡", cleanPrompt: "提醒我打卡",
    });
  });

  it.each([
    ["每天早上9点帮我整理今天的待办", "daily", 9, "帮我整理今天的待办"],
    ["每周五下午5点汇总下周一的日程", "weekly", 17, "汇总下周一的日程"],
    ["每个工作日早上八点检查明天的会议", "weekdays", 8, "检查明天的会议"],
    ["每天9点列出2小时后开始的会议", "daily", 9, "列出2小时后开始的会议"],
    ["每天9点通知我今天3pm的安排", "daily", 9, "通知我今天3pm的安排"],
    ["明天上午9点汇总今天的会议", "once", 9, "汇总今天的会议"],
    ["每小时整理2小时后到期的事项", "hourly", 0, "整理2小时后到期的事项"],
    ["每天早上9点汇总每15分钟的记录", "daily", 9, "汇总每15分钟的记录"],
  ] as const)("preserves the briefing text in %s", (input, frequency, hour, cleanPrompt) => {
    expect(parseNaturalScheduleInput(input, now)).toMatchObject({ matched: true, frequency, hour, cleanPrompt });
  });

  it.each([
    ["把明天9点的会议半小时后提醒我", "把明天9点的会议提醒我"],
    ["请整理今天上午10点的会议记录，30分钟后发给我", "请整理今天上午10点的会议记录，发给我"],
  ])("keeps the event date in a delayed reminder: %s", (input, cleanPrompt) => {
    expect(parseNaturalScheduleInput(input, now)).toMatchObject({
      matched: true, frequency: "once", runAt: now + 30 * 60_000, cleanPrompt,
    });
  });

  it.each([
    "开会", "每天25点打卡", "每天10:99检查", "每2分钟打卡", "下周一早上九点开会",
    "明天开始每天9点整理会议", "请每周一和周五上午9点打卡", "每天9点和下午5点打卡",
    "每周一上午9点、周三上午10点分别提醒我开会", "明天9点和后天10点各提醒我",
    "半小时后和一小时后提醒我", "每小时和每天9点打卡", "每天整理9点的会议",
    "明天9点开始每天9点打卡", "2小时后开始每天9点打卡",
  ])("does not create an unrelated daily task for %s", (nlText) => {
    expect(parseNaturalScheduleInput(nlText, now).matched).toBe(false);
    const html = renderToStaticMarkup(createElement(BotScheduledNlQuickBar, {
      nlText, onChangeNlText: () => undefined, onQuickCreate: () => undefined, onOpenAdvanced: () => undefined,
    }));
    expect(html).toContain("未能识别时间");
    expect(html).toMatch(/disabled=""[^>]*>立即创建/);
  });
});
