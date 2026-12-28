import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { answer, composer, expect, send, settled, test, textReply, userBubble } from "./fixtures.ts";

test("Escape from search results lets a writer refine the query and resume a draft", async ({ app, harness }) => {
  const chat = harness.host.host.ctx.sessions.create({ cwd: harness.workspace });
  chat.append("user", { content: [{ type: "text", text: "核对开票日期和交付清单" }] });
  chat.append("label", { title: "华东项目周报" });
  await chat.flush();
  await app.reload();
  const draft = composer(app);
  await draft.fill("华南还要确认");
  await draft.press("ArrowLeft");
  await draft.press("ArrowLeft");
  await app.keyboard.press("Control+k");
  const input = app.getByRole("textbox", { name: "搜索会话与项目" });
  await expect(input).toBeFocused();
  await app.keyboard.type("交付");
  const row = app.locator(".sidebar-scroll .thread-row");
  await expect(app.locator(".thread-search-snippet")).toContainText("交付");
  await input.press("ArrowDown");
  await expect(row).toBeFocused();
  await app.keyboard.press("Escape");
  await app.screenshot({ path: test.info().outputPath("search-escape.png") });
  await expect(input).toBeFocused({ timeout: 3000 });
  await app.keyboard.type("开票");
  await expect(input).toHaveValue("开票");
  await app.keyboard.press("Escape");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await app.keyboard.press("Escape");
  await expect(draft).toBeFocused({ timeout: 3000 });
  await app.keyboard.type("再次");
  await expect(draft).toHaveValue("华南还要再次确认");
  await expect(userBubble(app, "核对开票日期和交付清单")).toHaveCount(0);
});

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

test("Chinese results distinguish same-name projects and keyboard navigation leaves the pinned group", async ({ app, harness }) => {
  for (const area of ["华东", "华南"]) {
    const cwd = join(harness.workspace, area, "交付 工程");
    mkdirSync(cwd, { recursive: true });
    const chat = harness.host.host.ctx.sessions.create({ cwd, model: { provider: "scripted", model: "m" } });
    chat.append("user", { content: [{ type: "text", text: `${area}本周的开票日期` }] });
    chat.append("label", { title: "核对账单" });
    await chat.flush();
  }
  await app.reload();
  const headers = app.locator(".project-header-row");
  const east = headers.filter({ hasText: "华东/交付 工程" });
  const south = headers.filter({ hasText: "华南/交付 工程" });
  await expect(east).toHaveCount(1);
  await expect(south).toHaveCount(1);
  await app.keyboard.press("Control+k");
  const input = app.getByRole("textbox", { name: "搜索会话与项目" });
  await input.fill("华东 账单");
  await expect(app.locator(".sidebar-search-summary")).toContainText("1 个会话");
  const eastRow = app.locator(".thread-row-shell");
  await eastRow.hover();
  await eastRow.getByRole("button", { name: "置顶对话" }).click();
  await input.fill("核对");
  const pinned = app.locator(".thread-list-pinned .thread-row");
  const regular = app.locator(".sidebar-scroll .thread-row");
  await expect(app.locator(".sidebar-search-summary")).toContainText("2 个会话");
  await input.press("ArrowDown");
  await expect(pinned).toBeFocused();
  await expect(app.locator(".thread-list-pinned .thread-search-snippet")).toContainText("华东/交付 工程");
  await app.keyboard.press("ArrowDown");
  await expect(regular).toBeFocused();
  await app.keyboard.press("ArrowUp");
  await expect(pinned).toBeFocused();
  await app.keyboard.press("ArrowUp");
  await expect(input).toBeFocused();
  await input.fill("华南/交付 工程　开票日期");
  await expect(app.locator(".sidebar-search-summary")).toContainText("1 个会话");
  await expect(pinned).toHaveCount(0);
  await expect(south).toBeVisible();
  await expect(app.locator(".thread-search-snippet")).toContainText("开票日期");
  const result = app.locator(".thread-row-shell.has-snippet");
  await result.hover();
  await result.getByRole("button", { name: "归档对话" }).click();
  await expect(result).toHaveCount(0);
  await app.getByRole("button", { name: "搜索已归档会话" }).click();
  await expect(input).toHaveValue("华南/交付 工程　开票日期");
  await expect(app.locator(".dsh-claude-archive-row")).toContainText("开票日期");
  await input.press("Enter");
  await expect(userBubble(app, "华南本周的开票日期")).toBeVisible();
  await expect(userBubble(app, "华东本周的开票日期")).toHaveCount(0);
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
