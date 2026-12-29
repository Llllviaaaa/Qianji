import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

test("a manager finds all seven unfinished tasks after a restart and resumes the oldest without sending", async ({ app, harness }) => {
  const tasks = ["周一确认报价", "周二跟进排期", "周三整理纪要", "周四复核合同", "周五汇总风险", "周六核对交接", "周日准备例会"];
  const fresh = app.getByRole("button", { name: "新会话", exact: true });
  const note = "内部备注，等负责人核对数字";
  const capture = (name: string) => app.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled" });
  for (const task of tasks) {
    harness.provider.push(textReply(`已记录${task}`));
    await send(app, task);
    await expect(answer(app, `已记录${task}`)).toBeVisible();
    await settled(app);
    await composer(app).fill(task + note);
    await fresh.click();
    await expect(app.getByTestId("home-resume")).toContainText(task);
  }
  await harness.restart();
  await app.reload();
  await app.setViewportSize({ width: 800, height: 600 });
  const home = app.locator(".qj-home-guide");
  await expect(app.getByTestId("home-resume")).toContainText(tasks[6]);
  await capture("manager-week");
  const toggle = home.getByRole("button", { name: "展开其余 6 份草稿" });
  await expect(toggle).toBeInViewport({ timeout: 4000 });
  await toggle.press("Enter");
  await expect(home.getByRole("button", { name: /待续写/ })).toHaveCount(7);
  await expect(home).not.toContainText(note);
  await expect(home.getByText(tasks[6], { exact: true })).toHaveCount(1);
  const oldest = home.getByRole("button", { name: /待续写.*周一确认报价/ });
  await oldest.focus();
  await expect(oldest).toBeInViewport();
  await capture("manager-list");
  await oldest.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(oldest).toHaveCount(0);
  await toggle.press("Space");
  await oldest.click();
  await expect(composer(app)).toHaveValue(tasks[0] + note);
  expect(harness.provider.requests).toHaveLength(7);
  harness.provider.push(textReply("已核对首日报价"));
  await composer(app).press("Enter");
  await expect(answer(app, "已核对首日报价")).toBeVisible();
  await settled(app);
  await fresh.click();
  await expect(app.getByTestId("home-resume")).toContainText(tasks[0]);
  await expect(home.getByRole("button", { name: /待续写.*周日准备例会/ })).toBeVisible();
  await expect(home.getByRole("button", { name: "展开其余 5 份草稿" })).toBeVisible();
  expect(harness.provider.requests).toHaveLength(8);
});
