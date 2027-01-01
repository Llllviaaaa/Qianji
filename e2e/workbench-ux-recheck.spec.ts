import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { composer, expect, test } from "./fixtures.ts";

test("a review draft survives folding the diff and remains separate from the other side of the same line", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1080, height: 740 });
  await app.addInitScript(() => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: {
      isRepository: true, branch: "main", files: [{ path: "notes.txt", status: "M", unstaged: true }],
      diff: "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n@@ -1 +1 @@\n-旧版说明\n+新版说明\n",
    } });
  });
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="review"]').click();
  const card = app.locator(".pid-wb-diff-card").filter({ hasText: "notes.txt" });
  const add = card.getByRole("button", { name: "添加行内批注" });
  const input = card.getByRole("textbox");
  const header = card.locator(".pid-wb-diff-title");
  await add.last().click();
  await input.fill("请保留升级步骤");
  await header.click();
  await expect(input).toHaveCount(0);
  await header.click();
  await expect(input).toBeVisible();
  await app.screenshot({ path: test.info().outputPath("review-draft.png") });
  await expect.soft(input).toHaveValue("请保留升级步骤", { timeout: 1500 });
  await add.first().click();
  await expect(input).toHaveValue("");
  await input.fill("旧文档暂不删除");
  await input.press("Control+Enter");
  await add.last().click();
  await expect(input).toHaveValue("请保留升级步骤", { timeout: 1500 });
  await input.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true });
  await expect(input).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await add.last().click();
  await expect(input).toHaveValue("请保留升级步骤");
  await card.getByRole("button", { name: "取消", exact: true }).click();
  await add.last().click();
  await expect(input).toHaveValue("");
  await expect(card.locator(".pid-wb-inline-comment-body")).toHaveText("旧文档暂不删除");
  expect(harness.provider.requests).toHaveLength(0);
});

function notesSnapshot(text: string) {
  const paths = ["notes.txt", "docs/notes.txt"];
  return {
    isRepository: true,
    branch: "main",
    files: paths.map(path => ({ path, status: "M", unstaged: true })),
    diff: paths.map(path =>
      `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-旧版说明\n+${text}\n`,
    ).join(""),
  };
}

async function openSavedReview(app: Page) {
  await app.addInitScript(snapshot => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: snapshot });
  }, notesSnapshot("第一版升级步骤"));
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="review"]').click();
  const card = (path: string) => app.locator(".pid-wb-diff-card").filter({
    has: app.locator(`.pid-wb-diff-path[title="${path}"]`),
  });
  const root = card("notes.txt");
  const nested = card("docs/notes.txt");
  await app.getByRole("button", { name: "跳转到改动" }).click();
  await app.getByRole("group", { name: "跳转到改动" }).getByTitle("docs/notes.txt").click();
  await expect(nested.locator(".pid-wb-diff-title")).toBeFocused();
  const input = root.getByRole("textbox");
  const add = root.getByRole("button", { name: "添加行内批注" }).last();
  await add.click();
  await input.fill("只改根目录的步骤");
  await input.press("Control+Enter");
  await expect(root.locator(".pid-wb-inline-comment-body")).toHaveText("只改根目录的步骤");
  return { root, nested, input, add };
}

test("saved review comments stay with the exact file even when paths share a suffix", async ({ app }) => {
  const { root, nested } = await openSavedReview(app);
  await expect(nested).toBeVisible();
  await expect(nested.locator(".pid-wb-inline-comment-box.is-user")).toHaveCount(0, { timeout: 1500 });
  await nested.getByRole("button", { name: "添加行内批注" }).last().click();
  await nested.getByRole("textbox").fill("只改子目录");
  await nested.getByRole("textbox").press("Control+Enter");
  await nested.getByTitle("删除批注").click();
  await expect(root.locator(".pid-wb-inline-comment-body")).toHaveText("只改根目录的步骤");
});

test("saved review comments cannot be restored by a pending edit after delete or clear", async ({ app }) => {
  const { root, input, add } = await openSavedReview(app);
  const bar = app.getByRole("region", { name: "批注汇总操作栏" });
  await root.getByTitle("编辑批注").click();
  await input.fill("未保存的修改");
  await root.getByTitle("删除批注").click();
  await expect(bar).toHaveCount(0);
  await expect(input).toHaveCount(0, { timeout: 1500 });
  await add.click();
  await expect(input).toHaveValue("");
  await input.fill("另一条批注");
  await input.press("Control+Enter");
  await root.getByTitle("编辑批注").click();
  await input.fill("这次清空");
  await bar.getByRole("button", { name: "清空" }).click();
  await expect(bar).toHaveCount(0);
  await expect(input).toHaveCount(0);
});

