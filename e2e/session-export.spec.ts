import { readFile } from "node:fs/promises";
import { answer, expect, openAppMenu, send, settled, test, textReply } from "./fixtures.ts";

test("session-export previews, filters, and downloads safe offline HTML alongside Markdown", async ({ app, harness }) => {
  harness.provider.push(textReply("排除轮次回复"));
  await send(app, "排除轮次问题");
  await expect(answer(app, "排除轮次回复")).toBeVisible();
  await settled(app);

  harness.provider.push(textReply("仅保留最终答复 海岛计划"));
  await send(app, "保留问题 海岛计划\n<script>document.title='不应运行'</script>\nAPI_KEY=very-private-value");
  await expect(answer(app, "仅保留最终答复")).toBeVisible();
  await settled(app);
  const before = harness.provider.requests.length;
  // Keep the system clipboard and native save dialog out of the test. The download below is real.
  await app.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    Object.defineProperty(window, "showSaveFilePicker", { configurable: true, value: async () => ({
      createWritable: async () => ({
        write: async (html: string) => { document.body.dataset.testSavedHtml = html; },
        close: async () => { document.body.dataset.testSaved = "yes"; },
      }),
    }) });
  });
  const menu = await openAppMenu(app, "文件");
  await expect(menu.getByText("导出为 Markdown...")).toBeVisible();
  await menu.getByRole("menuitem", { name: "导出为独立 HTML" }).click();
  const pane = app.getByRole("region", { name: "导出为独立 HTML" });
  await expect(pane).toContainText("保留 2 / 2 轮");
  await expect(pane).not.toContainText("very-private-value");
  const button = (name: string) => pane.getByRole("button", { name, exact: true });
  await button("全部排除").click();
  await expect(button("下载 HTML")).toBeDisabled();
  await expect(button("只导出最后一条回复")).toBeDisabled();
  await button("保留第 2 轮").click();
  await expect(pane).not.toContainText("排除轮次");
  await pane.getByLabel("要隐藏的文字").fill("海岛计划");
  await expect(button("下载 HTML")).toBeDisabled();
  await button("全文隐藏").click();
  await expect(pane).not.toContainText("海岛计划");
  const event = app.waitForEvent("download");
  await button("下载 HTML").click();
  const download = await event;
  expect(download.suggestedFilename()).toMatch(/^qianji-session-\d{14}\.html$/);
  const html = await readFile(await download.path(), "utf8");
  expect(html).toContain("保留问题");
  expect(html).toContain("仅保留最终答复");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toMatch(/<script|very-private-value|海岛计划|排除轮次/);

  await button("另存为…").click();
  await expect(pane).toContainText("已保存");
  const saved = await app.evaluate(() => document.body.dataset.testSavedHtml);
  expect(saved).toContain("仅保留最终答复");
  expect(saved).not.toMatch(/<script|very-private-value|海岛计划|排除轮次/);
  expect(await app.evaluate(() => document.body.dataset.testSaved)).toBe("yes");
  await button("复制源码").click();
  const manual = pane.getByRole("textbox", { name: "HTML 源码" });
  await expect(manual).toHaveJSProperty("readOnly", true);
  await expect(manual).toHaveValue(/仅保留最终答复/);
  await expect(manual).not.toHaveValue(/very-private-value|海岛计划|排除轮次/);
  await button("只导出最后一条回复").click();
  await expect(manual).toHaveCount(0);
  await expect(pane).not.toContainText(/保留问题|海岛计划|排除轮次/);
  await button("复制源码").click();
  await expect(manual).toHaveValue(/仅保留最终答复 \[已隐藏\]/);
  await expect(manual).not.toHaveValue(/保留问题|海岛计划|排除轮次|不应运行/);
  await pane.getByLabel("要隐藏的文字").fill("最终答复");
  await button("全文隐藏").click();
  await expect(manual).toHaveCount(0);
  await button("返回按轮选择").click();
  await expect(pane).toContainText("保留 1 / 2 轮");
  await expect(pane).toContainText("保留问题");
  await expect(pane).not.toContainText(/海岛计划|排除轮次|最终答复/);
  await button("排除第 2 轮").click();
  await expect(manual).toHaveCount(0);
  await button("保留第 2 轮").click();

  const offline = await app.context().newPage();
  try {
    const remote: string[] = [];
    await offline.route(/^https?:/, async route => {
      remote.push(route.request().url());
      await route.abort();
    });
    await offline.setContent(html);
    await expect(offline).toHaveTitle("千机会话");
    await expect(offline.locator("script, img, iframe, link, form")).toHaveCount(0);
    await expect(offline.locator("#toc a")).toHaveAttribute("href", "#turn-1");
    await expect(offline.locator("#turn-1")).toContainText("仅保留最终答复");
    await offline.emulateMedia({ media: "print" });
    await expect(offline.locator("#turn-1")).toBeVisible();
    expect(remote).toEqual([]);
  } finally {
    await offline.close();
  }

  // A newly arrived turn can never be silently added to an already reviewed selection.
  harness.provider.push(textReply("预览后才到达的文字"));
  await send(app, "继续下一轮");
  await expect(answer(app, "预览后才到达的文字")).toBeVisible();
  await settled(app);
  await expect(pane.getByRole("alert")).toContainText("对话已变化");
  await expect(button("下载 HTML")).toHaveCount(0);
  await button("重新预览").click();
  await expect(pane).toContainText("保留 3 / 3 轮");
  await send(app, "/export html");
  await expect(pane).toBeVisible();
  await expect(app.locator("textarea.composer-input")).toHaveValue("");
  await settled(app);
  expect(harness.provider.requests.length).toBe(before + 1);
});
