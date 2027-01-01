import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

test("return to a morning follow-up after an afternoon task, without disclosing or sending the draft", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1080, height: 750 });
  const original = "梳理周五的验收问题";
  const note = "等小舟回复后再填，先不对外发送";
  const next = "整理下午的例会安排";
  const row = app.locator(".thread-row", { hasText: original });
  const fresh = app.getByRole("button", { name: "新会话", exact: true });
  harness.provider.push(textReply("还有两处待确认"), textReply("已整理议程"), textReply("已收到补充"));
  await send(app, original);
  await expect(answer(app, "还有两处待确认")).toBeVisible();
  await settled(app);
  await composer(app).fill(note);
  await fresh.click();
  await send(app, next);
  await expect(answer(app, "已整理议程")).toBeVisible();
  await settled(app);
  await fresh.click();
  await expect(app.getByTestId("home-resume")).toContainText(next);
  await harness.restart();
  await app.reload();
  await expect(row).toBeVisible();
  await expect(app.getByTestId("home-resume")).toContainText(next);
  await app.screenshot({ path: test.info().outputPath("evening-handoff.png"), animations: "disabled" });
  await expect(row).toContainText("草稿", { timeout: 2500 });
  await expect(row).not.toContainText(note);
  const unsent = app.getByRole("button", { name: /待续写.*梳理周五/ });
  await expect(unsent).toBeInViewport();
  await expect(unsent).not.toContainText(note);
  await unsent.click();
  await expect(composer(app)).toHaveValue(note);
  // Restored drafts can render while the reopened thread is still connecting.
  await expect(composer(app)).toBeEnabled();
  await expect(app.getByRole("button", { name: "发送", exact: true })).toBeEnabled();
  expect(harness.provider.requests).toHaveLength(2);
  await composer(app).press("Enter");
  await expect(answer(app, "已收到补充")).toBeVisible();
  await settled(app);
  await fresh.click();
  await expect(row).not.toContainText("草稿");
  await expect(unsent).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(3);
});

test("the collapsed project counts only hidden drafts without exposing their text", async ({ app, harness }) => {
  const fresh = app.getByRole("button", { name: "新会话", exact: true });
  const note = "等回执到齐再提交";
  for (let i = 1; i <= 7; i++) {
    harness.provider.push(textReply(`已登记第 ${i} 单`));
    await send(app, `核对工单 ${i}`);
    await expect(answer(app, `已登记第 ${i} 单`)).toBeVisible();
    await settled(app);
    if (i === 1 || i === 6) await composer(app).fill(note);
    await fresh.click();
  }
  const expand = app.getByRole("button", { name: "展开其余 2 个会话 · 1 份草稿" });
  await expect(expand).toBeVisible();
  await expect(app.locator(".sidebar-scroll")).not.toContainText(note);
  await expand.click();
  const first = app.locator(".thread-row", { hasText: "核对工单 1" });
  await expect(first).toContainText("草稿");
  await first.click();
  await expect(composer(app)).toHaveValue(note);
  await composer(app).clear();
  await fresh.click();
  await app.getByRole("button", { name: "收起", exact: true }).click();
  await expect(app.getByRole("button", { name: "展开其余 2 个会话", exact: true })).toBeVisible();
  expect(harness.provider.requests).toHaveLength(7);
});
