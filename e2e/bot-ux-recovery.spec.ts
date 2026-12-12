import { expect, test, textReply } from "./fixtures.ts";

test.beforeEach(async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.locator('#mode-pill [data-mode-tab="bot"]').click();
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "bot");
});

test("Bot keeps main/side drafts, quotes and uploads separate across switches", async ({ app, harness }) => {
  const baseStream = harness.provider.stream.bind(harness.provider);
  harness.provider.stream = async function* (request, signal) {
    if (request.sessionId?.endsWith(":reflect")) {
      yield* textReply("{}");
      return;
    }
    yield* baseStream(request, signal);
  };

  const composer = app.locator("#muse-msg-input");
  const drawer = app.getByTestId("bot-side-drawer");
  const attachment = app.getByRole("button", { name: "移除 main-only.txt" });
  const quote = app.getByRole("button", { name: "取消引用" });
  harness.provider.push(textReply("主聊的模拟回执"));
  await composer.fill("初次发言");
  await composer.press("Enter");
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("主聊的模拟回执");
  await expect(composer).toHaveValue("");
  await app.locator(".qj-sanctuary-bubble-bot").last().hover();
  await app.getByTitle("引用回复").last().click();
  await composer.fill("仅主聊可见的草稿");
  await app.locator('.qj-muse-pill-composer input[type="file"]').setInputFiles({
    name: "main-only.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic"),
  });
  await expect(attachment).toBeVisible();
  await expect(quote).toBeVisible();

  await app.locator("#btn-toggle-chat-drawer").click();
  await drawer.getByTestId("bot-drawer-new-sidechat").click();
  await expect(drawer.getByTestId("bot-drawer-thread-row")).toBeVisible();
  await expect(composer).toHaveValue("");
  await expect(attachment).toHaveCount(0);
  await expect(quote).toHaveCount(0);
  await composer.fill("独立旁聊草稿");
  await drawer.getByText("主要聊天").click();
  await expect(composer).toHaveValue("仅主聊可见的草稿");
  await expect(attachment).toBeVisible();
  await expect(quote).toBeVisible();

  await drawer.getByTestId("bot-drawer-thread-row").click();
  await expect(composer).toHaveValue("独立旁聊草稿");
  harness.provider.push(textReply("旁聊已收到"));
  await composer.press("Enter");
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("旁聊已收到");
  await expect(composer).toHaveValue("");
  await drawer.getByText("主要聊天").click();
  await expect(composer).toHaveValue("仅主聊可见的草稿");
  await expect(attachment).toBeVisible();
  await expect(quote).toBeVisible();
});

test("Bot creates a text-only space and opens that specific space directly from search", async ({ app }) => {
  await app.locator('[data-bot-nav="spaces"]').click();
  const topic = app.getByRole("textbox", { name: "空间主题" });
  await expect(topic).toBeVisible();
  await expect(app.getByTestId("composer-plus-btn")).toHaveCount(0);
  await expect(app.getByRole("button", { name: "语音输入" })).toHaveCount(0);
  await topic.fill("项目验证空间甲");
  await topic.press("Enter");
  await expect(app.getByText("项目验证空间甲", { exact: true }).first()).toBeVisible();
  await expect(topic).toHaveValue("");
  await topic.fill("项目验证空间乙");
  await app.getByRole("button", { name: "创建空间", exact: true }).last().click();
  await expect(app.getByText("项目验证空间乙", { exact: true }).first()).toBeVisible();
  await app.locator('[data-bot-nav="search"]').click();
  await app.getByRole("textbox", { name: "搜索分身内容" }).fill("项目验证空间");
  await app.locator(".qj-muse-search-hit-title").filter({ hasText: "项目验证空间甲" }).first().click();
  await expect(app.locator(".qj-muse-editor-modal .qj-muse-modal-title")).toHaveText("项目验证空间甲");
  await app.getByRole("button", { name: "关闭空间详情" }).click();
  await expect(app.locator(".qj-muse-editor-modal")).toHaveCount(0);
});

test("Bot feedback is stored only locally and can be reopened after a reload", async ({ app }) => {
  const openIssue = async () => {
    await app.locator('[data-bot-nav="more"]').click();
    await app.getByRole("menuitem", { name: "报告问题" }).click();
  };
  await openIssue();
  await app.getByRole("textbox", { name: "问题描述" }).fill("回归样本，仅限本机");
  await app.getByRole("button", { name: "保存到本机" }).click();
  await expect(app.getByText("本机记录（1）")).toBeVisible();
  await app.reload();
  await app.locator('#mode-pill [data-mode-tab="bot"]').click();
  await openIssue();
  await app.locator(".qj-muse-compact-modal details summary").click();
  await expect(app.getByText("回归样本，仅限本机", { exact: true })).toBeVisible();
});
