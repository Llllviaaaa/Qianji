import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

test("同名日报按项目区分，筛选、查看历史和复制时仍能认出来源", async ({ app, harness }) => {
  const schedule = harness.host.host.ctx.schedule;
  for (const region of ["华东", "华南"]) {
    const cwd = join(harness.workspace, region, "报表");
    mkdirSync(cwd, { recursive: true });
    schedule.save({
      name: "库存日报", prompt: "汇总门店库存", cwd,
      frequency: "daily", permissionMode: "read-only", enabled: false,
    });
  }
  await app.getByRole("button", { name: "定时任务", exact: true }).click();
  const view = app.locator(".scheduled-tasks-page");
  const rows = view.locator(".scheduled-task-row");
  await expect(rows).toHaveCount(2);
  for (const region of ["华东", "华南"]) {
    await expect(rows.getByText(region + "/报表", { exact: true })).toBeVisible();
  }
  await app.screenshot({ path: test.info().outputPath("month-delivery.png"), animations: "disabled" });
  const search = view.getByRole("searchbox", { name: "搜索定时任务" });
  await search.fill("华南/报表");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("华南/报表");
  await rows.getByRole("button", { name: "查看华南/报表 · 库存日报的运行记录" }).click();
  await expect(view.locator(".schedule-history-scope")).toContainText("华南/报表 · 库存日报");
  await search.fill("华东\\报表");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("华东/报表");
  await rows.getByTitle("复制为新任务").click();
  const editor = app.getByRole("dialog", { name: "新建计划任务" });
  await expect(editor).toContainText("从「华东/报表 · 库存日报」复制");
  await expect(editor.getByLabel("工作目录")).toHaveValue(join(harness.workspace, "华东", "报表"));
  expect(schedule.list()).toHaveLength(2);
  expect(harness.provider.requests).toHaveLength(0);
});
