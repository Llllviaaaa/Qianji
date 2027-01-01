import { join } from "node:path";
import type { Page } from "@playwright/test";
import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

const tool = (app: Page, id: string) => app.locator(`.pid-wb-topbar-controls [data-wb-tab="${id}"]`);
const button = (app: Page, name: string) => app.getByRole("button", { name, exact: true });
const tabs = (app: Page) => app.getByRole("tablist", { name: "已打开的文件与工具" });
const rail = (app: Page) => app.getByRole("complementary", { name: "右侧工作台" });

async function capture(app: Page, name: string) {
  const folder = process.env.QIANJI_QA_OUT;
  if (folder) await app.screenshot({ path: join(folder, name + ".png"), animations: "disabled" });
}

test("fixed tools switch one visible panel and preserve content through collapse, resize and overlays", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  const ids = ["files", "review", "terminal", "preview"];
  const visible = app.locator(".pid-wb-topbar-controls .pid-wb-top-toggle:visible");
  await expect(visible).toHaveCount(5);
  await expect(visible).toHaveText(["文件", "改动", "终端", "预览", ""]);
  // The preview plugin may remount as its runtime connects. Read one live toolbar
  // in a single frame so a detached button cannot contribute a synthetic x=0.
  const positions = () => app.getByRole("toolbar", { name: "工作区面板开关" }).evaluate(bar =>
    Array.from(bar.querySelectorAll(".pid-wb-top-toggle")).filter(el => el.getClientRects().length)
      .map(el => Math.round(el.getBoundingClientRect().x)));
  const original = await positions();
  expect(original).toHaveLength(5);
  expect(original.every((x, i) => x > (original[i - 1] ?? 0))).toBe(true);
  await tool(app, "files").click();
  await app.locator(".pid-wb-tree-main", { hasText: "notes.txt" }).click();
  await expect(rail(app).locator(".cm-content")).toContainText("hello from the workspace");
  await expect(rail(app).locator(".pid-wb-editor-tabs")).toHaveCount(0);
  await capture(app, "editor");
  const tree = app.locator(".pid-wb-file-tree-rail");
  const main = app.locator(".pid-wb-code-main");
  expect((await tree.boundingBox())?.x).toBeLessThan((await main.boundingBox())?.x ?? 0);
  await button(app, "收起文件树").click();
  await expect(tree).toBeHidden();
  await button(app, "展开文件树").click();
  for (const id of ids.slice(1)) {
    await tool(app, id).click();
    await expect(tool(app, id)).toHaveAttribute("aria-pressed", "true");
    await expect(rail(app).locator("[data-pane-id]:visible")).toHaveCount(1);
    await expect(rail(app).locator(`[data-pane-id="${id}"]`)).toBeVisible();
    expect(await positions()).toEqual(original);
    await capture(app, id);
  }
  await expect(tabs(app).getByRole("tab")).toHaveCount(4);
  await tool(app, "preview").click();
  await expect(rail(app)).toBeHidden();
  await tool(app, "files").click();
  await expect(tabs(app).getByRole("tab", { name: "notes.txt" })).toHaveAttribute("aria-selected", "true");
  await expect(tabs(app).getByRole("tab")).toHaveCount(4);
  await button(app, "放大工作区").click();
  await expect(rail(app)).toHaveClass(/maximized/);
  await tool(app, "review").click();
  await button(app, "还原宽度").click();
  await expect(rail(app)).not.toHaveClass(/maximized/);
  await tool(app, "files").click();
  await button(app, "放大工作区").click();
  await app.keyboard.press("Escape");
  await expect(rail(app)).toBeVisible();
  await expect(rail(app)).not.toHaveClass(/maximized/);
  const divider = app.getByRole("separator", { name: "调整右侧工作台宽度" });
  await expect(divider).toHaveAttribute("aria-valuenow", "596");
  await divider.press("ArrowLeft");
  await expect(divider).toHaveAttribute("aria-valuenow", "612");
  await divider.dblclick();
  await expect(divider).toHaveAttribute("aria-valuenow", "596");
  await app.setViewportSize({ width: 1200, height: 800 });
  await expect(rail(app)).not.toHaveClass(/is-overlay/);
  await expect.poll(() => rail(app).evaluate(el => el.clientWidth)).toBeGreaterThan(455);
  await expect(button(app, "所有已打开的标签")).toHaveCount(0);
  await expect.poll(() => tabs(app).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button(app, "更多工具").click();
  await button(app, "侧边对话").click();
  await expect(button(app, "所有已打开的标签")).toBeVisible();
  await button(app, "关闭 侧边对话").click();
  await expect(button(app, "所有已打开的标签")).toHaveCount(0);
  await app.setViewportSize({ width: 1024, height: 740 });
  await expect(rail(app)).toHaveClass(/is-overlay/);
  await capture(app, "compact");
  await button(app, "返回主对话").click({ position: { x: 16, y: 36 } });
  await expect(rail(app)).toBeHidden();
  await tool(app, "review").click();
  await app.keyboard.press("Escape");
  await expect(rail(app)).toBeHidden();
});

