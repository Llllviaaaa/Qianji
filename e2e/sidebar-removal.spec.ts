import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

test("renaming a title-only hit immediately removes it from a filtered archive selection", async ({ app, harness }) => {
  harness.provider.push(textReply("普通回复"));
  await send(app, "正文没有筛选关键词");
  await expect(answer(app, "普通回复")).toBeVisible();
  await settled(app);
  const row = app.locator(".sidebar-scroll .thread-row");
  const rename = async (name: string) => {
    await row.click({ button: "right" });
    await app.getByRole("menuitem", { name: "重命名对话" }).click();
    const draft = app.getByRole("textbox", { name: "会话名称" });
    await draft.fill(name);
    await draft.press("Enter");
  };
  await rename("UniqueLabel829");
  await expect(row).toContainText("UniqueLabel829");
  await app.keyboard.press("Control+k");
  const search = app.getByRole("textbox", { name: "搜索会话与项目" });
  await search.fill("UniqueLabel829");
  await expect(app.locator(".sidebar-search-summary")).toContainText("1 个会话");
  await rename("另一个标题");
  await expect(app.getByRole("button", { name: "搜索已归档会话" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(search).toHaveValue("UniqueLabel829");
  await search.press("Escape");
  await expect(row).toContainText("另一个标题");
});

// Full pages cover the session list, so archiving behind the plugins page is
// covered in tests/test-sidebar-removal.test.ts; this is the path the list offers.
test("archiving the open conversation returns to a clean home rather than its draft", async ({ app, harness }) => {
  harness.provider.push(textReply("已完成回复"));
  await send(app, "要归档的会话");
  await expect(answer(app, "已完成回复")).toBeVisible();
  await settled(app);
  await composer(app).fill("保留在旧会话的草稿");
  const row = app.locator(".sidebar-scroll .thread-row-shell");
  await row.hover();
  await row.getByRole("button", { name: "归档对话" }).click();
  await expect(app.getByText("已归档对话", { exact: true })).toBeVisible();
  await expect(app.locator(".task-start-composer textarea.composer-input")).toHaveValue("");
  await expect(app.locator(".sidebar-scroll .thread-row")).toHaveCount(0);
});
