import { expect, test } from "./fixtures.ts";

test("a session sits under its Bot, survives a reload, and can be renamed, archived, restored and deleted", async ({ app }) => {
  await app.setViewportSize({ width: 1360, height: 850 });
  const chats = app.getByTestId("bot-sessions");
  const sessionRow = chats.getByTestId("bot-session-row");
  await app.locator('[data-bot-nav="chat"]').click();

  // Under the Bot: its main chat, and no other chat yet. No channels, groups or filters.
  await expect(chats.getByTestId("bot-main-chat-row")).toContainText("主聊天");
  await expect(sessionRow).toHaveCount(0);
  await expect(app.getByTestId("bot-left-rail")).not.toContainText("频道");

  await app.getByRole("button", { name: /^新建 .+ 的会话$/ }).click();
  await expect(sessionRow).toHaveCount(1);
  await expect(sessionRow).toContainText("新会话");
  await expect(sessionRow.getByRole("button").first()).toHaveAttribute("aria-current", "page");
  await expect(app.locator("#muse-msg-input")).toBeVisible();

  await sessionRow.hover();
  await sessionRow.getByRole("button", { name: /^更多会话操作/ }).click();
  await app.getByRole("menuitem", { name: "重命名" }).click();
  await app.getByRole("textbox", { name: "会话名称" }).fill("排查登录问题");
  await app.getByRole("button", { name: "保存", exact: true }).click();
  await expect(sessionRow).toContainText("排查登录问题");

  await app.reload();
  await app.locator('[data-bot-nav="chat"]').click();
  await expect(sessionRow).toContainText("排查登录问题");

  // An archived chat leaves the short list; "show all" lists it, last, and can restore it.
  await sessionRow.hover();
  await sessionRow.getByRole("button", { name: /^更多会话操作/ }).click();
  await app.getByRole("menuitem", { name: "归档" }).click();
  await expect(sessionRow).toHaveCount(0);
  await chats.getByRole("button", { name: /^显示全部/ }).click();
  await expect(sessionRow).toContainText("已归档");
  await sessionRow.hover();
  await sessionRow.getByRole("button", { name: /^更多会话操作/ }).click();
  await app.getByRole("menuitem", { name: "取消归档" }).click();
  await expect(sessionRow).not.toContainText("已归档");
  await chats.getByRole("button", { name: "收起" }).click();
  await expect(sessionRow).toHaveCount(1);

  await sessionRow.hover();
  await sessionRow.getByRole("button", { name: /^更多会话操作/ }).click();
  await app.getByRole("menuitem", { name: "删除会话 排查登录问题" }).click();
  await app.getByRole("menuitem", { name: "确认删除会话 排查登录问题" }).click();
  await expect(sessionRow).toHaveCount(0);
});
