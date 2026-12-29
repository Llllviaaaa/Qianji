import { expect, test } from "./fixtures.ts";

test("月底复制日报为周报，保留模型，副本停用且不继承写入权限，筛选后仍能定位", async ({ app, harness }) => {
  const schedule = harness.host.host.ctx.schedule;
  const custom = { provider: "local-example", model: "inventory-month" };
  const source = schedule.save({
    name: "仓库日报", prompt: "整理本地库存异常，按门店排序", cwd: harness.workspace,
    frequency: "daily", hour: (new Date().getHours() + 6) % 24, minute: 15, timeoutMinutes: 18,
    permissionMode: "workspace-write", model: custom, enabled: true,
  });
  for (let i = 1; i < 30; i++) {
    schedule.save({
      name: i === 1 ? "仓库日报（副本）" : `门店巡检 ${i}`, prompt: `整理第 ${i} 天的门店记录`,
      cwd: harness.workspace, frequency: "daily", permissionMode: "read-only", enabled: false,
    });
  }
  const original = schedule.list();
  await app.setViewportSize({ width: 900, height: 650 });
  await app.getByRole("button", { name: "定时任务", exact: true }).click();
  const view = app.locator(".scheduled-tasks-page");
  const rows = view.locator(".scheduled-task-row");
  await expect(rows).toHaveCount(30);
  await view.getByRole("button", { name: "已启用", exact: true }).click();
  await view.getByRole("searchbox").fill("日报");
  await expect(rows).toHaveCount(1);
  await rows.getByTitle("复制为新任务").click();
  const editor = app.getByRole("dialog", { name: "新建计划任务" });
  await expect(editor.getByLabel("名称")).toHaveValue("仓库日报（副本 2）");
  await expect(editor).toContainText("local-example / inventory-month");
  await expect(editor.getByLabel("运行权限")).toHaveValue("read-only");
  await expect(editor.getByRole("checkbox")).not.toBeChecked();
  await editor.getByLabel("名称").fill("华东库存周报");
  await editor.getByLabel("名称").press("Enter");
  await expect(editor).toBeVisible();
  await editor.getByLabel("频率").selectOption("weekly");
  await editor.getByLabel("星期").selectOption("5");
  await editor.getByRole("spinbutton", { name: "小时", exact: true }).fill("17");
  await expect(editor.getByRole("status")).toHaveText("停用 · 每周五 17:15 · 只读");
  await expect(editor.getByRole("status")).toBeInViewport();
  expect(schedule.list()).toEqual(original);
  await app.screenshot({ path: test.info().outputPath("month-schedule-preview.png"), animations: "disabled" });
  await editor.getByRole("button", { name: "保存任务" }).click();
  const notice = view.locator(".schedule-created");
  await expect(notice).toContainText("已保存「华东库存周报」 · 已停用");
  await expect(rows).toHaveCount(1);
  await notice.getByRole("button", { name: "清除筛选并定位" }).click();
  const copy = rows.filter({ hasText: "华东库存周报" });
  await expect(copy).toBeFocused();
  await expect(copy).toBeInViewport();
  await expect(copy.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await app.screenshot({ path: test.info().outputPath("month-schedule-copy.png"), animations: "disabled" });
  const saved = schedule.list();
  expect(saved).toHaveLength(31);
  expect(saved.slice(0, 30)).toEqual(original);
  const created = saved.find(task => task.name === "华东库存周报");
  expect(created).toMatchObject({
    model: custom, prompt: source.prompt, cwd: source.cwd, timeoutMinutes: 18,
    frequency: "weekly", weekday: 5, hour: 17, minute: 15, enabled: false, permissionMode: "read-only",
  });
  expect(created?.id).not.toBe(source.id);
  expect(created?.nextRunAt).toBeUndefined();
  expect(harness.provider.requests).toHaveLength(0);
});
