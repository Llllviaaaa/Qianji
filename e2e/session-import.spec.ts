import { readFile } from "node:fs/promises";
import { expect, openHubPlugin, test } from "./fixtures.ts";

test("session import previews locally, survives restart, exports only approved text, deduplicates and deletes", async ({ app, harness }) => {
  const page = app.getByRole("region", { name: "会话导入" });
  const open = async () => {
    await openHubPlugin(app, "会话导入");
    await expect(page).toBeVisible();
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const buffer = Buffer.from([
    { type: "user", message: { role: "user", content: "校验项目 小岛代号 API_KEY=fixture-secret-98765" } },
    { type: "assistant", message: { role: "assistant", content: [
      { type: "text", text: "待复查模块 Delta-Check" },
      { type: "tool_use", name: "write", input: { path: "notes.txt", content: "never-run-this-tool" } },
    ] } },
    { type: "user", message: { role: "user", content: "排除这条文本" } },
  ].map(row => JSON.stringify(row)).join("\r\n"));
  const select = async (name: string) => {
    const event = app.waitForEvent("filechooser");
    await button("选择 JSONL 文件").click();
    await (await event).setFiles({ name, mimeType: "application/json", buffer });
  };
  const sessions = await harness.host.host.ctx.sessions.list();

  await open();
  await select("source-private.jsonl");
  await expect(page).toContainText("脱敏预览");
  await expect(page).not.toContainText(/source-private|fixture-secret|never-run-this-tool/);
  await button("取消预览").click();
  await expect(page).toContainText("还没有导入记录");
  await select("source-private.jsonl");
  await page.getByLabel("需要隐藏的文字").fill("小岛代号");
  await button("全部隐藏").click();
  await button("排除此条").last().click();
  await expect(page).not.toContainText(/小岛代号|排除这条文本/);
  await button("确认保存").click();
  await expect(page).toContainText("Claude Code · 2 条");
  await button("返回列表").click();
  await select("renamed.jsonl");
  await expect(page.getByRole("alert")).toContainText("无需重复导入");
  await expect(page.getByRole("button", { name: /校验项目/ })).toHaveCount(1);
  expect((await harness.host.host.ctx.sessions.list()).map(s => s.id)).toEqual(sessions.map(s => s.id));

  await button("返回会话").click();
  await harness.restart();
  await app.reload();
  await open();
  const search = page.getByRole("searchbox", { name: "搜索导入记录" });
  await search.fill("小岛代号");
  await expect(page).toContainText("没有匹配的记录");
  await search.fill("delta-check");
  await page.getByRole("button", { name: /待复查模块/ }).click();
  const event = app.waitForEvent("download");
  await page.getByRole("link", { name: "导出交接记录" }).click();
  const file = await event;
  expect(file.suggestedFilename()).toMatch(/^qianji-handover-[0-9a-f]+\.txt$/);
  const text = await readFile(await file.path(), "utf8");
  expect(text).toContain("待复查模块 Delta-Check");
  expect(text).not.toMatch(/小岛代号|排除这条文本|source-private|fixture-secret|never-run-this-tool/);
  // Never touch the system clipboard in this test. Exercise both an unavailable WebView API and a working one.
  await app.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
  await button("复制交接文本").click();
  const manual = page.getByRole("textbox", { name: "交接文本" });
  await expect(manual).toHaveValue(text);
  await expect(manual).toHaveJSProperty("readOnly", true);
  expect(await manual.evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart)).toBe(text.length);
  await app.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value: string) => { document.body.dataset.testCopy = value; },
    } });
  });
  await button("复制交接文本").click();
  await expect(page).toContainText("已复制交接文本");
  expect(await app.evaluate(() => document.body.dataset.testCopy)).toBe(text);
  await expect(manual).toHaveCount(0);
  await button("删除").click();
  await button("确认删除").click();
  await search.clear();
  await expect(page).toContainText("还没有导入记录");
  await button("返回会话").click();
  await app.reload();
  await open();
  await expect(page).toContainText("还没有导入记录");
  expect(harness.provider.requests).toHaveLength(0);
  expect(await readFile(harness.workspace + "/notes.txt", "utf8")).toBe("hello from the workspace\n");
});
