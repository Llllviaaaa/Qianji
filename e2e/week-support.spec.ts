import { expect, settled, test, textReply } from "./fixtures.ts";

test("客服连续七次交班，刷新保留 Bot 与群聊文字，关窗前可主动复制", async ({ app, harness }, info) => {
  test.setTimeout(120_000);
  const stream = harness.provider.stream.bind(harness.provider);
  harness.provider.stream = async function* (request, signal) {
    if (request.sessionId?.endsWith(":reflect")) yield* textReply("{}");
    else yield* stream(request, signal);
  };
  const context = app.context();
  // Keep every clipboard interaction inside this test's page. Fail once to check recovery.
  await context.addInitScript(() => {
    let value = "";
    let blocked = true;
    Object.defineProperty(navigator, "clipboard", { value: {
      async writeText(text: string) {
        if (blocked) {
          blocked = false;
          throw new Error("clipboard unavailable");
        }
        value = text;
      },
      async readText() { return value; },
    } });
  });
  const url = app.url();
  let page = app;
  const openBot = async () => {
    await page.locator('[data-bot-nav="chat"]').click();
    await page.getByRole("button", { name: "千机 主聊天" }).click();
  };
  await openBot();
  await page.getByRole("button", { name: "新建 Bot" }).click();
  await page.getByRole("radio", { name: "代码审查" }).click();
  harness.provider.push(textReply("值班开始。"));
  await page.getByRole("button", { name: "创建", exact: true }).click();
  await expect(page.locator(".qj-sanctuary-bubble-bot").last()).toContainText("值班开始");
  await settled(page);
  await page.getByRole("button", { name: "新建群组" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "千机" }).check();
  await dialog.getByRole("checkbox", { name: "代码审查" }).check();
  await dialog.getByRole("textbox", { name: "群组名称" }).fill("交接班");
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(page.getByTestId("bot-group-chat")).toBeVisible();
  let handoff = "首次值班";
  for (let day = 1; day <= 7; day++) {
    await test.step("第 " + day + " 天", async () => {
      const primary = page.getByRole("button", { name: "千机 主聊天" });
      const group = page.getByTestId("bot-group-row").getByRole("button");
      const box = page.getByRole("textbox", { name: "群聊消息" });
      const input = page.locator("#muse-msg-input");
      const message = page.getByTestId("bot-group-message");
      const copy = page.getByRole("button", { name: "复制草稿文字" });
      const ticket = "工单 " + (200 + day) + "，核对退款时间";
      const notes = "第 " + day + " 天交班\n跟进待回复的客户。";
      await primary.click();
      await expect(input).toHaveValue("");
      await expect(copy).toHaveCount(0);
      await input.fill(ticket);
      await expect(page.getByText("草稿仅限当前窗口")).toBeVisible();
      await group.click();
      await expect(box).toHaveValue("");
      harness.provider.push(textReply("已接班 " + day));
      await box.fill(handoff);
      await box.press("Enter");
      await expect(message.last()).toContainText("已接班 " + day);
      await box.fill(notes);
      await page.reload();
      await openBot();
      await expect(input).toHaveValue(ticket);
      await expect(page.getByText(/只恢复了草稿文字.*附件/)).toBeVisible();
      await copy.click();
      await expect(page.getByText("复制失败，请选中文字手动复制")).toBeVisible();
      await expect(input).toHaveValue(ticket);
      await copy.press("Enter");
      await expect(page.getByText("已复制草稿文字")).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ticket);
      await group.click();
      await expect(box).toHaveValue(notes);
      await expect(page.getByText(/只恢复了草稿文字.*图片/)).toBeVisible();
      await expect(message).toHaveCount(day * 2);
      await expect(page.getByText("草稿仅限当前窗口")).toBeVisible();
      if (day === 7) await page.screenshot({ path: info.outputPath("handoff.png"), animations: "disabled" });
      await copy.click();
      await expect(page.getByText("已复制草稿文字")).toBeVisible();
      handoff = await page.evaluate(() => navigator.clipboard.readText());
      expect(handoff).toBe(notes);
      await expect(box).toHaveValue(notes);
      await expect(message).toHaveCount(day * 2);
      await page.close();
      page = await context.newPage();
      await page.goto(url);
      await openBot();
    });
  }
  await expect(page.locator("#muse-msg-input")).toHaveValue("");
  await page.getByTestId("bot-group-row").getByRole("button").click();
  await expect(page.getByRole("textbox", { name: "群聊消息" })).toHaveValue("");
  await expect(page.getByTestId("bot-group-message")).toHaveCount(14);
  await page.screenshot({ path: info.outputPath("reopened.png"), animations: "disabled" });
  await expect(page.getByRole("button", { name: "复制草稿文字" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "群聊消息" }).fill("password=" + "fictional");
  await expect(page.getByText(/草稿含敏感信息/)).toBeVisible();
  await expect(page.getByRole("button", { name: "复制草稿文字" })).toHaveCount(0);
});
