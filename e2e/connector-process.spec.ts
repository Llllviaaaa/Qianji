import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "./fixtures.ts";

test("one desktop installation opens a standalone Bot connector, configures it and stages a write", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1360, height: 850 });
  await app.getByRole("button", { name: "扩展插件", exact: true }).click();
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await app.getByRole("button", { name: "从其他来源安装" }).click();
  const install = app.getByRole("dialog", { name: "安装插件" });
  await install.getByLabel("本地插件目录路径").fill(resolve("examples/plugins/work-journal"));
  await install.getByRole("button", { name: "立即安装并加载" }).click();
  await expect(install).toHaveCount(0);
  await app.getByRole("button", { name: "会话", exact: true }).click();
  await app.locator('[data-bot-nav="chat"]').click();
  await app.locator('[data-bot-nav="more"]').click();
  await app.getByRole("menuitem", { name: "功能中心", exact: true }).click();
  const row = app.locator('[data-bot-function="work-journal"]');
  await expect(row.getByRole("switch")).toBeChecked();
  await expect(row).toContainText("待连接");
  await row.getByRole("button", { name: "工作日志", exact: true }).click();
  const detail = app.getByTestId("connector-detail-work_journal");
  await detail.getByTestId("connect-app-btn").click();
  const form = app.getByTestId("bot-plugin-config-modal");
  await form.getByLabel("日志目录").fill(harness.workspace);
  await form.getByRole("button", { name: "保存并生效" }).click();
  await expect(detail.getByText("已连接的账户", { exact: true })).toBeVisible();
  const ctx = harness.host.botHost.ctx;
  const state = await ctx.botFeatureRuntime.store.ensureLoaded();
  const call = await ctx.tools.execute({ id: "fixture", name: "journal_append", args: { note: "isolated E2E" } },
    { cwd: harness.workspace, sessionId: state.mainSessionId, signal: AbortSignal.timeout(10_000) });
  expect(call.isError).toBe(true);
  expect(state.pendingApprovals[0]?.kind).toBe("connector-tool");
  expect(existsSync(join(harness.workspace, "qianji-journal.md"))).toBe(false);
});
