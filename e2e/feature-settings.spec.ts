import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { AppSettings } from "@qianji/protocol";
import { composer, expect, test } from "./fixtures.ts";

async function settings(app: Page) {
  await app.getByRole("button", { name: "设置", exact: true }).click();
  const rail = app.locator(".settings-navigation");
  const search = rail.getByRole("searchbox", { name: "搜索设置" });
  await expect(rail.getByRole("button", { name: "记忆", exact: true })).toBeVisible();
  const find = async (term: string, id: string) => {
    await search.fill(term);
    await search.press("Enter");
    const page = app.locator('[data-feature-id="' + id + '"]');
    await expect(page).toBeVisible();
    await expect(search).toHaveValue("");
    return page;
  };
  return { rail, search, find };
}

function storedConfig(dir: string, id: string) {
  const file = join(dir, "plugins.json");
  if (!existsSync(file)) return;
  const store = JSON.parse(readFileSync(file, "utf8")) as {
    plugins: Record<string, { config?: Record<string, unknown> }>;
  };
  return store.plugins[id]?.config;
}

function desktopSettings(app: Page) {
  return app.evaluate(() => {
    const runtime = (window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string) => Promise<AppSettings> };
    }).__TAURI_INTERNALS__;
    return runtime.invoke("get_settings");
  });
}

test("search settings by task, navigate by keyboard, and protect edits on navigation and Escape", async ({ app }) => {
  const { rail, search, find } = await settings(app);
  await app.keyboard.press("Control+f");
  await expect(search).toBeFocused();
  await search.fill("从来没有的设置");
  await expect(app.locator(".qj-result-list").getByRole("status")).toContainText("没有匹配");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.fill("汇率");
  await expect(app.locator(".qj-result-list").getByRole("button", { name: /用量与费用/ })).toContainText("美元兑人民币汇率");
  await search.press("Enter");
  await expect(app.getByRole("spinbutton", { name: "美元兑人民币汇率" })).toBeFocused();
  await search.fill("登录态");
  await search.press("ArrowDown");
  await expect(app.locator(".qj-result-list").getByRole("button", { name: /浏览器操作/ })).toBeFocused();
  await app.keyboard.press("Enter");
  await expect(app.getByRole("button", { name: "保留登录", exact: true })).toBeVisible();
  const rewind = await find("草稿", "smart-rewind");
  await expect(rail.locator('[data-settings-nav-group="扩展"] [aria-current]')).toHaveText("高级功能");
  await expect(app.getByRole("heading", { name: "撤销与回退", level: 1 })).toBeVisible();
  const preserve = rewind.getByRole("switch", { name: "保留未发送的草稿" });
  await preserve.click();
  await rail.getByRole("button", { name: "外观", exact: true }).click();
  const confirm = app.getByRole("dialog", { name: "还有未保存的更改" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "继续编辑" }).click();
  await expect(preserve).not.toBeChecked();
  await app.keyboard.press("Escape");
  await confirm.getByRole("button", { name: "放弃更改" }).click();
  await expect(rail).toHaveCount(0);
  const reopened = await settings(app);
  await reopened.find("草稿", "smart-rewind");
  await expect(preserve).toBeChecked();
});

test("everyday search terms focus individual controls without changing those preferences", async ({ app }) => {
  const { find, search, rail } = await settings(app);
  const before = await desktopSettings(app);
  const browser = await find("浏览器 保留登录", "browser");
  await expect(browser.getByRole("button", { name: "保留登录", exact: true })).toBeFocused();
  await expect(browser.getByRole("button", { name: "临时会话", exact: true })).toHaveAttribute("aria-pressed", "true");
  const files = await find("命令白名单", "sandbox");
  await expect(files.getByRole("textbox", { name: "允许直接运行的命令前缀" })).toBeFocused();
  const hooks = await find("脚本超时", "hooks");
  await expect(hooks.getByRole("spinbutton", { name: /最长运行时间/ })).toBeFocused();
  const servers = await find("请求头", "mcp");
  await expect(servers.getByRole("button", { name: "远程地址", exact: true })).toBeFocused();
  await expect(servers.getByRole("button", { name: "本地程序", exact: true })).toHaveAttribute("aria-pressed", "true");
  const memory = await find("个人记忆", "memory");
  await expect(memory.getByRole("switch", { name: "全局记忆" })).toBeFocused();
  await search.fill("检查更新");
  await expect(rail.getByRole("button", { name: "通用" })).toBeVisible();
  expect(await desktopSettings(app)).toEqual(before);
});

