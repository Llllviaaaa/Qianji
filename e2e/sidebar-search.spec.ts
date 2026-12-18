import { answer, expect, send, settled, test, textReply } from "./fixtures.ts";

test("Ctrl+K can find and open a result by keyboard without catching IME Enter", async ({ app, harness }) => {
  for (const id of ["first", "second"]) {
    harness.provider.push(textReply(`记录 KeepKeyboardMatch ${id}`));
    await send(app, `示例会话 ${id}`);
    await expect(answer(app, `KeepKeyboardMatch ${id}`)).toBeVisible();
    await settled(app);
    await app.getByRole("button", { name: "新会话" }).click();
  }

  await app.keyboard.press("Control+k");
  const input = app.getByRole("textbox", { name: "搜索会话与项目" });
  await expect(input).toBeFocused();
  await input.fill("keepkeyboardmatch");
  const rows = app.locator(".sidebar-scroll .thread-row");
  await expect(rows).toHaveCount(2);
  await expect(app.locator(".thread-search-snippet mark")).toHaveText(["KeepKeyboardMatch", "KeepKeyboardMatch"]);
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(input).toBeFocused();
  await input.press("ArrowDown");
  await expect(rows.first()).toBeFocused();
  await app.keyboard.press("ArrowUp");
  await expect(input).toBeFocused();
  await input.press("ArrowUp");
  await expect(rows.last()).toBeFocused();
  await app.keyboard.press("Enter");
  await expect(answer(app, "KeepKeyboardMatch first")).toBeVisible();
  // Opening a result clears the filter.
  await expect(input).toHaveValue("");

  await app.keyboard.press("Control+k");
  await input.fill("second");
  await expect(rows).toHaveCount(1);
  await input.press("Enter");
  await expect(answer(app, "KeepKeyboardMatch second")).toBeVisible();
});

test("body-only matches disappear on archive, can be found in archives and survive cancelling delete", async ({ app, harness }) => {
  harness.provider.push(textReply("这段回复中有 ArchivePhrase421 这个关键词"));
  await send(app, "第一份实验记录");
  await expect(answer(app, "ArchivePhrase421")).toBeVisible();
  await settled(app);
  await app.getByRole("button", { name: "新会话" }).click();
  await app.keyboard.press("Control+k");
  const input = app.getByRole("textbox", { name: "搜索会话与项目" });
  await input.fill("ArchivePhrase421");
  const searchResult = app.locator(".thread-row-shell.has-snippet");
  await searchResult.hover();
  await searchResult.getByRole("button", { name: "归档对话" }).click();
  await expect(searchResult).toHaveCount(0);
  await app.getByRole("button", { name: "搜索已归档会话" }).click();
  await expect(input).toHaveValue("ArchivePhrase421");
  const archived = app.locator(".dsh-claude-archive-row");
  await expect(archived.locator("mark")).toHaveText("ArchivePhrase421");
  await archived.hover();
  const dialog = app.waitForEvent("dialog");
  const deletion = archived.getByRole("button", { name: "删除会话" }).click();
  const confirmation = await dialog;
  await confirmation.dismiss();
  await deletion;
  expect(confirmation.message()).toContain("无法恢复");
  await expect(archived).toBeVisible();
  await archived.getByRole("button", { name: "取消归档" }).click();
  await app.getByRole("button", { name: "返回当前会话" }).click();
  await expect(searchResult).toHaveCount(1);
});

test("filtered group archive confirms its scope, preserves other conversations and survives reload", async ({ app, harness }) => {
  for (const label of ["KeepSeparate", "ScopeCheckOne", "ScopeCheckTwo"]) {
    if (label !== "KeepSeparate") await app.getByRole("button", { name: "新会话" }).click();
    harness.provider.push(textReply(`已记录 ${label}`));
    await send(app, `创建 ${label}`);
    await expect(answer(app, label)).toBeVisible();
    await settled(app);
  }
  const filter = app.getByRole("textbox", { name: "搜索会话与项目" });
  const rows = app.locator(".sidebar-scroll .thread-row");
  await app.keyboard.press("Control+k");
  await filter.fill("ScopeCheck");
  await expect(app.locator(".sidebar-search-summary")).toContainText("2 个会话");
  for (const confirm of [false, true]) {
    await app.locator(".project-header-row").hover();
    await app.getByRole("button", { name: /项目操作/ }).click();
    const dialog = app.waitForEvent("dialog");
    const archive = app.getByRole("menuitem", { name: "归档匹配会话 (2)" }).click();
    const confirmation = await dialog;
    if (confirm) await confirmation.accept();
    else await confirmation.dismiss();
    await archive;
    expect(confirmation.message()).toContain("匹配的 2 个会话");
    await expect(rows).toHaveCount(confirm ? 0 : 2);
  }
  await expect(app.getByRole("button", { name: "搜索已归档会话" })).toBeVisible();
  await filter.press("Escape");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("KeepSeparate");
  const back = app.locator(".window-menubar").getByRole("button", { name: "后退" });
  if (await back.isEnabled()) {
    await back.click();
    await expect(answer(app, "ScopeCheckTwo")).toHaveCount(0);
  }
  await app.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("KeepSeparate");
  await app.getByRole("button", { name: "筛选与分组" }).click();
  await app.getByRole("menuitemradio", { name: "已归档会话" }).click();
  await expect(app.locator(".dsh-claude-archive-row")).toHaveCount(2);
});

test("an archived body match remains discoverable behind over a hundred active title matches", async ({ app, harness }) => {
  const sessions = harness.host.host.ctx.sessions;
  const query = "ArchiveOverflow913";
  const archived = sessions.create({ cwd: harness.workspace });
  archived.append("user", { content: [{ type: "text", text: "已归档的实验记录" }] });
  archived.append("user", { content: [{ type: "text", text: `第二段提到了 ${query}` }] });
  archived.append("label", { archived: true });
  await archived.flush();
  for (let i = 0; i < 102; i += 1) {
    const active = sessions.create({ cwd: harness.workspace });
    active.append("label", { title: `${query} ${i}` });
  }
  const combined = await sessions.search(query, { includeArchived: true, limit: 100 });
  expect(combined).toHaveLength(100);
  expect(combined.some((hit) => hit.session.id === archived.id)).toBe(false);

  await app.getByRole("button", { name: "筛选与分组" }).click();
  await app.getByRole("menuitemradio", { name: "已归档会话" }).click();
  await app.keyboard.press("Control+k");
  await app.getByRole("textbox", { name: "搜索会话与项目" }).fill(query);
  const row = app.locator(".dsh-claude-archive-row");
  await expect(row.locator("mark")).toHaveText(query);
  await expect(row).toContainText("已归档的实验记录");
});
