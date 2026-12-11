import { formatByteSize, formatFeedRelativeTime } from "@qianji/protocol";
import { describe, expect, it } from "vitest";
import { formatDuration } from "../plugins/session-usage/duration.ts";

describe("labels shared by the host and the UI", () => {
  it("formats byte sizes", () => {
    expect([formatByteSize(0), formatByteSize(512), formatByteSize(1536), formatByteSize(2 * 1024 * 1024)]).toEqual([
      "0 B", "512 B", "1.5 KB", "2.0 MB",
    ]);
  });

  it("formats feed item age, showing the date after a week", () => {
    const now = new Date(2026, 10, 27, 12, 0).getTime();
    const ago = (ms: number) => formatFeedRelativeTime(now - ms, undefined, now);
    expect([ago(10_000), ago(5 * 60_000), ago(3 * 3_600_000), ago(86_400_000), ago(6 * 86_400_000), ago(10 * 86_400_000)]).toEqual([
      "刚刚", "5分钟前", "3小时前", "昨天", "6天前", "11月17日",
    ]);
    expect(formatFeedRelativeTime(0, "旧标签", now)).toBe("旧标签");
  });

  it("carries a rounded-up 60 seconds into the minute", () => {
    expect(formatDuration(119_700, false)).toBe("2分0秒");
  });
});