test("returning to a cleared terminal does not ask Windows to repaint its old buffer", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.evaluate(() => {
    const { __TAURI_INTERNALS__: tauri } = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
    };
    const invoke = tauri.invoke;
    tauri.invoke = async (cmd, args) => cmd === "terminal_shells" ? ["powershell.exe"] : invoke(cmd, args);
  });
  const requests = (name: string) => app.evaluate(cmd => (window as unknown as {
    __E2E_TAURI_CALLS__: { command: string }[];
  }).__E2E_TAURI_CALLS__.filter(call => call.command === cmd).length, name);
  await tool(app, "terminal").click();
  await expect.poll(() => requests("terminal_create")).toBe(1);
  await button(app, "清屏").click();
  const input = rail(app).locator(".xterm-helper-textarea");
  await expect(input).toBeFocused();
  const before = await requests("terminal_resize");
  await tool(app, "files").click();
  await expect(input).not.toBeFocused();
  await tool(app, "terminal").click();
  await expect(input).toBeFocused();
  expect(await requests("terminal_resize")).toBe(before);
  expect(await requests("terminal_create")).toBe(1);
  await app.getByRole("separator", { name: "调整右侧工作台宽度" }).press("ArrowLeft");
  await expect.poll(() => requests("terminal_resize")).toBeGreaterThan(before);
});

test("file search and creation keep duplicate names safe and focus the right field", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.keyboard.press("Control+p");
  const search = app.getByRole("textbox", { name: "查找文件" });
  await expect(search).toBeFocused();
  await search.fill("notes");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(button(app, "新建文件")).toBeInViewport();
  const openProject = rail(app).getByRole("button", { name: "打开项目文件夹", exact: true });
  await expect(openProject).toBeInViewport();
  await openProject.click();
  const opened = await app.evaluate(() => (window as unknown as {
    __E2E_TAURI_CALLS__: { command: string; args?: { path?: string } }[];
  }).__E2E_TAURI_CALLS__.findLast(call => call.command === "open_workspace_in_file_manager")?.args?.path);
  expect(opened).toBe(harness.workspace);
  await button(app, "新建文件").click();
  const name = app.getByRole("textbox", { name: "文件名", exact: true });
  await expect(name).toBeFocused();
  await name.fill("notes.txt");
  await name.press("Enter");
  await expect(app.getByRole("dialog").getByRole("alert")).toContainText("名称已存在");
  await name.fill("校验.md");
  await name.press("Enter");
  await expect(tabs(app).getByRole("tab", { name: "校验.md" })).toHaveAttribute("aria-selected", "true");
  await button(app, "文件树操作").click();
  await capture(app, "tree-actions");
  await button(app, "新建文件夹").click();
  await app.getByRole("textbox", { name: "文件夹名称" }).fill("草稿");
  await button(app, "创建").click();
  await expect(rail(app).getByText("草稿", { exact: true })).toBeVisible();
  await tool(app, "review").click();
  await button(app, "打开工具").click();
  await app.getByRole("group", { name: "打开工具" }).getByText("查找文件").click();
  await expect(search).toBeFocused();
  await app.locator(".pid-wb-tree-main").filter({ hasText: "notes.txt" }).click();
  await expect(rail(app).locator(".cm-content")).toContainText("hello from the workspace");
  await app.keyboard.press("Control+t");
  await expect(tool(app, "preview")).toHaveAttribute("aria-pressed", "true");
  await app.keyboard.press("Control+t");
  await expect(rail(app)).toBeHidden();
});

test("dark workbench at the minimum desktop size keeps menus and dismissal reachable", async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  await app.keyboard.press("Control+,");
  const settings = app.getByRole("region", { name: "设置", exact: true });
  await settings.getByRole("button", { name: "外观", exact: true }).click();
  await app.getByRole("radio", { name: "深色", exact: true }).click();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  await app.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await tool(app, "files").click();
  await expect(button(app, "收起工作区")).toBeInViewport({ ratio: 1 });
  await button(app, "打开工具").click();
  const menu = app.getByRole("group", { name: "打开工具" });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await menu.getByText("查找文件").click();
  await expect(app.getByRole("textbox", { name: "查找文件" })).toBeFocused();
  await button(app, "更多工具").click();
  await expect(app.getByRole("group", { name: "更多工具" })).toBeInViewport({ ratio: 1 });
  await capture(app, "dark-min-size");
  await app.keyboard.press("Escape");
  await expect(rail(app)).toBeVisible();
  await button(app, "收起工作区").click();
  await expect(rail(app)).toBeHidden();
});

