/**
 * `latestTaskPlan` is the one reading of the agent's plan. These are the cases
 * the three earlier parsers disagreed on.
 */
import { latestTaskPlan, type ReadableMessage, type ReadableToolCall } from "@qianji/protocol";
import { describe, expect, it } from "vitest";

function turn(id: string, call: Partial<ReadableToolCall>): ReadableMessage {
  return { id, role: "assistant", content: "", timestamp: 0, toolCalls: [{ name: "update_plan", args: {}, ...call }] };
}

const planned = turn("a1", { args: { items: [{ id: "s1", text: "调研", status: "in_progress" }] } });

describe("latestTaskPlan", () => {
  it("ignores a failed plan call", () => {
    const failed = turn("a2", { isError: true, args: { items: [{ text: "不应出现", status: "pending" }] } });
    expect(latestTaskPlan([planned, failed])?.steps.map((step) => step.text)).toEqual(["调研"]);
  });

  it("drops the plan once the agent sends an empty one or the user runs /plan clear", () => {
    expect(latestTaskPlan([planned, turn("a2", { args: { items: [] } })])).toBeNull();
    expect(latestTaskPlan([planned, { id: "u2", role: "user", content: "/plan clear", timestamp: 1 }])).toBeNull();
  });

  it("keeps the plan while an empty list is still streaming", () => {
    expect(latestTaskPlan([planned, turn("a2", { running: true, args: { items: [] } })])?.steps).toHaveLength(1);
  });

  it("prefers the items the tool confirmed", () => {
    const confirmed = turn("a2", {
      args: { items: [{ text: "请求", status: "pending" }] },
      details: { items: [{ text: "回执", status: "completed" }], explanation: " 完成 " },
    });
    expect(latestTaskPlan([confirmed])).toEqual({
      explanation: "完成",
      steps: [{ id: "step-1", text: "回执", status: "completed" }],
      completed: 1,
    });
  });

  it("reads the todo tools and field spellings of other agents", () => {
    const todo = turn("a1", { name: "mcp__agent__TodoWrite", args: { todos: [{ content: "写测试", status: "done" }] } });
    expect(latestTaskPlan([todo])?.steps).toEqual([{ id: "step-1", text: "写测试", status: "completed" }]);
  });

  it("shows a step as pending when its status is missing or unfamiliar", () => {
    const todo = turn("a1", { args: { items: [{ text: "无状态" }, { text: "陌生状态", status: "blocked" }] } });
    expect(latestTaskPlan([todo])?.steps.map((step) => [step.text, step.status])).toEqual([
      ["无状态", "pending"],
      ["陌生状态", "pending"],
    ]);
  });
});
