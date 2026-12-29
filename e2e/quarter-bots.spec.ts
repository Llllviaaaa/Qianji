import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

test("客服主管在季度群聊里按助理找回承诺，草稿留在原群", async ({ app, harness }, info) => {
  const day = 86_400_000;
  const createdAt = Date.now() - 90 * day;
  const messages = Array.from({ length: 90 }, (_, index) => {
    const at = createdAt + index * day;
    const ticket = "QJ-" + (3100 + index);
    return [
      { id: "u" + index, from: "user", name: "我", text: ticket + " 核对取件", at },
      { id: "a" + index, from: "aftercare", name: "售后助理", text: ticket + " 等待退款", at: at + 1 },
      { id: "b" + index, from: "delivery", name: "物流助理", text: ticket + " 次日取件", at: at + 2 },
    ];
  }).flat();
  const common = {
    createdAt, updatedAt: Date.now(), memberIds: ["aftercare", "delivery"], reply: { mode: "mentions" },
    backing: {}, seen: {}, hops: 0,
  };
  const groups = [
    { ...common, id: "main-room", name: "季度交接", messages: [
      ...messages,
      { id: "failed", from: "delivery", name: "物流助理", text: "QJ-3101 请求失败", at: Date.now(), failed: true },
      { id: "note", from: "system", name: "系统", text: "QJ-3101 备注", at: Date.now() },
    ] },
    { ...common, id: "another-room", name: "其他班组", messages: [
      { id: "former", from: "former-delivery", name: "物流助理", text: "QJ-3101 原班次要求上门", at: createdAt },
      { id: "private", from: "delivery", name: "物流助理", text: "QJ-3101 其他班组内容", at: Date.now() },
    ] },
  ];
  await harness.restart(async () => {
    const directory = join(harness.dataDir, "bot-harness", "bot");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "groups.json"), JSON.stringify({ version: 1, groups }));
  });
  await app.reload();
  await app.locator('[data-bot-nav="chat"]').click();
  const room = (name: string) => app.getByTestId("bot-group-row").filter({ hasText: name }).getByRole("button");
  await room("季度交接").click();
  const draft = app.getByRole("textbox", { name: "群聊消息" });
  const trigger = app.getByRole("button", { name: "查找群内回复" });
  const sent = app.getByTestId("bot-group-message");
  await expect(sent).toHaveCount(271);
  await draft.fill("夜班待确认，暂不发送");
  await trigger.click();
  const dialog = app.getByRole("dialog", { name: "查找群内回复" });
  const query = dialog.getByRole("textbox", { name: "回复关键词" });
  const author = dialog.getByRole("combobox", { name: "筛选回复人" });
  await expect(dialog.getByRole("status")).toContainText("180 条回复");
  await dialog.getByRole("button", { name: "显示更早的回复" }).click();
  await expect(dialog.getByRole("button", { name: /QJ-3170/ })).toHaveCount(2);
  await query.fill(" qj-3101 ");
  await expect(dialog.getByRole("status")).toContainText("共 2 条回复");
  await author.selectOption({ label: "物流助理" });
  await expect(dialog.getByRole("status")).toContainText("共 1 条回复");
  await query.fill("等待退款");
  await expect(dialog.getByRole("status")).toContainText("没有匹配");
  await query.fill("qj-3101");
  await app.screenshot({ path: info.outputPath("quarter-replies.png") });
  await dialog.getByRole("button", { name: /QJ-3101 次日取件/ }).click();
  await expect(dialog).toBeHidden();
  await expect(app.locator('[data-message-id="b1"]')).toBeInViewport();
  await expect(draft).toHaveValue("夜班待确认，暂不发送");
  await expect(sent).toHaveCount(271);
  await room("其他班组").click();
  await expect(draft).toHaveValue("");
  await trigger.click();
  await expect(query).toHaveValue("");
  await expect(author).toHaveValue("");
  await expect(dialog.getByRole("status")).toContainText("共 2 条回复");
  await expect(dialog.getByText("QJ-3101 其他班组内容")).toBeVisible();
  await author.selectOption({ label: "物流助理（已离群）" });
  await expect(dialog.getByRole("status")).toContainText("共 1 条回复");
  await dialog.getByRole("button", { name: /物流助理（已离群）.*原班次要求上门/ }).click();
  await expect(app.locator('[data-message-id="former"]')).toHaveClass(/found/);
  await trigger.click();
  await expect(author).toHaveValue("");
  await query.press("Escape");
  await expect(trigger).toBeFocused();
  await room("季度交接").click();
  await expect(draft).toHaveValue("夜班待确认，暂不发送");
});