test("more tools, overflow, keyboard navigation and explicit splits", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await button(app, "更多工具").click();
  const menu = app.getByRole("group", { name: "更多工具" });
  await expect(menu.getByRole("button").first()).toHaveText("侧边对话");
  await capture(app, "more");
  await button(app, "侧边对话").click();
  await expect(rail(app).locator('[data-pane-id="side-chat"]')).toBeVisible();
  await capture(app, "side");
  await button(app, "打开工具").click();
  await expect(app.getByRole("group", { name: "打开工具" })).toBeVisible();
  const plusMenu = app.getByRole("group", { name: "打开工具" });
  await expect(plusMenu.getByRole("button")).toHaveCount(4);
  await expect(plusMenu.getByText("侧边对话")).toHaveCount(0);
  await capture(app, "plus");
  await app.keyboard.press("Escape");
  await expect(button(app, "打开工具")).toBeFocused();
  for (const id of ["files", "review", "preview", "terminal"]) await tool(app, id).click();
  await expect(tabs(app).getByRole("tab")).toHaveText(["侧边对话", "工作区文件", "本次改动", "网页预览", "终端"]);
  const current = tabs(app).getByRole("tab", { name: "终端" });
  await current.press("Home");
  await expect(tabs(app).getByRole("tab").first()).toHaveAttribute("aria-selected", "true");
  await expect(button(app, "所有已打开的标签")).toBeVisible();
  await button(app, "所有已打开的标签").click();
  await capture(app, "overflow");
  await app.getByRole("group", { name: "所有已打开的标签" }).getByText("网页预览").click();
  await expect(tool(app, "preview")).toHaveAttribute("aria-pressed", "true");
  await button(app, "打开工具").click();
  await button(app, "平铺已打开的工具").click();
  await expect(rail(app).locator("[data-pane-id]:visible")).toHaveCount(5);
  await button(app, "切回标签").click();
  await expect(rail(app).locator("[data-pane-id]:visible")).toHaveCount(1);
});

test("editing and closing a dirty tab preserves the original draft unless discard is confirmed", async ({ app }) => {
  await tool(app, "files").click();
  const search = app.getByRole("textbox", { name: "查找文件" });
  await search.fill("notes");
  await expect(app.locator(".pid-wb-tree-main")).toHaveText("notes.txt");
  await search.press("Enter");
  const editor = rail(app).locator(".cm-content");
  await expect(editor).toContainText("hello from the workspace");
  await editor.click();
  await editor.press("Control+End");
  await app.keyboard.type("unsaved");
  await expect(editor).toContainText("unsaved");
  await tool(app, "review").click();
  await button(app, "收起工作区").click();
  await tool(app, "files").click();
  await expect(editor).toContainText("unsaved");
  app.once("dialog", dialog => dialog.dismiss());
  await button(app, "关闭 notes.txt").click();
  await expect(editor).toContainText("unsaved");
  await button(app, "在主对话中引用此文件").click();
  await expect(button(app, "移除附件 notes.txt")).toBeVisible();
  app.once("dialog", dialog => dialog.accept());
  await button(app, "关闭 notes.txt").click();
  await expect(tool(app, "review")).toHaveAttribute("aria-pressed", "true");
  await expect(tabs(app).getByRole("tab")).toHaveCount(1);
});

