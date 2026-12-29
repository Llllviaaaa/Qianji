import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { answer, composer, expect, settled, test, textReply } from "./fixtures.ts";

test("analyst resumes follow-ups only in their project and never silently reattaches files after reload", async ({ app, harness }) => {
  const east = join(harness.workspace, "华东", "交付工程");
  const south = join(harness.workspace, "华南", "交付工程");
  const review = "核对上月回款";
  const forecast = "估算下月支出";
  const note = "按渠道拆分回款，再列出未确认的部分";
  const project = app.locator(".chip-project");
  const fresh = app.getByRole("button", { name: "新会话", exact: true });
  const resume = app.getByRole("button", { name: /待续写/ });
  const attachment = app.getByRole("button", { name: "移除附件 notes.txt" });
  const southRow = app.locator(".thread-row", { hasText: forecast });
  const input = composer(app);

  async function choose(path: string) {
    await app.evaluate(value => { Object.assign(window, { __E2E_OPEN_PATH__: value }); }, path);
  }

  async function switchTo(cwd: string) {
    await project.click();
    await app.getByRole("listbox", { name: "项目列表" }).getByTitle(cwd, { exact: true }).click();
    await expect(project).toHaveAttribute("title", cwd);
  }

  async function prepare(cwd: string, task: string, reply: string) {
    await mkdir(cwd, { recursive: true });
    await choose(cwd);
    await project.click();
    await app.getByRole("button", { name: "打开其他文件夹…" }).click();
    await expect(project).toHaveAttribute("title", cwd);
    await expect(resume).toHaveCount(0);
    await expect(input).toHaveValue("");
    await expect(attachment).toHaveCount(0);
    harness.provider.push(textReply(reply));
    await input.fill(task);
    await input.press("Enter");
    await expect(answer(app, reply)).toBeVisible();
    await settled(app);
    await choose(join(harness.workspace, "notes.txt"));
    await app.getByRole("button", { name: "添加附件与切换模式" }).click();
    await app.getByRole("menuitem", { name: /文件或图片/ }).click();
    await expect(attachment).toBeVisible();
  }

  await test.step("09:00 leave a follow-up and its supporting file in the east project", async () => {
    await prepare(east, review, "回款为六万元");
    await input.fill(note);
    await fresh.click();
    await expect(resume).toContainText(review);
  });

  await test.step("13:00 attach a file in the south project and return to the morning draft", async () => {
    await prepare(south, forecast, "预计支出三万元");
    await expect(input).toHaveValue("");
    await fresh.click();
    await expect(resume).toContainText(forecast);
    await expect(southRow).toContainText("草稿");
    await switchTo(east);
    await expect(resume).toContainText(review);
    await resume.click();
    await expect(input).toHaveValue(note);
    await expect(attachment).toBeVisible();
    await fresh.click();
  });

  await test.step("17:00 reload the window and recover only the text in its original conversation", async () => {
    await app.reload();
    await switchTo(south);
    await expect(app.getByTestId("home-resume")).toContainText(forecast);
    await expect(resume).toHaveCount(0);
    await expect(southRow).toBeVisible();
    await expect(southRow).not.toContainText("草稿");
    await switchTo(east);
    await expect(resume).toContainText(review);
    await expect(app.locator(".thread-row", { hasText: review })).toContainText("草稿");
    await app.screenshot({ path: test.info().outputPath("analyst-resume.png"), animations: "disabled" });
    await resume.click();
    await expect(input).toHaveValue(note);
    await expect(attachment).toHaveCount(0);
    expect(harness.provider.requests).toHaveLength(2);
  });
});
