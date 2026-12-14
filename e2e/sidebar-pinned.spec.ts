import { expect, send, settled, test, textReply } from "./fixtures.ts";

test("pinned conversations move out of their project into a top-level section", async ({ app, harness }) => {
  harness.provider.push(textReply("好的"), textReply("收到"));
  for (const text of ["第一个会话", "第二个会话"]) {
    await send(app, text);
    await settled(app);
    await app.getByRole("button", { name: "新会话" }).first().click();
  }
  const pinned = app.locator(".thread-list-pinned");
  const row = (name: string) => app.locator(".thread-row-shell", { hasText: name });
  await expect(pinned).toHaveCount(0);

  await row("第一个会话").hover();
  await row("第一个会话").getByRole("button", { name: "置顶对话" }).click();
  await expect(pinned.getByText("置顶", { exact: true })).toBeVisible();
  await expect(pinned.locator(".thread-title")).toHaveText(["第一个会话"]);
  // The pinned conversation is no longer listed under its project.
  await expect(app.locator(".thread-row-shell .thread-title", { hasText: "第一个会话" })).toHaveCount(1);
  await expect(app.locator(".thread-row-shell .thread-title", { hasText: "第二个会话" })).toHaveCount(1);

  await row("第一个会话").hover();
  await row("第一个会话").getByRole("button", { name: "取消置顶对话" }).click();
  await expect(pinned).toHaveCount(0);
  await expect(app.locator(".thread-row-shell .thread-title")).toHaveCount(2);
});
