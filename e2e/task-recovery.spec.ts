import { answer, expect, openHubPlugin, test, textReply } from "./fixtures.ts";

test("recovery opens the original thread, waits for review and never advertises a write tool", async ({ app, harness }) => {
  const ctx = harness.host.host.ctx;
  const session = ctx.sessions.create({ cwd: harness.workspace, model: { provider: "scripted", model: "m" } });
  session.append("user", { content: [{ type: "text", text: "检查上一轮留下的文件" }] });
  session.delta({ type: "agent-start" });
  session.append("tool-call", { callId: "maybe", name: "write", args: { path: "notes.txt" } });
  await session.flush();
  harness.provider.push(textReply("已完成只读核查"));
  await openHubPlugin(app, "任务恢复");
  const page = app.getByRole("region", { name: "任务恢复" });
  await expect(page).toContainText("检查上一轮留下的文件");
  await expect(page).toContainText("结果未知 1");
  const resume = page.getByRole("button", { name: "只读接续" });
  await expect(resume).toBeDisabled();
  await page.getByRole("checkbox").check();
  await resume.click();
  await expect(answer(app, "已完成只读核查")).toBeVisible();
  await ctx.agents.idle(session.id);
  expect(harness.provider.requests).toHaveLength(1);
  expect(harness.provider.requests[0]?.tools?.some((tool) => tool.name === "write")).toBe(false);
  expect((await ctx.sessions.get(session.id))?.events.some((e) => e.type === "assistant")).toBe(true);
  await openHubPlugin(app, "任务恢复");
  await expect(page).toContainText("没有待恢复的任务");
});
