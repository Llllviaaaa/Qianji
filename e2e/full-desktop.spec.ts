import type { Page } from "@playwright/test";
import { composer, expect, test } from "./fixtures.ts";

async function preferences(app: Page, section: string) {
  await app.getByRole("button", { name: "设置", exact: true }).click();
  const rail = app.locator(".settings-navigation");
  await rail.getByRole("button", { name: section, exact: true }).click();
  return rail;
}

test("all 35 settings destinations support direct entry and return to installed plugins", async ({ app }) => {
  test.setTimeout(100_000);
  await preferences(app, "插件");
  const sheet = app.locator(".settings-center");
  const directory = sheet.locator(".qj-settings-directory");
  const showAll = async () => {
    if (!await directory.isVisible()) {
      await sheet.getByRole("tab", { name: /可设置/ }).click();
    }
    await expect(directory.locator("[data-plugin-destination]")).toHaveCount(35);
  };
  await showAll();
  const ids = await directory.locator("[data-plugin-destination]").evaluateAll(nodes =>
    nodes.map(el => el.getAttribute("data-plugin-destination")));
  expect(new Set(ids).size).toBe(35);
  const page = sheet.locator(".settings-page");
  for (const id of ids) {
    await directory.locator(`[data-plugin-destination="${id}"]`).click();
    await expect(page).toHaveAttribute("data-active-settings-page", id ?? "");
    await expect(page.locator(".qj-bset-page,.qj-feature").first()).toBeVisible();
    await expect(page).not.toContainText(/加载失败|没有找到这个插件|出现异常|插件发生了错误/);
    expect(await page.evaluate(node => node.scrollWidth - node.clientWidth), String(id)).toBeLessThanOrEqual(1);
    await sheet.getByRole("button", { name: "已安装插件", exact: true }).click();
    await showAll();
  }
});

test("multiple homepage prompts can be reordered, removed, reopened and used without sending", async ({ app, harness }) => {
  const rail = await preferences(app, "插件");
  await app.getByRole("button", { name: "首页快捷指令设置" }).click();
  const feature = app.locator('[data-feature-id="quick-prompts"]');
  const create = async (name: string, prompt: string) => {
    await feature.getByRole("button", { name: "新建指令" }).click();
    await feature.getByLabel("自定义按钮名称").fill(name);
    await feature.getByLabel("指令内容", { exact: true }).fill(prompt);
    await feature.getByRole("button", { name: "收起" + name }).click();
  };
  await create("总结进展", "按项目整理进展");
  await create("整理待办", "列出需要跟进的资料");
  await create("待移除", "这条不需要保留");
  await feature.getByRole("button", { name: "上移整理待办" }).click();
  await feature.getByRole("button", { name: "编辑待移除" }).click();
  await feature.getByRole("button", { name: "移除这条指令" }).click();
  const preview = feature.getByRole("region", { name: "项目首页预览" });
  await expect(preview).toContainText(/整理待办.*总结进展/);
  await expect(preview).not.toContainText("待移除");
  await feature.getByRole("button", { name: "保存更改" }).click();
  await expect(feature.getByRole("status")).toContainText("设置已保存");
  await rail.getByRole("button", { name: "返回工作区" }).click();
  await app.reload();
  const starters = app.getByRole("button", { name: /^(整理待办|总结进展)$/ });
  await expect(starters).toHaveText(["整理待办", "总结进展"]);
  await starters.first().click();
  await expect(composer(app)).toHaveValue("列出需要跟进的资料");
  expect(harness.provider.requests).toHaveLength(0);
});

test("preview notifications, cancel full access, and open preview from preferences", async ({ app, harness }) => {
  const rail = await preferences(app, "通知");
  await app.getByRole("button", { name: "预览通知" }).click();
  await expect(app.getByText("千机 · 示例")).toBeVisible();
  await app.getByRole("button", { name: "关闭示例" }).click();
  await rail.getByRole("button", { name: "权限", exact: true }).click();
  const group = app.getByRole("radiogroup", { name: "对话权限" });
  const ask = group.getByRole("radio", { name: "修改前询问" });
  await expect(ask).toBeChecked();
  await group.locator("summary").click();
  await group.getByRole("radio", { name: "完全访问" }).click();
  await expect(ask).toBeChecked();
  await group.getByRole("button", { name: "保留当前权限" }).click();
  await expect(group.getByRole("button", { name: "确认开启完全访问" })).toHaveCount(0);
  await group.getByRole("radio", { name: "只读" }).click();
  await expect(group.getByRole("radio", { name: "只读" })).toBeChecked();
  await rail.getByRole("button", { name: "插件", exact: true }).click();
  await app.getByRole("button", { name: "网页预览设置" }).click();
  await app.getByRole("button", { name: /打开网页预览/ }).click();
  await expect(rail).toHaveCount(0);
  await expect(app.getByRole("button", { name: "收起工作区" })).toBeVisible();
  expect(harness.provider.requests).toHaveLength(0);
});

test("the embedded task editor and the automation hub manage the same disabled task", async ({ app, harness }) => {
  const rail = await preferences(app, "自动化");
  const view = app.locator('.settings-center .scheduled-tasks-page');
  await view.getByRole("button", { name: "新建任务" }).click();
  const editor = app.getByRole("dialog", { name: "新建计划任务" });
  await editor.getByLabel("名称").fill("整理每周变更");
  await editor.getByLabel("要完成的任务").fill("仅检查本周的变更并生成摘要");
  await editor.getByLabel("运行权限").selectOption("read-only");
  await editor.getByRole("checkbox").uncheck();
  await editor.getByRole("button", { name: "保存任务" }).click();
  await expect(editor).toHaveCount(0);
  await expect(view.getByRole("article", { name: "整理每周变更" })).toBeVisible();
  await rail.getByRole("button", { name: "返回工作区" }).click();
  await app.getByRole("button", { name: "定时任务", exact: true }).click();
  const row = app.getByRole("article", { name: "整理每周变更" });
  await expect(row.getByRole("switch")).not.toBeChecked();
  await row.getByTitle("编辑", { exact: true }).click();
  await expect(app.getByLabel("要完成的任务")).toHaveValue("仅检查本周的变更并生成摘要");
  expect(harness.provider.requests).toHaveLength(0);
});

test("a malformed Feishu webhook stays local and cannot be saved", async ({ app, harness }) => {
  const rail = await preferences(app, "消息渠道");
  const feishu = app.locator(".qj-conn-section-card").filter({ hasText: "飞书机器人" });
  await feishu.getByRole("button", { name: "绑定" }).click();
  const address = feishu.getByLabel("飞书 Webhook 地址", { exact: true });
  await address.fill("https://open.feishu.cn/open-apis/bot/v2/hook/");
  await expect(feishu.getByRole("alert")).toContainText("完整地址");
  await expect(feishu.getByTestId("test-feishu-connector")).toBeDisabled();
  await rail.getByRole("button", { name: "返回工作区" }).click();
  await app.getByRole("button", { name: "放弃更改" }).click();
  await expect(rail).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(0);
});
