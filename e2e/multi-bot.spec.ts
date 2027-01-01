import { enterBot, expect, settled, test, textReply } from "./fixtures.ts";

const shots = process.env.QJ_SHOTS;

test("several Bots: create from a template, switch without mixing chats or drafts, edit, archive, restore, delete", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1360, height: 900 });
  // Answer background reflection (`:reflect`) out-of-band so it never takes a chat's scripted reply
  const baseStream = harness.provider.stream.bind(harness.provider);
  harness.provider.stream = async function* (request, signal) {
    if (request.sessionId?.endsWith(":reflect")) {
      yield* textReply("{}");
      return;
    }
    yield* baseStream(request, signal);
  };
  const shot = async (name: string) => {
    if (shots) await app.screenshot({ path: `${shots}/${name}.png`, animations: "disabled" });
  };
  const rail = app.getByTestId("bot-left-rail");
  const rows = rail.getByTestId("bot-roster-row");
  const composer = app.locator("#muse-msg-input");
  const reply = app.locator(".qj-sanctuary-bubble-bot");
  const row = (name: string) => rail.getByRole("button", { name: `${name} 主聊天` });

  await enterBot(app);
  await expect(rows).toHaveCount(1);
  harness.provider.push(textReply("主 Bot 的回答"));
  await composer.fill("第一个问题");
  await composer.press("Enter");
  await expect(reply.last()).toContainText("主 Bot 的回答");
  await composer.fill("主 Bot 没发出的草稿");

  await rail.getByRole("button", { name: "新建分身" }).click();
  await app.getByRole("radio", { name: "代码审查" }).click();
  await expect(app.getByRole("textbox", { name: "分身名称" })).toHaveValue("代码审查");
  await expect(app.getByTestId("bot-form-first-chat")).toContainText("问清要审查哪个仓库");
  await shot("create");
  // Once made, the Bot speaks first: its answer, and no message from the user
  harness.provider.push(textReply("你好，我是代码审查。要审查哪个仓库？"));
  await app.getByRole("button", { name: "创建", exact: true }).click();

  await expect(rows).toHaveCount(2);
  await expect(row("代码审查")).toHaveAttribute("aria-current", "page");
  await expect(reply.last()).toContainText("要审查哪个仓库？");
  await expect(app.locator(".qj-sanctuary-bubble-user")).toHaveCount(0);
  await expect(app.getByTestId("bot-stage")).not.toContainText("问清要审查哪个仓库");
  await settled(app);
  await shot("first-chat");
  await expect(composer).toHaveValue("");
  await expect(reply.filter({ hasText: "主 Bot 的回答" })).toHaveCount(0);
  await expect(rows.filter({ hasText: "千机" })).toContainText("主 Bot 的回答");
  await shot("new-bot");
  harness.provider.push(textReply("审查 Bot 的回答"));
  await composer.fill("你负责什么");
  await composer.press("Enter");
  await expect(reply.last()).toContainText("审查 Bot 的回答");
  await composer.fill("审查 Bot 的草稿");

  await row("千机").click();
  await expect(composer).toHaveValue("主 Bot 没发出的草稿");
  await expect(reply.last()).toContainText("主 Bot 的回答");
  await expect(reply.filter({ hasText: "审查 Bot 的回答" })).toHaveCount(0);
  await row("代码审查").click();
  await expect(composer).toHaveValue("审查 Bot 的草稿");
  await expect(reply.last()).toContainText("审查 Bot 的回答");
  await shot("switched");

  // A chat of another Bot is listed under it; opening it brings that Bot up at that chat.
  await rail.getByRole("button", { name: "新建 代码审查 的会话" }).click();
  harness.provider.push(textReply("审查 Bot 会话里的回答"));
  await composer.fill("会话里的问题");
  await composer.press("Enter");
  await expect(reply.last()).toContainText("审查 Bot 会话里的回答");
  await row("千机").click();
  await expect(reply.filter({ hasText: "审查 Bot 会话里的回答" })).toHaveCount(0);
  const reviewChats = rail.getByRole("group", { name: "代码审查 的会话" });
  await expect(reviewChats.getByTestId("bot-session-row")).toHaveCount(1);
  await shot("other-bot-chats");
  await reviewChats.getByTestId("bot-session-row").click();
  await expect(reply.last()).toContainText("审查 Bot 会话里的回答");
  await expect(reviewChats.getByTestId("bot-session-row").getByRole("button").first()).toHaveAttribute("aria-current", "page");
  await row("代码审查").click();
  await expect(composer).toHaveValue("审查 Bot 的草稿");

  // The Bot that was open comes back after a restart of the page.
  await app.reload();
  await expect(app.locator('[data-bot-id^="bot-"] [data-bot-nav="chat"]')).toBeVisible();

  await row("千机").click();
  await rail.getByRole("button", { name: "更多操作 代码审查" }).click();
  await shot("row-menu");
  await app.getByRole("menuitem", { name: "编辑分身" }).click();
  await expect(app.getByRole("textbox", { name: "人格与职责" })).toHaveValue(/负责在合并之前审查代码改动/);
  await app.getByRole("textbox", { name: "分身名称" }).fill("审查员");
  await shot("edit");
  // Ctrl+Enter saves, even from the persona's box
  await app.getByRole("textbox", { name: "人格与职责" }).press("Control+Enter");
  await expect(row("审查员")).toBeVisible();
  await expect(row("千机")).toBeVisible();

  // Settings say which Bot they are for, and can switch to another.
  await app.locator('[data-bot-nav="more"]').click();
  await app.getByRole("menuitem", { name: /^分身设置/ }).click();
  const roster = app.getByRole("region", { name: "我的分身" });
  await roster.getByRole("button", { name: "切换到审查员", exact: true }).click();
  await app.getByText("更多设置 · 审查员", { exact: true }).click();
  await expect(app.getByRole("textbox", { name: "分身名称" })).toHaveValue("审查员");
  await shot("settings");
  await roster.getByRole("button", { name: "切换到千机", exact: true }).click();
  await app.getByText("更多设置 · 千机", { exact: true }).click();
  await expect(app.getByRole("textbox", { name: "分身名称" })).toHaveValue("千机");
  await app.getByRole("button", { name: "返回工作区" }).click();

  // Archiving the Bot on screen brings the first one back.
  await row("审查员").click();
  await app.locator('[data-bot-nav="more"]').click();
  await app.getByRole("menuitem", { name: "归档" }).click();
  await expect(row("千机")).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "已归档 1" }).click();
  await shot("archived");
  await rail.getByRole("button", { name: "更多操作 审查员" }).click();
  await app.getByRole("menuitem", { name: "恢复" }).click();
  await expect(row("审查员")).toBeEnabled();

  await rail.getByRole("button", { name: "更多操作 审查员" }).click();
  await app.getByRole("menuitem", { name: "删除…" }).click();
  await shot("delete");
  await app.getByRole("button", { name: "删除", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(reply.last()).toContainText("主 Bot 的回答");
});
