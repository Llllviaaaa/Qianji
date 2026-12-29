import { errorReply } from "@qianji/testkit";
import { E2E_MODEL } from "../packages/host/test/e2e-host.ts";
import { answer, expect, test, textReply } from "./fixtures.ts";

test("运营人员从异常筛选重跑任务，立即看到新结果，晚间仍能回查失败和成功的会话", async ({ app, harness }) => {
  const schedule = harness.host.host.ctx.schedule;
  const view = app.locator(".scheduled-tasks-page");
  const tasks = view.locator(".scheduled-task-row");
  const issues = view.getByRole("checkbox", { name: "只看异常" });
  const history = view.locator(".scheduled-run-row");
  const failure = "模拟服务拒绝了本次请求";
  const report = "今日补货清单已生成，共三项";
  const shot = (name: string) => app.screenshot({ path: test.info().outputPath(name), animations: "disabled" });

  await test.step("早班，三份报表中有一份未完成", async () => {
    harness.provider.push(
      textReply("销售日报已生成"),
      errorReply({ kind: "auth", message: failure, status: 401, retryable: false }),
      textReply("发货日报已生成"),
    );
    for (const [index, name] of ["销售日报", "补货清单", "发货日报"].entries()) {
      const task = schedule.save({
        name, prompt: "整理今日" + name, cwd: harness.workspace, frequency: "daily", hour: 8, minute: 10 + index,
        permissionMode: "read-only", model: E2E_MODEL, enabled: true,
      });
      await schedule.run(task.id, "scheduled");
    }
    await app.getByRole("button", { name: "定时任务" }).click();
    await expect(tasks).toHaveCount(3);
    await expect(history).toHaveCount(3);
  });

  await test.step("午间，看失败原因并修改补货要求", async () => {
    await view.getByRole("button", { name: "需关注" }).click();
    await expect(tasks).toHaveCount(1);
    await expect(tasks).toContainText("补货清单");
    await issues.check();
    await expect(history).toHaveCount(1);
    await history.getByRole("button", { name: /补货清单/ }).click();
    await expect(history.locator("pre")).toContainText(failure);
    await shot("ops-failure.png");
    await tasks.getByTitle("编辑").click();
    const editor = app.getByRole("dialog", { name: "编辑计划任务" });
    await editor.getByLabel("要完成的任务").fill("只整理今日库存不足的商品");
    await editor.getByRole("button", { name: "保存任务" }).click();
    await expect(tasks).toContainText("只整理今日库存不足的商品");
  });

  await test.step("下午，服务恢复，在异常筛选中直接重跑", async () => {
    let finish = () => {};
    const held = new Promise<void>(resolve => { finish = resolve; });
    harness.provider.push(async function* () {
      await held;
      yield* textReply(report);
    });
    try {
      await tasks.getByRole("button", { name: "立即运行" }).click();
      await expect(view.getByText("最近 4 次")).toBeVisible();
      expect(schedule.runs()[0]).toMatchObject({ taskName: "补货清单", status: "running" });
      await expect(view.getByRole("button", { name: "需关注" })).toHaveAttribute("aria-pressed", "true");
      await expect(tasks).toHaveCount(1);
      await expect(tasks.getByRole("button", { name: "停止" })).toBeEnabled();
      await expect(tasks.getByRole("button", { name: "立即运行" })).toHaveCount(0);
      await expect(issues).not.toBeChecked();
      await expect(history.locator(".scheduled-run-detail pre")).toHaveText("任务正在执行…");
      await shot("ops-running.png");
    } finally {
      finish();
    }
    await expect.poll(() => schedule.runs()[0]).toMatchObject({ taskName: "补货清单", status: "success", output: report });
    await expect(history.locator(".scheduled-run-detail pre")).toHaveText(report);
    await expect(tasks).toHaveCount(0);
    await shot("ops-retry.png");
    await issues.check();
    await expect(history).toHaveCount(1);
    await history.getByRole("button", { name: /计划运行.*失败/ }).click();
    await expect(history.locator("pre")).toContainText(failure);
  });

  await test.step("晚班，重新打开页面，回查原失败与新结果并打开对应会话", async () => {
    await app.reload();
    await app.getByRole("button", { name: "定时任务" }).click();
    await expect(history).toHaveCount(4);
    const restock = history.filter({ hasText: "补货清单" });
    await expect(restock).toHaveCount(2);
    await restock.getByRole("button", { name: /计划运行.*失败/ }).click();
    await expect(restock.locator("pre")).toContainText(failure);
    await restock.getByRole("button", { name: /手动运行.*成功/ }).click();
    await expect(restock.locator("pre")).toHaveText(report);
    await shot("ops-evening.png");
    await restock.getByRole("button", { name: "打开会话" }).click();
    await expect(answer(app, report)).toBeVisible();
    expect(harness.provider.requests).toHaveLength(4);
  });
});

test("重跑期间主动筛选并查看另一份报表，完成时保留筛选、记录和键盘焦点", async ({ app, harness }) => {
  const schedule = harness.host.host.ctx.schedule;
  const view = app.locator(".scheduled-tasks-page");
  const issues = view.getByRole("checkbox", { name: "只看异常" });
  const history = view.locator(".scheduled-run-row");
  for (const name of ["补货清单", "销售日报"]) {
    harness.provider.push(errorReply({ kind: "auth", message: name + "未完成", status: 401, retryable: false }));
    const task = schedule.save({
      name, prompt: "整理今日" + name, cwd: harness.workspace, frequency: "daily", hour: 8, minute: 15,
      permissionMode: "read-only", model: E2E_MODEL, enabled: true,
    });
    await schedule.run(task.id, "scheduled");
  }
  await app.getByRole("button", { name: "定时任务" }).click();
  const selected = history.getByRole("button", { name: /销售日报.*计划运行.*失败/ });
  const retry = view.locator(".scheduled-task-row").filter({ hasText: "补货清单" });
  let finish = () => {};
  const held = new Promise<void>(resolve => { finish = resolve; });
  harness.provider.push(async function* () {
    await held;
    yield* textReply("补货成功");
  });
  try {
    await retry.getByRole("button", { name: "立即运行" }).click();
    await expect(history.locator("pre")).toHaveText("任务正在执行…");
    await issues.check();
    await selected.click();
    await expect(history.locator("pre")).toContainText("销售日报未完成");
  } finally {
    finish();
  }
  await expect(retry.getByRole("button", { name: "立即运行" })).toBeEnabled();
  await expect(retry).toContainText("上次成功");
  await expect(issues).toBeChecked();
  await expect(history).toHaveCount(2);
  await expect(selected).toBeFocused();
  await expect(history.locator("pre")).toContainText("销售日报未完成");
  await issues.uncheck();
  await history.getByRole("button", { name: /补货清单.*手动运行.*成功/ }).click();
  await expect(history.locator("pre")).toHaveText("补货成功");
  expect(harness.provider.requests).toHaveLength(3);
});
