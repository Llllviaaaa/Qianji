import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

test("编辑在月底复用月初的常用写法，保留草稿并手动决定是否提交", async ({ app, harness }) => {
  const phrase = "先给两个短标题，再写八十字内的导语。";
  const today = "写月末分享会预告。";
  harness.provider.push(textReply("已建立栏目"), textReply("已整理月底主题"));
  await send(app, "建立本月活动栏目");
  await expect(answer(app, "已建立栏目")).toBeVisible();
  await settled(app);
  await app.evaluate(path => { Object.assign(window, { __E2E_OPEN_PATH__: path }); },
    join(harness.workspace, "notes.txt"));
  await app.getByRole("button", { name: "添加附件与切换模式" }).click();
  await app.getByRole("menuitem", { name: /文件或图片/ }).click();
  await expect(app.getByRole("button", { name: "移除附件 notes.txt" })).toBeVisible();
  await composer(app).fill(phrase);
  await app.getByRole("button", { name: "常用写法", exact: true }).click();
  const save = app.getByRole("button", { name: "保存输入框文字" });
  await save.click();
  await save.click();
  await expect(app.getByRole("button", { name: phrase })).toHaveCount(1);
  await app.keyboard.press("Escape");
  await expect(app.getByRole("button", { name: "常用写法", exact: true })).toBeFocused();
  expect(harness.provider.requests).toHaveLength(1);

  const url = app.url();
  const context = app.context();
  await app.close();
  await harness.restart();
  const next = await context.newPage();
  await next.clock.setFixedTime(Date.now() + 29 * 86_400_000);
  await next.setViewportSize({ width: 800, height: 600 });
  await next.goto(url);
  await next.getByRole("button", { name: "新会话", exact: true }).click();
  await send(next, "整理月底的活动主题");
  await expect(answer(next, "已整理月底主题")).toBeVisible();
  await settled(next);
  const toggle = next.getByRole("button", { name: "常用写法", exact: true });
  const insert = next.getByRole("button", { name: phrase });
  await composer(next).fill(today);
  await toggle.click();
  await expect(insert).toBeInViewport();
  await next.screenshot({ path: test.info().outputPath("writer-month-list.png"), animations: "disabled" });
  await insert.click();
  await expect(composer(next)).toHaveValue(today + "\n\n" + phrase);
  await expect(composer(next)).toBeFocused();
  await toggle.click();
  await insert.click();
  await expect(composer(next)).toHaveValue(today + "\n\n" + phrase);
  await expect(next.getByRole("button", { name: "移除附件 notes.txt" })).toHaveCount(0);
  await next.screenshot({ path: test.info().outputPath("writer-month-insert.png"), animations: "disabled" });
  await toggle.click();
  await next.getByRole("button", { name: "删除第 1 条写法" }).click();
  await next.getByRole("button", { name: "确认删除" }).click();
  await expect(insert).toHaveCount(0);
  await expect(composer(next)).toHaveValue(today + "\n\n" + phrase);
  expect(harness.provider.requests).toHaveLength(2);
});

test("行政助理保存写法时不留存引用、清单或凭据，输入框原文不变", async ({ app, harness }) => {
  harness.provider.push(textReply("已开始月度交接"));
  await send(app, "整理行政月报");
  await expect(answer(app, "已开始月度交接")).toBeVisible();
  await settled(app);
  const toggle = app.getByRole("button", { name: "常用写法", exact: true });
  const save = app.getByRole("button", { name: "保存输入框文字" });
  const warning = "请先移除引用、附件清单或连接器信息，再保存常用写法";
  const entries = () => app.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.startsWith("qianji:project-phrases:v1:")).map(([, value]) => value));
  for (const [input, notice] of [
    ["> 仅供群内参考，预算草案", warning],
    ["交接清单\n\n附加的本地文件：\n- 月报.txt: D:/meeting/月报.txt\n\n改成周报", warning],
    ["整理通知\n[已关联连接器上下文: 会议室]\n核对出席人数", warning],
    ["密码：仅供月度模拟", "检测到可能的密钥，未存入常用写法"],
  ] as const) {
    await composer(app).fill(input);
    await toggle.click();
    await save.click();
    await expect(app.getByText(notice).last()).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(composer(app)).toHaveValue(input);
    expect(await entries()).toEqual([]);
  }
  const prompt = "> 会议纪要\n\n按时间排序\n\n附加的本地文件：\n- 月报.txt: D:/meeting/月报.txt";
  await composer(app).fill(prompt);
  await toggle.click();
  await save.click();
  await expect(app.getByRole("button", { name: "按时间排序", exact: true })).toBeVisible();
  expect(await entries()).toEqual([JSON.stringify(["按时间排序"])]);
  await expect(composer(app)).toHaveValue(prompt);
  expect(harness.provider.requests).toHaveLength(1);
});

test("常用写法拒绝明显密钥，不在别的项目出现", async ({ app, harness }) => {
  const other = join(harness.workspace, "另一个项目");
  mkdirSync(other);
  const phrase = "默认只用短句。";
  const toggle = app.getByRole("button", { name: "常用写法", exact: true });
  const save = app.getByRole("button", { name: "保存输入框文字" });
  harness.provider.push(textReply("首页已建"), textReply("副刊已建"));
  await send(app, "编辑首页");
  await expect(answer(app, "首页已建")).toBeVisible();
  await settled(app);
  await composer(app).fill("sk-" + "x".repeat(32));
  await toggle.click();
  await save.click();
  await expect(app.getByText("检测到可能的密钥，未存入常用写法")).toBeVisible();
  await app.keyboard.press("Escape");
  await composer(app).fill(phrase);
  await toggle.click();
  await save.click();
  await expect(app.getByRole("button", { name: phrase })).toBeVisible();
  await app.keyboard.press("Escape");
  await app.getByRole("button", { name: "新会话", exact: true }).click();
  await expect(toggle).toHaveCount(0);
  await app.evaluate(path => { Object.assign(window, { __E2E_OPEN_PATH__: path }); }, other);
  await app.locator(".chip-project").click();
  await app.getByRole("button", { name: "打开其他文件夹…" }).click();
  await expect(app.locator(".chip-project")).toHaveAttribute("title", other);
  await send(app, "编辑副刊");
  await expect(answer(app, "副刊已建")).toBeVisible();
  await settled(app);
  await toggle.click();
  await expect(app.getByRole("region", { name: "当前项目的常用写法" })).toBeVisible();
  await expect(app.getByRole("button", { name: phrase })).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(2);
});
