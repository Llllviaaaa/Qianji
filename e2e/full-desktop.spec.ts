import type { Page } from "@playwright/test";
import { composer, enterBot, expect, test, textReply } from "./fixtures.ts";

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
      await sheet.getByRole("button", { name: "查看全部", exact: true }).click();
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
    await feature.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
    await expect(feature.getByRole("dialog")).toHaveCount(0);
  };
  await create("总结进展", "按项目整理进展");
  await create("整理待办", "列出需要跟进的资料");
  await create("待移除", "这条不需要保留");
  await feature.getByRole("button", { name: "上移整理待办" }).click();
  await feature.getByRole("button", { name: "编辑待移除" }).click();
  await feature.getByRole("button", { name: "移除这条指令" }).click();
  await feature.getByRole("button", { name: "确认移除" }).click();
  await expect(feature.getByRole("dialog")).toHaveCount(0);
  const preview = feature.getByRole("region", { name: "项目首页预览" });
  await expect(preview).toContainText(/整理待办.*总结进展/);
  await expect(preview).not.toContainText("待移除");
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
  await expect(view).toBeVisible();
  await app.locator(".settings-header-actions").getByRole("button", { name: "新建任务" }).click();
  const editor = app.getByRole("dialog", { name: "新建计划任务" });
  await editor.getByLabel("名称").fill("整理每周变更");
  await editor.getByLabel("要完成的任务").fill("仅检查本周的变更并生成摘要");
  await editor.getByLabel("运行权限").selectOption("read-only");
  await editor.getByRole("checkbox").uncheck();
  await editor.getByRole("button", { name: "保存任务" }).click();
  await expect(editor).toHaveCount(0);
  const saved = view.getByRole("article", { name: "整理每周变更" });
  await expect(saved).toBeVisible();
  await expect(saved.getByRole("button", { name: "立即运行" })).toBeVisible();
  await saved.locator(".qj-task-summary").click();
  await expect(saved).toContainText("仅检查本周的变更并生成摘要");
  await saved.getByRole("button", { name: "删除", exact: true }).click();
  await expect(saved.getByRole("button", { name: "确认删除" })).toBeVisible();
  await saved.getByTitle("取消").click();
  const filters = app.getByRole("button", { name: "搜索和筛选任务" });
  await expect(filters.locator("svg")).toBeVisible();
  await filters.click();
  await view.getByRole("searchbox").fill("不匹配的任务");
  await expect(saved).toHaveCount(0);
  await filters.click();
  await expect(saved).toBeVisible();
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
  await expect(app.getByRole("heading", { name: "消息渠道", exact: true })).toBeVisible();
  await expect(app.getByRole("button", { name: "管理连接器", exact: true })).toBeVisible();
  const feishu = app.locator(".qj-conn-section-card").filter({ hasText: "飞书机器人" });
  await feishu.getByRole("button", { name: "连接" }).click();
  const detail = app.locator('[data-channel-editor="true"]');
  await expect(detail.getByRole("heading", { name: "连接飞书机器人" })).toBeVisible();
  const address = detail.getByLabel("飞书 Webhook 地址", { exact: true });
  await address.fill("https://open.feishu.cn/open-apis/bot/v2/hook/");
  await expect(detail.getByRole("alert")).toContainText("完整地址");
  await expect(detail.getByTestId("test-feishu-connector")).toBeDisabled();
  await rail.getByRole("button", { name: "返回工作区" }).click();
  await app.getByRole("button", { name: "放弃更改" }).click();
  await expect(rail).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(0);
});

test("pinning a Bot changes the next start and hiding its name leaves switching available", async ({ app, harness }) => {
  const nav = await preferences(app, "分身");
  const names = app.getByRole("region", { name: "我的分身" });
  const pinned = app.getByRole("combobox", { name: "默认分身" });
  await app.locator(".settings-header-actions").getByRole("button", { name: "新建分身" }).click();
  await app.getByRole("textbox", { name: "分身名称" }).fill("记录助手");
  harness.provider.push(textReply("可以整理会议记录。"));
  await app.getByRole("button", { name: "创建", exact: true }).click();
  await expect(names.locator('[aria-current="true"]')).toContainText("记录助手");
  await pinned.selectOption({ label: "记录助手" });
  const id = await pinned.inputValue();
  expect(id).toBeTruthy();
  await app.getByRole("switch", { name: "显示分身名称" }).click();
  await names.getByRole("button", { name: "切换到千机" }).click();
  await expect(names.locator('[aria-current="true"]')).toContainText("千机");
  await nav.getByRole("button", { name: "返回工作区" }).click();
  // The browser stub stands in for a desktop restart and reads back the saved settings.
  const saved = await app.evaluate(async () => {
    const runtime = (window as unknown as { __TAURI_INTERNALS__: { invoke: (key: string) => Promise<unknown> } }).__TAURI_INTERNALS__;
    return runtime.invoke("get_settings");
  });
  expect(saved).toMatchObject({ defaultBotId: id, showBotName: false });
  await app.addInitScript(settings => { Object.assign(window, { __E2E_INITIAL_SETTINGS__: settings }); }, saved);
  await app.reload();
  await enterBot(app);
  await expect(app.getByRole("button", { name: "记录助手 主聊天" })).toHaveAttribute("aria-current", "page");
  await expect(app.locator(".qj-muse-float-topbar")).toBeVisible();
  await expect(app.locator(".qj-muse-pill-label")).toHaveCount(0);
  await preferences(app, "分身");
  await expect(pinned).toHaveValue(id);
  await app.getByRole("switch", { name: "显示分身名称" }).click();
  await nav.getByRole("button", { name: "返回工作区" }).click();
  await expect(app.locator(".qj-muse-pill-label")).toHaveText("记录助手");
  await app.getByRole("button", { name: "千机 主聊天" }).click();
  const list = app.getByTestId("bot-left-rail");
  await list.getByRole("button", { name: "更多操作 记录助手" }).click();
  await app.getByRole("menuitem", { name: "归档" }).click();
  await expect(list.getByRole("button", { name: "记录助手 主聊天" })).toHaveCount(0);
  await app.reload();
  await enterBot(app);
  await expect(list.getByRole("button", { name: "千机 主聊天" })).toHaveAttribute("aria-current", "page");
});

