import { expect, openBotView, test } from "./fixtures.ts";

test("a refused return and a lost receipt preserve one verified summary across reload", async ({ app, harness }, info) => {
  test.setTimeout(100_000);
  const attempts: string[] = [];
  await app.routeWebSocket(/.*/, ws => {
    const server = ws.connectToServer();
    let loseReceipt: number | string | undefined;
    const refuse = (id: string | number) =>
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: "模拟连接中断" } }));
    ws.onMessage(message => {
      if (typeof message === "string" && message.includes("bot.handoff.complete")) {
        const request = JSON.parse(message);
        if (request.method === "bot.handoff.complete") {
          attempts.push(request.params.requestId);
          if (attempts.length === 1) return refuse(request.id);
          if (attempts.length === 2) loseReceipt = request.id;
        }
      }
      server.send(message);
    });
    server.onMessage(message => {
      if (loseReceipt !== undefined && typeof message === "string") {
        const response = JSON.parse(message);
        if (response.id === loseReceipt && response.result?.ok) {
          loseReceipt = undefined;
          return refuse(response.id);
        }
      }
      ws.send(message);
    });
  });
  await app.reload();
  await app.locator('[data-bot-nav="chat"]').click();
  await openBotView(app, "spaces");
  const input = app.locator("#muse-msg-input");
  await input.fill("我想创建一个空间，关于 回传核对");
  await input.press("Enter");
  await expect(app.getByText("回传核对").first()).toBeVisible();
  await openBotView(app, "library");
  await app.getByText("回传核对").first().click();
  await app.getByRole("button", { name: /在 Agent 工作台中打开/ }).click();

  const chip = app.getByTestId("bot-handoff-return");
  const dialog = app.getByRole("dialog", { name: "回传到分身主聊天" });
  const summary = "已核对原稿，待确认第二段";
  await chip.getByRole("button").click();
  await dialog.getByLabel("任务摘要").fill(summary);
  await dialog.getByRole("button", { name: "确认回传" }).click();
  await expect(dialog.getByRole("alert")).toContainText("模拟连接中断");
  await expect(app.getByText(/已回传任务摘要/)).toHaveCount(0);
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "agent");
  await app.screenshot({ path: info.outputPath("return-failure.png") });
  await dialog.getByRole("button", { name: "重试回传" }).click();
  await expect(dialog.getByRole("alert")).toContainText("模拟连接中断");
  await expect.poll(() => attempts.length).toBe(2);
  await harness.restart();
  await app.reload();
  await chip.getByRole("button").click();
  await expect(dialog.getByLabel("任务摘要")).toHaveValue(summary);
  await dialog.getByRole("button", { name: "重试回传" }).click();
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "bot");
  await expect(chip).toHaveCount(0);
  expect(attempts).toHaveLength(3);
  expect(attempts[0]).toBeTruthy();
  expect(new Set(attempts).size).toBe(1);
  await app.reload();
  await app.locator('[data-bot-nav="chat"]').click();
  await expect(app.locator(".qj-sanctuary-bubble-bot").filter({ hasText: summary })).toHaveCount(1);
});

test("returning a side chat does not write to the main chat, and opening it alone makes no claim", async ({ app }) => {
  await app.locator('[data-bot-nav="chat"]').click();
  await app.getByRole("button", { name: /^新建 .+ 的会话$/ }).click();
  const row = app.getByTestId("bot-session-row");
  const open = async () => {
    await row.hover();
    await row.getByRole("button", { name: /^更多会话操作/ }).click();
    await app.getByRole("menuitem", { name: "在工作台中打开" }).click();
    await app.getByTestId("bot-handoff-return").getByRole("button").click();
  };
  const dialog = app.getByRole("dialog", { name: "回传到原会话" });
  await open();
  await dialog.getByRole("button", { name: "仅返回，不发送" }).click();
  await expect(app.locator(".qj-sanctuary-bubble-bot")).toHaveCount(0);
  await open();
  await dialog.getByLabel("任务摘要").fill("检查完旁聊附件");
  await dialog.getByRole("button", { name: "继续工作" }).click();
  await app.getByTestId("bot-handoff-return").getByRole("button").click();
  await expect(dialog.getByLabel("任务摘要")).toHaveValue("检查完旁聊附件");
  await dialog.getByRole("button", { name: "确认回传" }).click();
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "bot");
  await app.reload();
  await app.locator('[data-bot-nav="chat"]').click();
  await row.getByRole("button").first().click();
  await expect(app.locator(".qj-sanctuary-bubble-bot")).toHaveCount(1);
  await expect(app.locator(".qj-sanctuary-bubble-bot")).toContainText("检查完旁聊附件");
  await app.getByTestId("bot-main-chat-row").getByRole("button").first().click();
  await expect(app.locator(".qj-sanctuary-bubble-bot")).toHaveCount(0);
});