test("the return button and global shortcuts ask before leaving a draft and resume only the chosen action", async ({ app }) => {
  const { rail, find } = await settings(app);
  const feature = await find("首页快捷指令", "quick-prompts");
  const changed = feature.getByRole("switch", { name: "梳理项目结构" });
  await changed.click();
  await expect(changed).not.toBeChecked();
  const confirm = app.getByRole("dialog", { name: "还有未保存的更改" });
  await app.getByRole("button", { name: "返回工作区", exact: true }).click();
  await confirm.getByRole("button", { name: "继续编辑" }).click();
  await expect(changed).not.toBeChecked();
  await app.keyboard.press("Control+,");
  await confirm.getByRole("button", { name: "继续编辑" }).click();
  await expect(changed).not.toBeChecked();
  await app.keyboard.press("Control+Shift+n");
  await confirm.getByRole("button", { name: "继续编辑" }).click();
  await expect(changed).not.toBeChecked();
  await app.keyboard.press("Control+,");
  await confirm.getByRole("button", { name: "放弃更改" }).click();
  await expect(rail.locator("[aria-current=page]")).toHaveText("通用");
  await find("首页快捷指令", "quick-prompts");
  await expect(changed).toBeChecked();
  await changed.click();
  await app.getByRole("button", { name: "返回工作区", exact: true }).click();
  await confirm.getByRole("button", { name: "放弃更改" }).click();
  await expect(rail).toHaveCount(0);
});

