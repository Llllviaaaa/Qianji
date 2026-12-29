import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

test("月底按正文查找首月成果，跨项目隔离，保留来源，删除副本不删对话", async ({ app, harness }, info) => {
  const text = "首批验收报告\n核验编号 QJ-0401，合格 28 件。";
  const title = "第一月 · 样品抽查";
  harness.provider.push(textReply(text));
  await send(app, "请核对今天的样品记录");
  await expect(answer(app, "核验编号")).toBeVisible();
  await settled(app);
  const action = app.getByRole("button", { name: "保存为项目成果" });
  await action.click();
  const edit = app.getByRole("dialog", { name: "保存为项目成果" });
  await edit.getByLabel("成果标题").fill(title);
  const body = edit.getByLabel("成果正文");
  await body.fill("密码：仅为演练");
  await edit.getByRole("button", { name: "保存到本机" }).click();
  await expect(edit.getByRole("alert")).toContainText("密钥");
  await body.fill(text);
  await edit.getByRole("button", { name: "保存到本机" }).click();
  await expect(edit).toHaveCount(0);
  const url = app.url();
  const context = app.context();
  await app.close();
  await harness.restart();
  const next = await context.newPage();
  await next.clock.setFixedTime(Date.now() + 89 * 86_400_000);
  await next.setViewportSize({ width: 800, height: 600 });
  await next.goto(url);
  await expect(composer(next)).toBeEnabled();
  const button = (name: string) => next.getByRole("button", { name, exact: true });
  const results = next.getByRole("dialog", { name: "项目成果" });
  const other = join(harness.workspace, "另一个项目");
  mkdirSync(other, { recursive: true });
  for (const cwd of [other, harness.workspace]) {
    await next.evaluate(path => { Object.assign(window, { __E2E_OPEN_PATH__: path }); }, cwd);
    await next.locator(".chip-project").click();
    await button("打开其他文件夹…").click();
    await expect(next.locator(".chip-project")).toHaveAttribute("title", cwd);
    await button("项目成果").click();
    if (cwd === other) {
      await expect(results).not.toContainText(title);
      await expect(results).toContainText("还没有保存的成果");
      await next.keyboard.press("Escape");
    }
  }
  await results.getByRole("searchbox").fill("qj-0401");
  await results.getByRole("button", { name: /样品抽查/ }).click();
  await expect(results.locator("pre")).toHaveText(text);
  await next.screenshot({ path: info.outputPath("quarter-results.png"), animations: "disabled" });
  await button("打开原对话").click();
  await expect(answer(next, "核验编号")).toHaveCount(1);
  await button("新会话").click();
  const draft = "复核第二批时需要对照上次的编号";
  await composer(next).fill(draft);
  await button("项目成果").click();
  await results.getByRole("button", { name: /样品抽查/ }).click();
  await button("移除副本").click();
  await button("确认移除").click();
  await expect(results).toContainText("还没有保存的成果");
  await next.keyboard.press("Escape");
  await expect(composer(next)).toHaveValue(draft);
  await composer(next).fill("");
  await next.getByTestId("home-resume").click();
  await expect(answer(next, "核验编号")).toHaveCount(1);
  expect(harness.provider.requests).toHaveLength(1);
  await next.close();
});
