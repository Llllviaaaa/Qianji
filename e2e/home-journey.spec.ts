import { join } from "node:path";
import { answer, composer, expect, settled, test, textReply } from "./fixtures.ts";

test("a first task stays editable until sent, then reopens from the workspace without running again", async ({ app, harness }) => {
  const input = composer(app);
  const example = app.getByRole("button", { name: "填入待办示例" });
  await expect(example).toBeVisible();
  await expect(app.getByRole("button", { name: "新会话", exact: true })).toBeVisible();
  await expect(app.locator('style[data-qj-plugin-style="task-recovery"]').first()).toBeAttached();
  await app.screenshot({ path: test.info().outputPath("first-task.png") });
  await example.click();
  await expect(input).toHaveValue(/小林周五前核对报价/);
  await expect(input).toBeFocused();
  await app.getByRole("button", { name: "清除示例" }).click();
  await expect(input).toHaveValue("");
  await example.click();
  const prompt = (await input.inputValue()).replace("小林", "阿岚");
  await input.fill(prompt);
  await expect(app.getByRole("button", { name: "清除示例" })).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(0);

  harness.provider.push(textReply("阿岚周五前核对报价，小周周三前补齐发票。"));
  await input.press("Enter");
  await expect(answer(app, "阿岚周五前核对报价")).toBeVisible();
  await settled(app);
  await app.getByRole("button", { name: "新会话", exact: true }).click();

  const latest = app.getByTestId("home-resume");
  await expect(latest).toBeVisible();
  await expect(latest).toContainText("上次任务");
  await expect(example).toHaveCount(0);
  await harness.restart();
  await app.reload();
  await expect(latest).toBeVisible();
  await app.screenshot({ path: test.info().outputPath("return-to-work.png") });
  await latest.click();
  await expect(answer(app, "阿岚周五前核对报价")).toBeVisible();
  await expect(input).toHaveValue("");
  expect(harness.provider.requests).toHaveLength(1);
});

test("a canceled picker is inert and a text file can be previewed before sending", async ({ app, harness }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const picker = app.getByRole("button", { name: "选文件做总结" });
  await expect(picker).toBeInViewport({ ratio: 1 });
  await picker.click();
  await expect(picker).toBeEnabled();
  await expect(composer(app)).toHaveValue("");
  await app.evaluate(path => {
    (window as Window & { __E2E_OPEN_PATH__?: string }).__E2E_OPEN_PATH__ = path;
  }, join(harness.workspace, "notes.txt"));
  await picker.click();
  await expect(composer(app)).toHaveValue(/概括附件/);
  await expect(app.getByRole("button", { name: "移除附件 notes.txt" })).toBeVisible();
  await app.screenshot({ path: test.info().outputPath("file-task.png") });
  expect(harness.provider.requests).toHaveLength(0);
  await app.getByRole("button", { name: "移除附件 notes.txt" }).click();
  const reselect = app.getByRole("button", { name: "重新选择文件", exact: true });
  await expect(reselect).toBeVisible();
  await composer(app).press("Enter");
  await expect(app.getByText("还没有附件，请重新选择文件或修改总结要求。")).toBeVisible();
  await expect(composer(app)).toHaveValue(/概括附件/);
  await reselect.click();
  await expect(app.getByRole("button", { name: "移除附件 notes.txt" })).toBeVisible();
  await app.reload();
  await expect(reselect).toBeVisible();
  await app.getByRole("button", { name: "清除总结要求" }).click();
  await expect(composer(app)).toHaveValue("");
  await composer(app).fill("保留我手写的内容");
  await expect(picker).toHaveCount(0);
  await expect(composer(app)).toHaveValue("保留我手写的内容");
  expect(harness.provider.requests).toHaveLength(0);
});
