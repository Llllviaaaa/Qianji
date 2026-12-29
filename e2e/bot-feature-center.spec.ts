import type { Page } from "@playwright/test";
import { expect, test, expectBotViews } from "./fixtures.ts";

async function openCenter(app: Page) {
  await app.setViewportSize({ width: 1360, height: 850 });
  await app.locator('[data-bot-nav="chat"]').click();
  await app.locator('[data-bot-nav="more"]').click();
  await app.getByRole("menuitem", { name: "功能中心", exact: true }).click();
  const center = app.getByTestId("bot-feature-center");
  await expect(center.getByRole("switch", { name: "目标", exact: true })).toBeEnabled();
  return {
    center,
    row: (id: string) => center.locator('[data-bot-function="' + id + '"]'),
    review: app.getByTestId("bot-feature-review"),
    confirm: async () => {
      await app.getByRole("button", { name: "确认更改", exact: true }).click();
      await expect(center.getByRole("switch", { name: "目标", exact: true })).toBeEnabled();
    },
  };
}

test("a daily briefing keeps dates in its instructions without changing the schedule", async ({ app, harness }) => {
  const ui = await openCenter(app);
  await ui.row("schedule").getByRole("button", { name: "管理任务" }).click();
  const modal = app.getByTestId("bot-scheduled-modal");
  const input = modal.getByTestId("bot-scheduled-nl-input");
  await input.fill("每天早上9点帮我整理今天的待办");
  await expect(modal).toContainText("已识别");
  await app.screenshot({ path: test.info().outputPath("schedule.png"), animations: "disabled" });
  await expect(modal).toContainText("已识别：每天 09:00");
  const create = modal.getByRole("button", { name: "立即创建" });
  await input.fill("明天开始每天9点整理会议");
  await expect(create).toBeDisabled();
  await input.fill("每天早上9点帮我整理今天的待办");
  await create.click();
  await expect(modal).toContainText("已定时");
  await expect(modal).toContainText("帮我整理今天的待办");
  await app.screenshot({ path: test.info().outputPath("schedule-saved.png"), animations: "disabled" });
  expect(harness.host.host.ctx.schedule.list()).toHaveLength(0);
  expect(harness.host.botHost.ctx.schedule.list()).toContainEqual(expect.objectContaining({
    scope: "bot", enabled: true, frequency: "daily", hour: 9, minute: 0, prompt: "帮我整理今天的待办",
  }));
});

test("feature center previews, cancels and applies a whole Bot group, reflecting the real advanced switches", async ({ app }) => {
  const ui = await openCenter(app);
  const tasks = ui.center.getByRole("region", { name: "计划与任务" });
  await tasks.getByRole("button", { name: "整组停用" }).click();
  await expect(ui.review).toBeVisible();
  await expect(ui.review.getByRole("list", { name: "将要变更的功能" }).getByRole("listitem")).toHaveCount(3);
  await expectBotViews(app, { goals: 1 });
  await ui.review.getByRole("button", { name: "取消" }).click();
  await expect(ui.row("bot-goals").getByRole("switch")).toBeChecked();
  await tasks.getByRole("button", { name: "整组停用" }).click();
  await ui.confirm();
  await expectBotViews(app, { goals: 0 });
  await expect(ui.row("bot-patrol").getByRole("switch")).toBeChecked();
  await ui.center.getByRole("button", { name: "高级分身插件" }).click();
  for (const id of ["bot-goals", "schedule", "bot-spaces"]) {
    await expect(app.locator('[data-bot-plugin="' + id + '"]').getByRole("switch")).not.toBeChecked();
  }
  await app.locator('[data-settings-page="bot:features"]').click();
  await tasks.getByRole("button", { name: "整组启用" }).click();
  await ui.confirm();
  await expectBotViews(app, { goals: 1 });
  await expect(tasks.getByRole("switch", { checked: true })).toHaveCount(3);
});

test("dependency impact is visible before pausing patrol, and the user can restore its dependent service", async ({ app }) => {
  const ui = await openCenter(app);
  const sensor = ui.row("bot-process-sensor");
  await ui.row("bot-patrol").getByRole("switch").click();
  await expect(ui.review).toContainText("同时受影响");
  await expect(ui.review).toContainText("进程");
  await ui.confirm();
  await expect(sensor.getByRole("switch")).toBeChecked();
  await expect(sensor).toContainText("需要主动巡检");
  await sensor.getByRole("button", { name: "恢复依赖" }).click();
  await expect(ui.review).toContainText("按依赖调整");
  await ui.confirm();
  await expect(ui.row("bot-patrol").getByRole("switch")).toBeChecked();
  await expect(sensor.getByRole("button", { name: "盯守设置" })).toBeVisible();
});

test("feature search does not switch hidden siblings and the ICS configuration returns to the center", async ({ app }) => {
  const ui = await openCenter(app);
  await ui.center.getByRole("searchbox", { name: "搜索功能或应用" }).fill("ics");
  await expect(ui.row("bot-ics-calendar")).toBeVisible();
  await expect(ui.row("bot-email")).toHaveCount(0);
  await expect(ui.center.getByText("整组停用", { exact: true })).toHaveCount(0);
  await ui.row("bot-ics-calendar").getByRole("button", { name: "连接设置" }).click();
  await expect(app.getByTestId("local-ics-detail")).toBeVisible();
  await app.getByRole("button", { name: "返回功能中心" }).click();
  await expect(ui.row("bot-email").getByRole("switch")).toBeEnabled();
  await app.setViewportSize({ width: 540, height: 760 });
  await expect(ui.row("bot-email")).toBeVisible();
  await expect.poll(() => ui.center.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await ui.center.getByRole("combobox", { name: "按状态筛选" }).selectOption("attention");
  await expect(ui.row("bot-email")).toContainText("待配置");
  await expect(ui.row("bot-goals")).toHaveCount(0);
});