test("common plugin switches persist independently of opening settings at compact widths", async ({ app }, info) => {
  const { rail } = await settings(app);
  await rail.locator('[data-settings-page="plugins"]').click();
  const common = app.getByRole("region", { name: "常用插件" });
  const toggle = common.getByRole("switch", { name: "首页快捷指令", exact: true });
  await expect(toggle).toBeChecked();
  await expect(common.getByRole("switch")).toHaveCount(7);
  await expect(common.locator("button button")).toHaveCount(0);
  await app.screenshot({ path: info.outputPath("common.png") });
  await app.setViewportSize({ width: 810, height: 540 });
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(common).toBeVisible();
  expect(await common.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await app.screenshot({ path: info.outputPath("common-small.png") });
  await common.getByRole("button", { name: "首页快捷指令设置" }).click();
  const feature = app.locator('[data-feature-id="quick-prompts"]');
  await expect(feature).toBeVisible();
  await expect(app.getByRole("switch", { name: "启用首页快捷指令" })).not.toBeChecked();
  await app.getByRole("button", { name: "已安装插件", exact: true }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await common.getByRole("button", { name: "首页快捷指令设置" }).click();
  await expect(app.getByRole("switch", { name: "启用首页快捷指令" })).toBeChecked();
});

test("custom home action previews, persists and fills the real composer without sending a message", async ({ app, harness }) => {
  const { rail } = await settings(app);
  await rail.locator('[data-settings-page="plugins"]').click();
  await app.getByRole("region", { name: "常用插件" }).getByRole("button", { name: "首页快捷指令设置" }).click();
  const feature = app.locator('[data-feature-id="quick-prompts"]');
  const title = "写项目周报";
  const body = "整理本周的进展和待办事项";
  const preview = feature.getByRole("region", { name: "项目首页预览" });
  await feature.getByRole("button", { name: "新建指令" }).click();
  await feature.getByLabel("自定义按钮名称").fill(title);
  const edit = feature.getByRole("dialog");
  const commit = edit.getByRole("button", { name: "保存", exact: true });
  await expect(edit).toContainText("再填入指令内容");
  await expect(commit).toBeDisabled();
  await feature.getByLabel("指令内容", { exact: true }).fill(body);
  await commit.click();
  await expect(edit).toHaveCount(0);
  await expect(preview).toContainText(title);
  await feature.getByRole("switch", { name: "梳理项目结构" }).click();
  await expect(preview).not.toContainText("梳理项目结构");
  await feature.getByRole("button", { name: "保存更改" }).click();
  await expect(feature.getByRole("status")).toContainText("设置已保存");
  expect(storedConfig(harness.dataDir, "quick-prompts")).toMatchObject({
    customLabel: title, customPrompt: body, showArchitecture: false, sendImmediately: false,
  });
  await rail.getByRole("button", { name: "返回工作区" }).click();
  await app.getByRole("button", { name: title, exact: true }).click();
  await expect(composer(app)).toHaveValue(body);
  expect(harness.provider.requests).toHaveLength(0);
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  const reopened = await settings(app);
  await reopened.find("开场白", "quick-prompts");
  await feature.getByRole("button", { name: "编辑" + title }).click();
  await expect(feature.getByLabel("自定义按钮名称")).toHaveValue(title);
  await feature.getByLabel("自定义按钮名称").fill("暂不保留");
  await edit.getByRole("button", { name: "取消" }).click();
  await expect(preview).toContainText(title);
  await feature.getByRole("button", { name: "恢复默认" }).click();
  await feature.getByRole("button", { name: "确认恢复" }).click();
  await expect(preview).not.toContainText(title);
  expect(storedConfig(harness.dataDir, "quick-prompts")?.customLabel).toBe(title);
  await feature.getByRole("button", { name: "取消", exact: true }).click();
  await feature.getByRole("button", { name: "编辑" + title }).click();
  await expect(feature.getByLabel("自定义按钮名称")).toHaveValue(title);
});

test("a numeric option accepts decimals and rejects bad input, and advanced keys survive visual edits", async ({ app, harness }) => {
  const { find, rail } = await settings(app);
  const feature = await find("汇率", "session-usage");
  await feature.getByText("高级设置", { exact: true }).click();
  const raw = feature.getByLabel("编辑 JSON");
  const save = feature.getByRole("button", { name: "保存更改" });
  const rate = feature.getByRole("spinbutton", { name: "美元兑人民币汇率" });
  const original = await raw.inputValue();
  await raw.fill("[");
  await expect(rate).toBeDisabled();
  await expect(save).toBeDisabled();
  await raw.fill(JSON.stringify({ ...JSON.parse(original), extra: { custom: 11 } }));
  await feature.getByText("高级设置", { exact: true }).click();
  await rate.fill("0");
  await expect(rate).toHaveAttribute("aria-invalid", "true");
  await expect(save).toBeDisabled();
  await rate.fill("");
  await rate.pressSequentially("7.046");
  await expect(rate).toHaveValue("7.046");
  const sample = feature.getByRole("region", { name: "费用换算示例" });
  await expect(sample).toContainText("7.046 元");
  await feature.getByRole("combobox", { name: "显示币种" }).selectOption({ label: "美元 (USD)" });
  await feature.getByRole("switch", { name: "在输入框旁显示费用" }).click();
  await expect(sample).toContainText("$1.00");
  await expect(sample).toContainText("输入框旁不显示金额");
  await save.click();
  await expect(feature).toContainText("设置已保存");
  expect(storedConfig(harness.dataDir, "session-usage")).toMatchObject({
    usdToCnyRate: 7.046, currency: "USD", showCostInToolbar: false, extra: { custom: 11 },
  });
  await rail.getByRole("button", { name: "插件", exact: true }).click();
  await app.getByRole("searchbox", { name: "搜索插件", exact: true }).fill("用量与费用");
  await app.locator('article[data-plugin-id="session-usage"]').getByRole("button", { name: "设置", exact: true }).click();
  await expect(rate).toHaveValue("7.046");
  await expect(feature.getByRole("switch", { name: "在输入框旁显示费用" })).not.toBeChecked();
  await feature.getByRole("button", { name: "恢复默认" }).click();
  await feature.getByRole("button", { name: "确认恢复" }).click();
  await save.click();
  await expect(feature).toContainText("设置已保存");
  await expect(rate).toHaveValue("7.25");
  await expect(sample).toContainText("7.25 元");
  expect(storedConfig(harness.dataDir, "session-usage")?.extra).toBeUndefined();
});

test("a preset only fills the form, local variables stay separate and a disabled service can be edited safely", async ({ app }) => {
  const { rail } = await settings(app);
  await rail.getByRole("button", { name: "MCP 服务", exact: true }).click();
  const feature = app.locator('[data-feature-id="mcp"]');
  await expect(feature.getByLabel("启动命令")).not.toBeVisible();
  await app.getByRole("button", { name: "添加服务", exact: true }).click();
  await feature.getByRole("button", { name: "本地文件", exact: true }).click();
  await expect(feature.getByLabel("启动命令")).toHaveValue(/server-filesystem/);
  await feature.getByRole("button", { name: "添加环境变量" }).click();
  await feature.getByLabel("环境变量名称 1").fill("LOCAL_ONLY");
  await feature.getByLabel("环境变量值 1").fill("local-sample");
  await feature.getByRole("button", { name: "GitHub", exact: true }).click();
  await expect(feature.getByRole("group", { name: "确认替换模板" })).toHaveCSS("display", "flex");
  await feature.getByRole("button", { name: "保留原内容" }).click();
  await expect(feature.getByLabel("环境变量值 1")).toHaveValue("local-sample");
  await feature.getByRole("button", { name: "远程地址" }).click();
  await expect(feature.getByLabel("请求头值 1")).toHaveCount(0);
  expect(await feature.getByRole("button", { name: "本地程序" }).evaluate(el =>
    getComputedStyle(el, "::after").content)).toContain("草稿");
  const url = feature.getByLabel("服务地址");
  await url.fill("http://");
  await expect(feature.getByRole("alert")).toContainText("完整");
  await expect(feature.getByRole("button", { name: "添加并连接" })).toBeDisabled();
  expect((await desktopSettings(app)).mcpServers).toEqual([]);
  await feature.getByRole("button", { name: "本地程序" }).click();
  await expect(feature.getByLabel("环境变量值 1")).toHaveValue("local-sample");
  await feature.getByRole("button", { name: "GitHub", exact: true }).click();
  await feature.getByRole("button", { name: "替换模板", exact: true }).click();
  await expect(feature.getByLabel("环境变量值 1")).toHaveCount(0);
  await expect(feature.getByLabel("启动命令")).toHaveValue(/github/i);
  await feature.getByRole("button", { name: "清空" }).click();
  await feature.getByRole("button", { name: "远程地址" }).click();
  await app.getByRole("switch", { name: "启用 MCP 服务" }).click();
  await expect(feature.getByRole("button", { name: "添加服务", exact: true })).toBeVisible();
  await url.fill("https://example.invalid/mcp");
  await feature.getByRole("button", { name: "添加请求头" }).click();
  await feature.getByLabel("请求头名称 1").fill("X-Example");
  await feature.getByLabel("请求头值 1").fill("sample,with=separators");
  await feature.getByRole("button", { name: "添加服务", exact: true }).click();
  await expect.poll(async () => (await desktopSettings(app)).mcpServers).toMatchObject([
    { transport: "http", env: {}, headers: { "X-Example": "sample,with=separators" } },
  ]);
  const manage = feature.getByRole("button", { name: "管理 example.invalid" });
  await expect(manage).toBeVisible();
  await expect(feature.getByRole("button", { name: "移除 example.invalid" })).toHaveCount(0);
  await manage.click();
  await expect(feature.getByRole("group", { name: "example.invalid 服务操作" })).toBeVisible();
  await feature.getByRole("button", { name: "编辑 example.invalid" }).click();
  const editing = feature.locator(".qj-connection-list");
  await expect(editing.getByLabel("请求头值 1")).toHaveValue("");
  await editing.getByLabel("服务地址").fill("https://second.invalid/mcp");
  const save = editing.getByRole("button", { name: "保存修改" });
  await expect(save).toBeDisabled();
  await editing.getByRole("checkbox", { name: /已核对/ }).check();
  await save.click();
  await expect.poll(async () => (await desktopSettings(app)).mcpServers[0]?.url).toBe("https://second.invalid/mcp");
  await feature.getByRole("button", { name: "移除 example.invalid" }).click();
  await feature.getByRole("button", { name: "确认移除" }).click();
  await expect.poll(async () => (await desktopSettings(app)).mcpServers).toEqual([]);
});

test("adding a script leaves auto-run off, checks timeouts and only offers a supported blocking event", async ({ app }) => {
  const { find } = await settings(app);
  const feature = await find("钩子", "hooks");
  const enabled = feature.getByRole("switch", { name: "自动运行脚本" });
  await expect(enabled).not.toBeChecked();
  await feature.getByLabel("执行命令").fill("echo example");
  await feature.getByLabel("脚本名称").fill("示例");
  await feature.getByRole("checkbox").check();
  await feature.getByRole("combobox").selectOption("agent_end");
  await expect(feature.getByRole("checkbox")).toHaveCount(0);
  const timeout = feature.getByRole("spinbutton");
  await timeout.fill("301");
  await expect(feature.getByRole("button", { name: "添加脚本" })).toBeDisabled();
  await timeout.fill("25");
  await feature.getByRole("button", { name: "添加脚本" }).click();
  await expect.poll(() => desktopSettings(app)).toMatchObject({
    hooksEnabled: false, hooks: [{ name: "示例", command: "echo example", timeoutSeconds: 25, blocking: false }],
  });
  await feature.getByRole("button", { name: "编辑 示例" }).click();
  await feature.locator(".qj-connection-list").getByLabel("执行命令").fill("echo revised");
  await feature.getByRole("button", { name: "保存修改" }).click();
  await expect.poll(async () => (await desktopSettings(app)).hooks[0]?.command).toBe("echo revised");
  await feature.getByRole("button", { name: "移除 示例" }).click();
  await feature.getByRole("button", { name: "确认移除" }).click();
  await expect.poll(async () => (await desktopSettings(app)).hooks).toEqual([]);
  await expect(enabled).not.toBeChecked();
});

test("the preferred preview address is only opened on request", async ({ app }) => {
  const requests: string[] = [];
  const target = "http://localhost:4488/demo";
  await app.route(target, route => {
    requests.push(route.request().method());
    return route.fulfill({ status: 200, body: "example" });
  });
  const { find, rail } = await settings(app);
  const feature = await find("网页预览", "web-preview");
  const url = feature.getByLabel("常用预览地址");
  await url.fill("javascript:void(0)");
  const save = feature.getByRole("button", { name: "保存更改" });
  await expect(save).toBeDisabled();
  await url.fill(target);
  await save.click();
  await expect(feature).toContainText("设置已保存");
  await rail.getByRole("button", { name: "返回工作区" }).click();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="preview"]').click();
  const open = app.getByRole("button", { name: "打开常用地址" });
  await expect(open).toBeVisible();
  expect(requests).toEqual([]);
  await open.click();
  await expect(app.locator('iframe[title="Web 预览"]')).toHaveAttribute("src", target);
  await expect.poll(() => requests).toEqual(["GET"]);
});


test("all bundled preference pages are reachable in a small dark dialog without horizontal scrolling", async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const { find, rail } = await settings(app);
  await rail.getByRole("button", { name: "外观", exact: true }).click();
  await app.getByRole("radio", { name: "深色", exact: true }).click();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  await app.getByRole("button", { name: "切换为居中弹窗" }).click();
  await expect(app.getByTestId("core-settings-shell")).toHaveAttribute("data-settings-mode", "modal");
  const pages = {
    checkpoints: "代码快照", "intelligent-ui": "交互卡片", plan: "任务计划", schedule: "定时任务",
    memory: "记忆", "prompt-context": "技能", mcp: "MCP 服务", browser: "浏览器操作", computer: "电脑控制",
    sandbox: "文件与命令", permission: "权限审批", "quick-prompts": "首页快捷指令", "message-actions": "消息操作",
    question: "提问与确认", "session-usage": "用量与费用", "side-chat": "侧边对话", subagents: "子智能体",
    hooks: "自动化脚本", "smart-rewind": "撤销与回退", "task-recovery": "任务恢复", "goal-tracker": "目标追踪",
    "code-review": "代码审查", "web-preview": "网页预览", "diagram-viewer": "图表显示", observability: "运行诊断",
  };
  for (const [id, label] of Object.entries(pages)) {
    const page = await find(label, id);
    await expect(app.getByRole("heading", { name: id === "schedule" ? "自动化" : id === "permission" ? "权限" : label, exact: true, level: 1 })).toBeVisible();
    await expect(page.locator(".qj-config-source textarea")).not.toBeVisible();
    await expect(page.getByRole("switch").first()).toBeVisible();
    if (id === "schedule") {
      await expect(page.getByRole("heading", { name: "定时任务" })).toBeVisible();
      await expect(app.locator(".settings-header-actions").getByRole("button", { name: "新建任务", exact: true })).toBeVisible();
      await expect(app.locator(".settings-header-actions").getByRole("button", { name: "在独立页面管理定时任务" })).toBeVisible();
    }
    if (["checkpoints", "intelligent-ui", "plan", "smart-rewind", "goal-tracker", "diagram-viewer"].includes(id)) {
      const link = page.locator(".qj-feature-link");
      await expect(link).toBeVisible();
      expect(await link.evaluate(el => {
        const title = el.querySelector("strong")?.getBoundingClientRect();
        const hint = el.querySelector("small")?.getBoundingClientRect();
        const available = el.parentElement?.clientWidth ?? 0;
        return !!title && !!hint && hint.top >= title.bottom && el.clientWidth >= available * 0.95;
      }), label).toBe(true);
    }
    await expect(rail.locator('[aria-current="page"]')).toBeInViewport();
    expect(await app.locator(".settings-page-scroll").evaluate(el => el.scrollWidth - el.clientWidth), label).toBeLessThanOrEqual(1);
  }
  await rail.getByRole("searchbox").fill("分身插件");
  await rail.getByRole("searchbox").press("Enter");
  await app.getByRole("searchbox", { name: "搜索分身插件" }).fill("bot-inbox");
  await expect(app.locator("[data-bot-plugin]")).toHaveCount(1);
  await expect(app.locator('[data-bot-plugin="bot-inbox"]')).toBeVisible();
});

