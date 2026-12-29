import { expect, test, userBubble } from "./fixtures.ts";

test("值班主管从一周通知中找回失败与待处理请求，保留已完成和主动停止的消息", async ({ app, harness }) => {
  const chat = harness.host.host.ctx.sessions.create({ cwd: harness.workspace });
  const firstTask = "核对一号仓的交接清单";
  chat.append("user", { content: [{ type: "text", text: firstTask }] });
  await chat.flush();

  // Replay seven days of stored notifications. The oldest failure targets a real Host session.
  await app.evaluate(({ cwd, sessionFile }) => {
    const week = [
      ["completion", "任务失败", "error"],
      ["approval", "审批交接清单"],
      ["completion", "任务未完成，已达轮次上限", "max-turns"],
      ["question", "确认值班人员"],
      ["completion", "任务状态待确认", "unknown"],
      ["completion", "任务已停止", "aborted"],
      ["completion", "旧版完成消息"],
    ];
    const now = Date.now();
    const notices = week.flatMap(([kind, title, outcome], day) => {
      const createdAt = now - (6 - day) * 86_400_000 - 600_000;
      const common = { cwd, read: false, sessionFile: null };
      return [
        { ...common, id: "handoff-" + day, kind, title, outcome, createdAt,
          body: day === 0 ? "" : "第 " + (day + 1) + " 天交接", sessionFile: day === 0 ? sessionFile : null },
        ...Array.from({ length: 5 }, (_, i) => ({
          ...common, id: "report-" + day + "-" + i, kind: "completion", title: "任务已完成",
          outcome: "done", body: "巡检报告 " + (i + 1), createdAt: createdAt + (i + 1) * 60_000,
        })),
      ];
    });
    localStorage.setItem("qianji:notifications:v1", JSON.stringify(notices));
  }, { cwd: harness.workspace, sessionFile: "harness:" + chat.id });
  await app.reload();
  await app.setViewportSize({ width: 900, height: 600 });
  const bell = app.getByRole("button", { name: "通知", exact: true });
  const panel = app.locator(".sidebar-notifications");
  const rows = panel.locator(".sidebar-notification-row");
  const failure = rows.filter({ hasText: firstTask });
  await expect(app.locator(".thread-row", { hasText: firstTask })).toBeVisible();
  await bell.click();
  await expect(rows).toHaveCount(42);
  await expect(failure).toHaveCount(1);
  await expect(failure).not.toBeInViewport();
  await app.screenshot({ path: test.info().outputPath("week-lead-all.png") });
  const filter = panel.getByRole("button", { name: "需关注 5" });
  await expect(filter).toBeVisible({ timeout: 3000 });
  await filter.click();
  await expect(rows).toHaveCount(5);
  await expect(rows).toContainText(["状态待确认", "确认值班人员", "轮次上限", "审批交接清单", "任务失败"]);
  await expect(panel.getByText("全部已读")).toHaveCount(0);
  await expect(failure).toBeInViewport();
  await app.screenshot({ path: test.info().outputPath("week-lead-focus.png") });
  await panel.getByRole("button", { name: "显示全部 42" }).click();
  await expect(rows).toHaveCount(42);
  await expect(rows.filter({ hasText: "任务已停止" })).toHaveCount(1);
  await filter.click();
  await failure.locator(".sidebar-notification-open").click();
  await expect(userBubble(app, firstTask)).toBeVisible();
  await bell.click();
  await expect(rows).toHaveCount(41);
  await panel.getByRole("button", { name: "需关注 4" }).click();
  for (let remaining = 4; remaining > 0; remaining--) {
    await expect(rows).toHaveCount(remaining);
    await rows.first().getByRole("button", { name: "移除通知" }).click();
  }
  await expect(panel.getByText("暂无需要关注的通知")).toBeVisible();
  await panel.getByRole("button", { name: "显示全部 37" }).click();
  await expect(rows).toHaveCount(37);
  await expect(rows.filter({ hasText: "任务已停止" })).toHaveCount(1);
});
