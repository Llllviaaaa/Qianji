import { strict as assert } from "node:assert";
import { scheduleSummary } from "../src/lib/schedule";
import type { ScheduledTask } from "../src/types";
import { test } from "vitest";

test("schedule summary", () => {
  const weekly: ScheduledTask = {
    id: "test",
    name: "test",
    prompt: "test",
    cwd: "D:\\repo",
    permissionMode: "ask",
    frequency: "weekly",
    hour: 9,
    minute: 15,
    weekday: 1,
    enabled: true,
    lastRunAt: null,
    nextRunAt: null,
    lastStatus: "",
    lastMessage: "",
  };
  assert.equal(scheduleSummary(weekly), "每周一 09:15");
});