test("saved review comments keep their original context when the line changes", async ({ app }) => {
  const { root, input } = await openSavedReview(app);
  await app.evaluate(snapshot => {
    Object.assign(window, { __E2E_GIT_SNAPSHOT__: snapshot });
  }, notesSnapshot("第二版升级步骤"));
  await app.getByTitle("刷新变更").click();
  await expect(root.getByText("第二版升级步骤", { exact: true })).toBeVisible();
  await root.getByTitle("编辑批注").click();
  await expect(input).toHaveValue("只改根目录的步骤", { timeout: 1500 });
  await expect(root.getByText(/此行已变化.*第一版升级步骤/)).toBeVisible();
  await input.fill("补充原来的升级步骤");
  await input.press("Control+Enter");
  await app.getByRole("region", { name: "批注汇总操作栏" }).getByText("填入输入框").click();
  await expect(composer(app)).toHaveValue(/第一版升级步骤[\s\S]*补充原来的升级步骤/);
  await expect(composer(app)).not.toHaveValue(/第二版升级步骤/);
});

test("pane switcher hits text, row space and only the 26px plus at narrow and wide widths", async ({ app }) => {
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="files"]').click();
  await app.getByRole("button", { name: "更多工具", exact: true }).click();
  await app.getByRole("button", { name: "开启平铺模式", exact: true }).click();
  const files = app.locator('[data-pane-id="files"]');
  const review = app.locator('[data-pane-id="review"]');
  const menu = app.getByRole("menu", { name: "切换右侧面板" });
  const changes = menu.locator(".pid-wb-switcher-row", { hasText: "代码变更" });
  const label = changes.locator(".pid-wb-switcher-label");
  const plus = changes.locator(".pid-wb-switcher-split-btn");
  for (const width of [800, 1000, 1200, 1280, 1440]) {
    await app.setViewportSize({ width, height: 800 });
    await files.locator(".pid-wb-pane-switcher-btn").click();
    await expect(plus).toBeVisible();
    expect((await plus.boundingBox())?.width).toBe(26);
    expect((await label.boundingBox())?.width).toBeGreaterThan(36);
    expect((await label.boundingBox())?.height).toBeLessThanOrEqual(28);
    await label.click();
    await expect(review).toBeVisible();
    await expect(files).toHaveCount(0);
    await review.locator(".pid-wb-pane-switcher-btn").click();
    await menu.locator(".pid-wb-switcher-row", { hasText: "工作区文件" }).click({ position: { x: 145, y: 14 } });
    await expect(files).toBeVisible();
    await expect(review).toHaveCount(0);
    await files.locator(".pid-wb-pane-switcher-btn").click();
    await plus.click();
    await expect(files).toBeVisible();
    await expect(review).toBeVisible();
    await review.locator(".pid-wb-pane-actions button").last().click();
    await expect(review).toHaveCount(0);
  }
});

test("one pane menu at a time, Esc returns focus, and actual split direction tracks available width", async ({ app }) => {
  await app.setViewportSize({ width: 1000, height: 860 });
  for (const tab of ["files", "review"]) {
    await app.locator(`.pid-wb-topbar-controls [data-wb-tab="${tab}"]`).click();
  }
  await app.getByRole("button", { name: "打开工具", exact: true }).click();
  await app.getByRole("button", { name: /开启平铺模式|平铺已打开的工具/ }).click();
  const files = app.locator('[data-pane-id="files"]');
  const review = app.locator('[data-pane-id="review"]');
  const grid = app.locator(".pid-wb-panes-grid");
  const trigger = review.locator(".pid-wb-pane-switcher-btn");
  const menus = app.getByRole("menu", { name: "切换右侧面板" });
  await files.locator(".pid-wb-pane-switcher-btn").click();
  await expect(menus).toHaveCount(1);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(menus).toHaveCount(1);
  await menus.getByRole("menuitem").first().focus();
  await app.keyboard.press("Escape");
  await expect(menus).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await expect(grid).toHaveAttribute("data-has-horizontal-split", "false");
  await app.setViewportSize({ width: 700, height: 860 });
  await expect(files.getByRole("button", { name: /请拉宽窗口/ })).toBeDisabled();
  await app.setViewportSize({ width: 1000, height: 860 });
  await files.getByRole("button", { name: /宽度不足。收起侧栏并切换为左右分屏/ }).click();
  await expect(grid).toHaveAttribute("data-has-horizontal-split", "true");
  await expect(files.getByRole("button", { name: "切换为上下分屏" })).toBeVisible();
  await app.setViewportSize({ width: 800, height: 860 });
  await expect(grid).toHaveAttribute("data-has-horizontal-split", "false");
  await expect(files.getByRole("button", { name: /请拉宽窗口/ })).toBeDisabled();
  await app.setViewportSize({ width: 1280, height: 860 });
  await expect(grid).toHaveAttribute("data-has-horizontal-split", "true");
  await files.getByRole("button", { name: "切换为上下分屏" }).click();
  await expect(grid).toHaveAttribute("data-has-horizontal-split", "false");
  await expect(files.getByRole("button", { name: "切换为左右分屏" })).toBeVisible();
});

