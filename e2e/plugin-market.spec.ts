import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { enterBot, expect, test } from "./fixtures.ts";

async function visitMarket(app: Page) {
  await app.getByRole("button", { name: "扩展插件", exact: true }).click();
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await expect(app.getByLabel("搜索插件市场")).toBeVisible();
}

test("browse offline plugins, filter in Chinese, review source and cancel before installation", async ({ app }, info) => {
  await visitMarket(app);
  const workshop = app.locator('[data-market-id="text-workshop"]');
  await expect(workshop).toBeVisible();
  await expect(app.locator('[data-market-id="quick-notes"]')).toBeVisible();
  await app.screenshot({ path: info.outputPath("plugin-market.png") });
  const query = app.getByLabel("搜索插件市场");
  await query.fill("逐行去重 json");
  // The catalog now includes JSON workflows and JSONL imports. The exact match still ranks first.
  await expect(app.locator("[data-market-id]").first()).toHaveAttribute("data-market-id", "text-workshop");
  await query.fill("清除空行 行首尾空格");
  await expect(app.locator("[data-market-id]")).toHaveCount(1);
  await app.getByRole("combobox", { name: "市场分类" }).selectOption({ label: "效率工具" });
  await expect(app.getByText("没有匹配的插件")).toBeVisible();
  await app.getByRole("button", { name: "清除筛选" }).click();
  await expect(query).toHaveValue("");
  await app.setViewportSize({ width: 800, height: 650 });
  await app.getByRole("combobox", { name: "市场分类" }).selectOption({ label: "文本工具" });
  await expect(app.locator("[data-market-id]")).toHaveCount(1);
  await workshop.getByRole("button", { name: /查看.*详情/ }).click();
  const details = app.getByRole("dialog", { name: "文本工坊" });
  await expect(details).toContainText("没有沙箱或权限隔离");
  await expect(details).toContainText("github.com/");
  await expect(details).toContainText("仅 Agent");
  await expect(details.getByRole("button", { name: "信任并安装" })).toBeInViewport();
  await app.screenshot({ path: info.outputPath("plugin-detail.png") });
  await app.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(workshop.getByRole("button", { name: "安装 文本工坊" })).toBeVisible();
  await app.getByRole("button", { name: "更多市场操作" }).click();
  await app.getByRole("button", { name: "从其他来源安装" }).click();
  await expect(app.getByRole("dialog", { name: "安装插件" })).toContainText("没有沙箱或权限隔离");
});