test("two conversations in one project restore their own tools, width, unsaved edits and preview", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  harness.provider.push(textReply("第一份清单"), textReply("第二份清单"));
  await tool(app, "files").click();
  await app.locator(".pid-wb-tree-main", { hasText: "notes.txt" }).click();
  const editor = rail(app).locator(".cm-content");
  await expect(editor).toContainText("hello from the workspace");
  await editor.click();
  await editor.press("Control+End");
  await app.keyboard.type("thread one");
  await send(app, "核对春季清单");
  await expect(answer(app, "第一份清单")).toBeVisible();
  await settled(app);
  await expect(editor).toContainText("thread one");
  await button(app, "收起文件树").click();
  const handle = app.locator(".pid-right-resizer");
  await handle.press("Shift+ArrowLeft");
  await tool(app, "preview").click();
  const url = rail(app).getByRole("textbox", { name: "浏览器预览地址" });
  await url.fill("localhost:5410/demo");
  await button(app, "手机宽度").click();
  await button(app, "新会话").click();
  await expect(rail(app)).toBeHidden();
  await send(app, "核对夏季清单");
  await expect(answer(app, "第二份清单")).toBeVisible();
  await settled(app);
  await tool(app, "files").click();
  await expect(tabs(app).getByRole("tab")).toHaveCount(1);
  await expect(app.locator(".pid-wb-file-tree-rail")).toBeVisible();
  await expect(editor).toHaveCount(0);
  await app.locator(".pid-wb-tree-main", { hasText: "notes.txt" }).click();
  await expect(editor).toContainText("hello from the workspace");
  await expect(editor).not.toContainText("thread one");
  await handle.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", "580");
  await app.locator(".sidebar-scroll .thread-row", { hasText: "核对春季清单" }).click();
  await expect(answer(app, "第一份清单")).toBeVisible();
  await expect(url).toHaveValue("localhost:5410/demo");
  await expect(button(app, "恢复自适应宽度")).toBeVisible();
  await expect(handle).toHaveAttribute("aria-valuenow", "644");
  await tabs(app).getByRole("tab", { name: "notes.txt" }).click();
  await expect(editor).toContainText("thread one");
  await expect(button(app, "展开文件树")).toBeVisible();
  await app.locator(".sidebar-scroll .thread-row", { hasText: "核对夏季清单" }).click();
  await expect(answer(app, "第二份清单")).toBeVisible();
  await expect(handle).toHaveAttribute("aria-valuenow", "580");
  await expect(editor).not.toContainText("thread one");
});

test("side chat can return a reply to the original draft, without sending it or leaking to another chat", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  const main = app.locator(".main-stage");
  const side = rail(app).locator(".side-chat-pane:visible");
  harness.provider.push(textReply("当前有一项待办。"), textReply("先导出清单再归档。"), textReply("新的计划。"));
  await send(app, "帮我整理一下待办");
  await expect(answer(app, "当前有一项待办。")).toBeVisible();
  await settled(app);
  await composer(main).fill("保留原文");
  await button(app, "更多工具").click();
  await button(app, "侧边对话").click();
  await expect(composer(side)).toBeEnabled();
  await composer(side).fill("应该按什么顺序来？");
  await side.getByTitle("发送").click();
  await expect(side.locator(".dshc-answer", { hasText: "先导出清单再归档。" })).toBeVisible();
  await expect(composer(main)).toHaveValue("保留原文");
  await capture(app, "side-answer");
  const apply = button(app, "放回主对话");
  await expect(rail(app).locator(".conversation-scroll .side-chat-apply-btn")).toBeVisible();
  await apply.click();
  await button(app, "已放入草稿").click();
  await expect(composer(main)).toHaveValue("保留原文\n\n先导出清单再归档。");
  await expect(main.locator(".dshc-answer", { hasText: "先导出清单再归档。" })).toHaveCount(0);
  await composer(side).fill("还有哪些限制？");
  await tool(app, "files").click();
  await tabs(app).getByRole("tab", { name: "侧边对话" }).click();
  await expect(composer(side)).toHaveValue("还有哪些限制？");
  await button(app, "新会话").click();
  await expect(rail(app)).toBeHidden();
  await composer(main).fill("新计划");
  await main.getByTitle("发送").click();
  await expect(answer(app, "新的计划。")).toBeVisible();
  await settled(app);
  await app.locator(".sidebar-scroll .thread-row", { hasText: "帮我整理一下待办" }).click();
  await expect(composer(side)).toHaveValue("还有哪些限制？");
  await expect(side.locator(".dshc-answer", { hasText: "先导出清单再归档。" })).toBeVisible();
  expect(harness.provider.requests).toHaveLength(3);
});

test("the last-turn view uses the repository checkpoint without exposing destructive actions", async ({ app }) => {
  await app.addInitScript(() => {
    Object.assign(window, {
      __E2E_GIT_SNAPSHOT__: { isRepository: true, branch: "main", files: [], diff: "" },
      __E2E_LAST_TURN__: {
        isRepository: true, branch: "main", startedAt: 1780000000,
        files: [{ path: "notes.txt", status: "M", unstaged: true }],
        diff: "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n@@ -1 +1 @@\n-任务草稿\n+本轮确认内容\n",
      },
    });
  });
  await app.reload();
  await app.setViewportSize({ width: 1440, height: 900 });
  await tool(app, "files").click();
  await button(app, "打开工具").click();
  await button(app, "查看本轮改动").click();
  await expect(rail(app)).toContainText("本轮确认内容");
  await expect(rail(app).getByRole("combobox", { name: "变更范围" })).toHaveValue("last-turn");
  await expect(rail(app).getByTitle("暂存文件")).toHaveCount(0);
  await expect(rail(app).getByRole("button", { name: /恢复文件|还原文件/ })).toHaveCount(0);
  await capture(app, "last-turn");
});