test("the sidebar search keeps its filter in view and clears by keyboard, the field's button or the list's reset", async ({ app }) => {
  const search = app.getByRole("textbox", { name: "搜索会话与项目" });
  const clear = app.getByRole("button", { name: "清除筛选", exact: true });
  await expect(search).toHaveAttribute("title", "搜索会话与项目 (Ctrl+K)");
  await app.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(search).not.toBeFocused();
  for (const action of ["Escape", "field", "reset"]) {
    await expect(search).toHaveValue("");
    await search.fill("missing-project-9cd972487");
    await expect(clear).toBeVisible();
    if (action === "Escape") await search.press("Escape");
    else if (action === "field") await app.getByRole("button", { name: "清空搜索" }).click();
    else await clear.click();
    await expect(search).toHaveValue("");
    await expect(clear).toHaveCount(0);
  }

  // Leaving the field keeps the filter, so it never hides in a closed popover.
  await search.fill("missing-project-9cd972487");
  await composer(app).click();
  await expect(search).toHaveValue("missing-project-9cd972487");
  await expect(clear).toBeVisible();
  await clear.click();
});

test("preview separates an unconfirmed guess from a response and accepts local query URLs", async ({ app }) => {
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="preview"]').click();
  const detect = app.getByRole("button", { name: "检测开发服务器", exact: true });
  const address = app.getByPlaceholder("输入网址（如 localhost:5173）");
  const frame = app.locator('iframe[title="Web 预览"]');
  const requests: string[] = [];
  await app.route("http://127.0.0.1:5173/**", async (route) => {
    requests.push(route.request().method());
    if (requests.length === 1) await route.abort();
    else await route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, body: "dev" });
  });
  await detect.click();
  await expect(address).toHaveValue("http://127.0.0.1:5173");
  await expect(frame).toHaveCount(0);
  await detect.click();
  await expect(frame).toHaveAttribute("src", "http://127.0.0.1:5173");
  await expect.poll(() => requests).toEqual(["HEAD", "HEAD", "GET"]);
  await app.route("http://localhost:5173/**", route => route.fulfill({ status: 200, body: "demo" }));
  await address.fill("localhost:5173?mode=demo");
  await address.press("Enter");
  await expect(frame).toHaveAttribute("src", "http://localhost:5173?mode=demo");
  await address.fill("tauri.localhost");
  await address.press("Enter");
  await expect(frame).toHaveCount(0);
  await expect(app.getByText(/已拦截不安全的预览地址/)).toBeVisible();
});

test("a historical burst shows group and occurrence counts without a current failure", async ({ app, harness }) => {
  const logs = join(harness.dataDir, "logs");
  mkdirSync(logs, { recursive: true });
  const records = Array.from({ length: 7 }, (_, index) => JSON.stringify({
    v: 1,
    id: `workbench-${index}`,
    timestamp: new Date(Date.now() - 172_800_000 + index * 30_000).toISOString(),
    plane: "desktop",
    kind: "unclean_desktop_exit",
    summary: `历史异常 ${Math.min(index, 5)}`,
  }));
  writeFileSync(join(logs, "desktop-crashes.jsonl"), records.join("\n") + "\n");
  const pill = app.getByTestId("observability-status-pill");
  await expect(pill).toContainText("6 组历史未读");
  await expect(pill).not.toHaveClass(/danger/);
  await expect(pill).toHaveAttribute("title", /今日发生异常 0 组.*累计 7 次/);
  await pill.click();
  const overview = app.getByTestId("obs-overview-tab");
  await expect(overview).toContainText("最近 6 组，累计 7 次");
  await overview.getByRole("button", { name: /标为已读/ }).click();
  await expect(pill).toHaveCount(0);
  await expect(overview).toContainText("最近 6 组，累计 7 次");
});
