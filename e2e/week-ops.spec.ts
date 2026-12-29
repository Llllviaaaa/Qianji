import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_MODEL } from "../packages/host/test/e2e-host.ts";
import { expect, test, textReply } from "./fixtures.ts";

test("运营按任务回查一周报表，找回总列表之外的失败，重跑时仍只跟踪当前任务", async ({ app, harness }) => {
  const schedule = harness.host.host.ctx.schedule;
  const view = app.locator(".scheduled-tasks-page");
  const history = view.getByRole("region", { name: "运行记录" });
  const rows = history.locator(".scheduled-run-row");
  const shot = (name: string) => app.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled" });
  const task = {
    name: "库存日报", cwd: harness.workspace, frequency: "daily", hour: 9, minute: 0,
    permissionMode: "read-only", model: E2E_MODEL, enabled: false,
  } as const;
  const east = schedule.save({ ...task, prompt: "核对华东库存" });
  const south = schedule.save({ ...task, prompt: "核对华南库存" });
  // Seed the isolated Host with one week of reports and hourly checks.
  // The first days are older than the overview's 80 most recent runs.
  const slots = 7 * 24 - 1;
  const week = Date.now() - slots * 3_600_000;
  const records = Array.from({ length: slots }, (_, hour) => {
    const day = Math.floor(hour / 24) + 1;
    const daily = hour % 24 === 23;
    const report = daily ? east : south;
    const failed = daily && day === 2;
    const startedAt = week + hour * 3_600_000;
    return JSON.stringify({
      id: "report-" + hour, taskId: report.id, taskName: day <= 2 && daily ? "华东旧报表" : report.name,
      cwd: harness.workspace, trigger: "scheduled", startedAt, finishedAt: startedAt + 1000, durationMs: 1000,
      status: failed ? "error" : "success", output: failed ? "仓库缺少货号" : daily ? "华东第 " + day + " 天" : "华南巡检",
    });
  });
  appendFileSync(join(harness.dataDir, "schedule-runs.jsonl"), records.join("\n") + "\n");
  harness.provider.push(textReply("华东第 7 天"));
  await schedule.run(east.id, "scheduled");
  await app.setViewportSize({ width: 950, height: 650 });
  await app.getByRole("button", { name: "定时任务", exact: true }).click();
  await expect(rows).toHaveCount(80);
  await view.getByRole("searchbox", { name: "搜索定时任务" }).fill("华东");
  const selected = view.locator(".scheduled-task-row");
  await expect(selected).toHaveCount(1);
  await expect(rows.getByText("华东旧报表")).toHaveCount(0);
  await shot("week-ops-overview");
  const choose = selected.getByRole("button", { name: "查看库存日报的运行记录" });
  await expect(choose).toBeVisible({ timeout: 2500 });
  await choose.click();
  await expect(rows).toHaveCount(7);
  await expect(rows.locator("pre")).toHaveText("华东第 7 天");
  await expect(rows.locator("pre")).toBeInViewport();
  await expect(history).toBeFocused();
  await shot("week-ops-history");
  await history.getByRole("checkbox", { name: "只看异常" }).check();
  await expect(rows).toHaveCount(1);
  await rows.getByRole("button", { name: /华东旧报表/ }).click();
  await expect(rows.locator("pre")).toContainText("仓库缺少货号");
  await shot("week-ops-earlier");
  expect(harness.provider.requests).toHaveLength(1);
  harness.provider.push(textReply("华东补查完成"));
  await selected.getByRole("button", { name: "立即运行" }).click();
  await expect(rows).toHaveCount(8);
  await expect(rows.locator("pre")).toHaveText("华东补查完成");
  await history.getByRole("button", { name: "全部记录" }).click();
  await expect(rows).toHaveCount(80);
  await expect(view.getByRole("searchbox")).toHaveValue("华东");
  expect(harness.provider.requests).toHaveLength(2);
});