test("review, quote, preview and direct menu actions keep their scope", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.addInitScript(() => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: {
      isRepository: true, branch: "main", files: [{ path: "notes.txt", status: "M", unstaged: true }],
      diff: "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n@@ -1,3 +1,4 @@\n 交付清单\n-设计初稿\n+确认右栏布局\n+核对窄屏显示\n 验收通过\n",
    } });
  });
  await app.reload();
  harness.provider.push(textReply("我把右栏的设计和验收步骤整理到了清单里。"));
  await send(app, "把今天的设计验收步骤整理一下");
  await expect(answer(app, "整理到了清单里")).toBeVisible();
  await settled(app);
  await tool(app, "review").click();
  const card = rail(app).locator(".pid-wb-diff-card").first();
  await expect(card).toContainText("核对窄屏显示");
  await card.getByRole("button", { name: "添加行内批注" }).last().click();
  await card.getByRole("textbox").fill("这里还要补一项深色模式。");
  await capture(app, "review-note");
  await button(app, "保存批注").click();
  await app.getByRole("region", { name: "批注汇总操作栏" }).getByText("填入输入框").click();
  await expect(composer(app)).toHaveValue(/深色模式/);
  const summary = app.getByRole('button', { name: /展开完整批注并编辑/ });
  await expect(summary).toHaveText(/notes\.txt · .*第 \d+ 行这里还要补一项深色模式/);
  await expect(card.getByText("已加入草稿")).toBeVisible();
  await expect(rail(app).getByRole("button", { name: "打开预览", exact: true })).toBeVisible();
  expect(await summary.evaluate(node => node.closest(".composer-card")?.clientHeight)).toBeLessThanOrEqual(108);
  await expect(rail(app).getByText("发送给 Agent 修改")).toHaveCount(0);
  await capture(app, "review-filled");
  const prior = await composer(app).inputValue();
  await summary.click();
  await expect(composer(app)).toBeFocused();
  await expect(composer(app)).toHaveValue(prior);
  const addNote = card.getByRole("button", { name: "添加行内批注" }).first();
  await addNote.click();
  await card.getByRole("textbox").fill("保留原来的文件名");
  await card.getByRole("textbox").press("Escape");
  await expect(card.getByRole("textbox")).toHaveCount(0);
  await addNote.click();
  await expect(card.getByRole("textbox")).toHaveValue("保留原来的文件名");
  await app.setViewportSize({ width: 1024, height: 760 });
  await button(app, "加入草稿").click();
  await expect(rail(app)).toBeHidden();
  await expect(composer(app)).toHaveValue(/notes\.txt · .*第 \d+ 行\n保留原来的文件名$/);
  expect((await composer(app).inputValue()).startsWith(prior)).toBe(true);
  expect(harness.provider.requests).toHaveLength(1);
  await app.setViewportSize({ width: 1440, height: 900 });
  await tool(app, "review").click();
  await button(app, "打开工具").click();
  await button(app, "查看本轮改动").click();
  await expect(rail(app)).toContainText("还没有可供比较的轮次记录");
  await button(app, "查看全部改动").click();
  await expect(card).toContainText("核对窄屏显示");
  await card.getByTitle("在编辑器中打开").click();
  await expect(rail(app).locator(".cm-content")).toContainText("hello from the workspace");
  await button(app, "文件操作").click();
  await capture(app, "file-menu");
  await app.keyboard.press("Escape");
  await button(app, "更多工具").click();
  await app.getByRole("group", { name: "更多工具" }).getByText("项目成果").click();
  await expect(app.getByRole("dialog", { name: "项目成果" })).toBeVisible();
  await app.keyboard.press("Escape");
  await button(app, "更多工具").click();
  await button(app, "快捷键").click();
  await expect(app.getByRole("dialog", { name: "快捷键" })).toContainText("Ctrl+J");
  await app.keyboard.press("Escape");
  await button(app, "更多工具").click();
  await button(app, "权限审批").click();
  const settingsRegion = app.getByRole("region", { name: "设置", exact: true });
  await expect(settingsRegion.getByRole("heading", { name: "权限", exact: true, level: 1 })).toBeVisible();
  await expect(settingsRegion.getByText("审批选项", { exact: true })).toBeVisible();
});
