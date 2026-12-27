import { describe, expect, it } from "vitest";
import { appendAttachedFiles } from "@qianji/protocol";
import { recentProjectTask, taskLabel, taskTime } from "../src/builtin-plugins/core-home/recentProjectTask";
import { formatSessionTitle } from "../src/builtin-plugins/core-sidebar/sidebarHelpers";
import { resolveActiveSessionTitle } from "../src/builtin-plugins/core-shell/shellHelpers";
import type { SessionInfo } from "../src/types";

const entry: SessionInfo = {
  cwd: "D:\\交付\\文档", file: "harness:one", sessionId: "one",
  firstMessage: "起草验收单", messageCount: 2, createdAt: "2026-03-04T09:00:00Z",
};

describe("reopening a task from home", () => {
  it("selects by project and recency without mutating the catalog or surfacing empty, Bot or foreign tasks", () => {
    const newTime = Date.parse("2026-03-04T10:00:00Z");
    const another = { ...entry, file: "harness:two", updatedAt: newTime };
    const next = { ...another, updatedAt: newTime + 10 };
    const catalog = Object.freeze([
      entry, { ...next, file: "" }, { ...next, cwd: "D:/交付/文档2" },
      { ...next, file: "bot-harness:three" }, another, { ...next, messageCount: 0 },
    ]);
    expect(recentProjectTask(catalog, "d:/交付/文档/")).toBe(another);
    expect(recentProjectTask(catalog, "")).toBeUndefined();
    expect(recentProjectTask(catalog, "d:/其他/文档")).toBeUndefined();
    expect(recentProjectTask([entry, { ...another, updatedAt: 1 }], entry.cwd)).toBe(entry);
    expect(taskTime({ ...entry, updatedAt: Number.NaN })).toBe(taskTime(entry));
    expect(taskTime({ ...entry, createdAt: "invalid" })).toBe("");
    expect(taskTime({ ...entry, updatedAt: Number.MAX_VALUE })).toBe("");
  });

  it("uses a short prompt, leaving quotes, metadata and the body of the example out of the home label", () => {
    const manifest = [{ fileName: "表格.txt", path: "D:\\工作\\表格.txt" }];
    expect(taskLabel({ ...entry, firstMessage: appendAttachedFiles("", manifest) })).toBe("表格.txt");
    const message = "> 上次讨论\n\n[已关联连接器上下文: 邮件]\n/skill:inspect 复核金额\n\n内部正文";
    expect(taskLabel({ ...entry, firstMessage: appendAttachedFiles(message, manifest) })).toBe("复核金额");
    expect(taskLabel({ ...entry, name: "手动命名" })).toBe("手动命名");
    expect(taskLabel({ ...entry, firstMessage: "找出待办。 小李负责报价。" })).toBe("找出待办。");
  });

  it.each([
    ["请检查 附加的本地文件：- a.txt: D:\\内部\\a.txt", "请检查"],
    ["请检查 附加的本地文件：- a.txt: D:\\内", "请检查"],
    ["D:\\共享 安全\\会前资料.doc", "会前资料.doc"],
    ["> 已折叠引用 内部讨论 继续", ""],
    ["[已关联连接器上下文: 被截断", ""],
    ["https://user:private@example.org/data?key=private", ""],
    ["读一下 https://example.org/data?key=private", ""],
  ])("formats catalog metadata consistently across entry points: %s", (firstMessage, title) => {
    const item = { ...entry, firstMessage };
    expect(taskLabel(item)).toBe(title || "上次对话");
    expect(formatSessionTitle(item)).toBe(title || "新对话");
    expect(resolveActiveSessionTitle({ sessions: [item], sessionFile: item.file, sessionId: item.sessionId,
      sessionName: null, messages: [] })).toBe(title || "新对话");
  });
});