test("native prompt editor keeps navigation shortcuts inside the dialog", async ({ app, harness }) => {
  const rail = await preferences(app, "通用");
  const search = rail.getByRole("searchbox");
  await search.fill("首页快捷指令");
  await search.press("Enter");
  await app.getByRole("button", { name: "新建指令" }).click();
  const dialog = app.getByRole("dialog", { name: "新建指令" });
  const title = dialog.getByLabel("自定义按钮名称");
  await title.fill("审核新文件");
  for (const chord of ["Control+,", "Control+Shift+n", "Control+f"]) {
    await title.press(chord);
    await expect(dialog).toBeVisible();
    await expect(title).toHaveValue("审核新文件");
    await expect(app.getByText("还有未保存的更改", { exact: true })).toHaveCount(0);
  }
  await title.press("Escape");
  await expect(dialog).toHaveCount(0);
  await rail.getByRole("button", { name: "通用", exact: true }).click();
  await expect(app.locator(".settings-stage-header h1")).toHaveText("通用");
  expect(harness.provider.requests).toHaveLength(0);
});

test("search can be repeated from the results and jumps straight to the Feishu editor", async ({ app, harness }) => {
  const rail = await preferences(app, "通用");
  const search = rail.getByRole("searchbox");
  await search.fill("发送");
  await search.press("ArrowDown");
  await app.keyboard.press("Control+f");
  await expect(search).toBeFocused();
  await search.fill("飞书");
  await search.press("ArrowDown");
  await app.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill("飞书");
  await search.press("Enter");
  const address = app.getByLabel("飞书 Webhook 地址", { exact: true });
  await expect(address).toBeVisible();
  await expect(address).toBeFocused();
  expect(harness.provider.requests).toHaveLength(0);
});

test("message tools work with the keyboard and quote into an existing draft", async ({ app, harness }) => {
  harness.provider.push(textReply("导出后先核对文件名。"));
  await composer(app).fill("归档前做什么");
  await composer(app).press("Enter");
  const main = app.locator(".main-stage");
  const more = main.getByRole("button", { name: "更多操作", exact: true });
  await expect(more).toBeVisible();
  await composer(app).fill("记住前文");
  await more.click();
  const actions = main.getByRole("group", { name: "消息操作" });
  await expect(actions).toBeInViewport({ ratio: 1 });
  await expect(actions.getByRole("button", { name: "引用追问" })).toBeFocused();
  await app.keyboard.press("ArrowDown");
  await expect(actions.getByRole("button", { name: "分享" })).toBeFocused();
  await app.keyboard.press("Escape");
  await expect(actions).toBeHidden();
  await more.click();
  await actions.getByRole("button", { name: "引用追问" }).click();
  await expect(actions).toBeHidden();
  await expect(composer(app)).toHaveValue(/记住前文[\s\S]*> 导出后先核对文件名/);
  expect(harness.provider.requests).toHaveLength(1);
});

test("Bot search opens folded controls directly without turning them on", async ({ app }) => {
  const nav = await preferences(app, "通用");
  const search = nav.getByRole("searchbox");
  for (const [query, label] of [
    ["盯守进程", "添加盯守进程名"],
    ["免打扰", "开启免打扰时段"],
    ["工作目录", "分身主工作区目录"],
  ]) {
    await search.fill(query);
    const results = app.locator(".qj-settings-find");
    const result = results.getByRole("button").filter({ hasText: label === "分身主工作区目录" ? "分身" : query }).first();
    await result.click();
    const control = app.locator(".qj-bot-specific").getByLabel(label, { exact: true });
    await expect(control).toBeInViewport();
    await expect(control).toBeFocused();
    await nav.getByRole("button", { name: "通用", exact: true }).click();
  }
});