test("market install, open, manage, update an older disabled copy, enable and uninstall", async ({ app, harness }) => {
  test.setTimeout(100_000);
  await visitMarket(app);
  const workshop = app.locator('[data-market-id="text-workshop"]');
  const managed = app.locator('article[data-plugin-id="text-workshop"]');
  await workshop.getByRole("button", { name: "安装 文本工坊" }).click();
  await app.getByRole("button", { name: "信任并安装" }).click();
  await expect(workshop).toContainText("已安装");
  await workshop.getByRole("button", { name: "打开 文本工坊" }).click();
  const panel = app.getByTestId("text-workshop-panel");
  await panel.getByLabel("原文").fill("苹果\n梨\n苹果");
  await panel.getByRole("button", { name: "逐行去重" }).click();
  await expect(panel.getByLabel("处理结果")).toHaveValue("苹果\n梨");
  await visitMarket(app);
  await workshop.getByRole("button", { name: "管理 文本工坊" }).click();
  await expect(managed).toContainText("插件市场");
  await managed.getByRole("switch").click();
  await expect(managed).toContainText("已停用");
  const notice = app.locator(".plugins-notice");
  await expect(notice).toContainText("已停用");

  const manifest = join(harness.dataDir, "plugins", "text-workshop", "package.json");
  const source = JSON.parse(readFileSync(manifest, "utf8"));
  writeFileSync(manifest, JSON.stringify({ ...source, version: "0.0.1" }));
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await expect(app.getByRole("region", { name: "插件市场", exact: true })).toBeVisible();
  // Check immediately: waiting for the old notice to fade would hide a mid-click layout shift.
  expect(await notice.count()).toBe(0);
  await expect(workshop).toContainText(`v0.0.1 → v${source.version}`);
  await workshop.getByRole("button", { name: "更新 文本工坊" }).click();
  const changes = app.getByRole("region", { name: "更新差异" });
  await expect(changes).toContainText("本机已安装");
  await expect(changes).toContainText("0.0.1");
  await expect(changes).toContainText("Host 入口");
  await expect(changes).toContainText("client.tsx");
  await expect(changes).toContainText("运行模式");
  await expect(changes).toContainText("包依赖");
  await expect(app.getByRole("dialog", { name: "文本工坊" })).toContainText("没有沙箱或权限隔离");
  await app.getByRole("button", { name: "取消", exact: true }).click();
  expect(JSON.parse(readFileSync(manifest, "utf8")).version).toBe("0.0.1");
  await workshop.getByRole("button", { name: "更新 文本工坊" }).click();
  await app.getByRole("button", { name: "信任并更新" }).click();
  await expect(workshop).not.toContainText("0.0.1");
  expect(JSON.parse(readFileSync(manifest, "utf8")).version).toBe(source.version);
  await workshop.getByRole("button", { name: "启用 文本工坊" }).click();
  await app.getByRole("button", { name: "信任并启用" }).click();
  await expect(workshop).toContainText("已安装");
  await workshop.getByRole("button", { name: "管理 文本工坊" }).click();
  await managed.getByRole("button", { name: "卸载", exact: true }).click();
  await managed.getByRole("button", { name: "确认卸载" }).click();
  await expect(managed).toHaveCount(0);
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await expect(workshop.getByRole("button", { name: "安装 文本工坊" })).toBeVisible();
});

test("Bot plugin settings share the catalog and show Agent-only compatibility", async ({ app }) => {
  await enterBot(app);
  await app.locator("#btn-edit-avatar").click();
  // The shared catalog still offers a shortcut to the dedicated Bot page.
  await app.locator('[data-settings-page="plugins"]').click();
  await app.getByTestId("bot-plugins-settings-section").getByRole("button", { name: "管理分身插件" }).click();
  await expect(app.getByTestId("bot-plugins-settings-pane")).toBeVisible();
  await expect(app.locator(".settings-page")).toHaveAttribute("data-active-settings-page", "bot:plugins");
  await app.locator('[data-settings-page="plugins"]').click();
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await expect(app.getByRole("button", { name: "插件市场", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(app.locator('[data-market-id="quick-notes"]')).toContainText("仅 Agent");
  await app.getByRole("navigation", { name: "插件中心" }).getByRole("button", { name: "已安装", exact: true }).click();
  await expect(app.getByRole("button", { name: "安装本地插件", exact: true })).toBeVisible();
});

test("a disabled bundled plugin can be enabled in place without installing another copy", async ({ app }) => {
  await visitMarket(app);
  const builtIn = app.locator('[data-market-id="quick-prompts"]');
  await expect(builtIn).toContainText("运行中");
  await builtIn.getByRole("button", { name: /^管理 / }).click();
  const managed = app.locator('article[data-plugin-id="quick-prompts"]');
  await managed.getByRole("switch").click();
  await expect(managed).toContainText("已停用");
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await builtIn.getByRole("button", { name: /^启用 / }).click();
  const detail = app.locator("dialog.plugin-market-detail");
  await expect(detail).toContainText("千机内置");
  await expect(detail).toContainText("本机安装");
  await expect(detail.getByRole("button", { name: "信任并安装" })).toHaveCount(0);
  await detail.getByRole("button", { name: "信任并启用" }).click();
  await expect(builtIn).toContainText("运行中");
});