test("plugin search remains usable at maximum zoom", async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const { rail } = await settings(app);
  await rail.getByRole("button", { name: "外观", exact: true }).click();
  await app.getByRole("button", { name: "界面缩放" }).click();
  const zoom = app.getByRole("option", { name: "125%" });
  await zoom.click();
  await expect(app.getByRole("button", { name: "界面缩放" })).toHaveText("125%");
  await app.getByRole("button", { name: "切换为居中弹窗" }).click();
  await rail.getByRole("button", { name: "插件", exact: true }).click();
  const filter = app.getByRole("searchbox", { name: "搜索插件", exact: true });
  await filter.fill("首页快捷指令");
  await expect(app.locator('article[data-plugin-id="quick-prompts"]')).toBeVisible();
  // The match count and clear button used to reduce the editable input to zero width.
  expect(await filter.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(120);
  await filter.fill("汇率");
  await expect(app.locator('article[data-plugin-id="session-usage"]')).toBeVisible();
  await expect(app.locator('article[data-plugin-id="quick-prompts"]')).toHaveCount(0);
  await filter.press("Escape");
  await expect(filter).toHaveValue("");
  await expect(rail).toBeVisible();
  expect(await app.locator(".settings-page-scroll").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("linked settings explain related choices and return to the selected feature", async ({ app }) => {
  const { rail, find } = await settings(app);
  const snapshots = await find("代码快照", "checkpoints");
  await snapshots.getByRole("button", { name: /撤销与回退/ }).click();
  await expect(app.locator(".settings-header-titles h1")).toHaveText("撤销与回退");
  await app.locator('[data-feature-id="smart-rewind"]').getByRole("button", { name: /代码快照/ }).click();
  await expect(snapshots).toBeVisible();
  const plan = await find("任务计划", "plan");
  await plan.getByRole("button", { name: /目标追踪/ }).click();
  await expect(app.locator(".settings-header-titles h1")).toHaveText("目标追踪");
  await app.setViewportSize({ width: 800, height: 520 });
  await expect(rail.locator("[aria-current=page]")).toBeInViewport();
  await find("定时任务", "schedule");
  await app.locator(".settings-header-actions").getByRole("button", { name: /管理定时任务/ }).click();
  await expect(rail).toHaveCount(0);
  await expect(app.getByRole("heading", { name: "定时任务", exact: true }).first()).toBeVisible();
});

test("a concurrent preferences change cannot silently replace another window's draft", async ({ app, harness }) => {
  const { find } = await settings(app);
  const page = await find("首页快捷指令", "quick-prompts");
  await page.getByRole("button", { name: "新建指令" }).click();
  const input = page.getByLabel("自定义按钮名称");
  await input.fill("窗口甲");
  const other = await app.context().newPage();
  await other.goto(app.url());
  await expect(composer(other)).toBeEnabled();
  const second = await settings(other);
  const panel = await second.find("首页快捷指令", "quick-prompts");
  await panel.getByRole("button", { name: "新建指令" }).click();
  await panel.getByLabel("自定义按钮名称").fill("窗口乙");
  await panel.getByLabel("指令内容", { exact: true }).fill("整理新的报告");
  await panel.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expect(panel).toContainText("设置已保存");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("设置已在别处更新");
  await expect(input).toHaveValue("窗口甲");
  const edit = page.getByRole("dialog");
  await expect(edit.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await edit.getByRole("button", { name: "重新读取" }).click();
  await page.getByRole("button", { name: "编辑窗口乙" }).click();
  await expect(input).toHaveValue("窗口乙");
  expect(storedConfig(harness.dataDir, "quick-prompts")?.customLabel).toBe("窗口乙");
  await other.close();
});

test("a failed desktop save keeps a script draft, rolls back a failed switch, and permits a retry", async ({ app }) => {
  const { find } = await settings(app);
  const feature = await find("自动化脚本", "hooks");
  const failNext = () => app.evaluate(() => {
    const api = (window as unknown as { __TAURI_INTERNALS__: {
      invoke: (command: string, args?: unknown) => Promise<unknown>;
    } }).__TAURI_INTERNALS__;
    const invoke = api.invoke.bind(api);
    api.invoke = async (command, args) => {
      if (command === "set_settings") {
        api.invoke = invoke;
        throw new Error("模拟磁盘写入失败");
      }
      return invoke(command, args);
    };
  });
  const command = feature.getByLabel("执行命令");
  const add = feature.getByRole("button", { name: "添加脚本" });
  await command.fill("echo retry");
  await failNext();
  await add.click();
  await expect(feature.getByRole("alert")).toContainText("保存失败", { timeout: 4_000 });
  await expect(command).toHaveValue("echo retry");
  await expect(feature.getByRole("heading", { name: "我的脚本" })).toHaveCount(0);
  expect((await desktopSettings(app)).hooks).toEqual([]);
  await add.click();
  await expect(command).toHaveValue("");
  await expect.poll(async () => (await desktopSettings(app)).hooks).toMatchObject([{ command: "echo retry" }]);
  const inherit = feature.getByRole("switch", { name: "允许脚本读取系统环境变量" });
  await failNext();
  await inherit.click();
  await expect(inherit).not.toBeChecked();
  expect((await desktopSettings(app)).hooksInheritEnvironment).toBe(false);
  await inherit.click();
  await expect.poll(async () => (await desktopSettings(app)).hooksInheritEnvironment).toBe(true);
});

test("rapid changes on two different settings pages survive a delayed disk write", async ({ app }) => {
  const { find } = await settings(app);
  const browser = await find("浏览器操作", "browser");
  await app.evaluate(() => {
    const api = (window as unknown as { __TAURI_INTERNALS__: {
      invoke: (command: string, args?: unknown) => Promise<unknown>;
    } }).__TAURI_INTERNALS__;
    const invoke = api.invoke.bind(api);
    api.invoke = async (command, args) => {
      if (command === "set_settings") {
        api.invoke = invoke;
        await new Promise(resolve => setTimeout(resolve, 800));
        document.documentElement.dataset.delayedWrite = "done";
      }
      return invoke(command, args);
    };
  });
  await browser.getByRole("button", { name: "保留登录", exact: true }).click();
  const memory = await find("记忆", "memory");
  await memory.getByRole("switch", { name: "全局记忆", exact: true }).click();
  await expect(app.locator("html")).toHaveAttribute("data-delayed-write", "done");
  await expect.poll(() => desktopSettings(app), { timeout: 4_000 }).toMatchObject({
    browserProfileMode: "persistent", memoryEnabled: false,
  });
});

test("a failed plugin refresh preserves the draft and waits for a successful retry before saving", async ({ app }) => {
  let offline = false;
  const changed = new Set<() => void>();
  await app.routeWebSocket(/.*/, ws => {
    const server = ws.connectToServer();
    const notify = () => ws.send(JSON.stringify({ jsonrpc: "2.0", method: "plugin/changed",
      params: { reason: "configure", changedIds: ["quick-prompts"] } }));
    ws.onMessage(message => {
      if (typeof message === "string" && message.includes("plugin.list")) {
        const request = JSON.parse(message);
        if (request.method === "plugin.list") {
          changed.add(notify);
          if (offline) return ws.send(JSON.stringify({ jsonrpc: "2.0", id: request.id,
            error: { code: -32603, message: "模拟插件刷新失败" } }));
        }
      }
      server.send(message);
    });
  });
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  const { find } = await settings(app);
  const page = await find("首页快捷指令", "quick-prompts");
  await page.getByRole("button", { name: "新建指令" }).click();
  const title = page.getByLabel("自定义按钮名称");
  const save = page.getByRole("dialog").getByRole("button", { name: "保存", exact: true });
  await title.fill("整理本周进展");
  await page.getByLabel("指令内容", { exact: true }).fill("汇总本周提交");
  await expect(save).toBeEnabled();
  offline = true;
  changed.forEach(notify => notify());
  await expect(page).toContainText("刷新失败，已保留当前内容");
  await expect(title).toHaveValue("整理本周进展");
  await expect(save).toBeDisabled();
  offline = false;
  await page.getByRole("dialog").getByRole("button", { name: "重试" }).click();
  await expect(save).toBeEnabled();
  await expect(title).toHaveValue("整理本周进展");
  await save.click();
  await expect(page).toContainText("设置已保存");
});

test("message action preview follows the draft and cancel restores the saved choices", async ({ app }) => {
  const { find } = await settings(app);
  const feature = await find("消息操作", "message-actions");
  const preview = feature.getByRole("region", { name: "消息操作预览" });
  await expect(preview).toContainText("引用追问");
  await feature.getByRole("switch", { name: "引用追问" }).click();
  await expect(preview).not.toContainText("引用追问");
  await expect(preview).toContainText("定位此消息");
  await feature.getByRole("button", { name: "取消" }).click();
  await expect(preview).toContainText("引用追问");
});
