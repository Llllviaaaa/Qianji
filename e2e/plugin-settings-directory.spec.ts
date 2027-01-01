import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

async function openSettings(app: Page) {
  await app.getByRole("button", { name: "设置", exact: true }).click();
  const rail = app.locator(".settings-navigation");
  const search = rail.getByRole("searchbox", { name: "搜索设置" });
  await expect(rail.getByRole("button", { name: "记忆", exact: true })).toBeVisible();
  return {
    rail,
    async find(term: string, pageId: string) {
      await search.fill(term);
      await expect(app.locator(".qj-result-list [data-settings-page]").first()).toHaveAttribute("data-settings-page", pageId);
      await search.press("Enter");
      await expect(app.locator(".settings-page")).toHaveAttribute("data-active-settings-page", pageId);
    },
  };
}

test("opening settings removes the underlying workspace from keyboard navigation until the user returns", async ({ app }) => {
  const open = app.getByRole("button", { name: "设置", exact: true });
  const { rail } = await openSettings(app);
  await expect(app.locator(".workspace-shell")).toHaveJSProperty("inert", true);
  await expect(open).toHaveCount(0);
  await expect(rail.getByRole("searchbox", { name: "搜索设置" })).toBeFocused();
  await app.keyboard.press("Shift+Tab");
  await expect(rail.getByRole("button", { name: "返回工作区" })).toBeFocused();
  await app.keyboard.press("Enter");
  await expect(app.locator(".workspace-shell")).toHaveJSProperty("inert", false);
  await expect(open).toBeEnabled();
});

test("the plugin directory lists every feature and contributed page in navigation order", async ({ app }) => {
  const { rail, find } = await openSettings(app);
  await find("插件设置", "plugins");
  const groups = rail.locator("[data-settings-nav-group]");
  await expect(groups).toHaveCount(4);
  await expect(groups.locator(".settings-nav-name")).toHaveCount(14);
  const dir = app.locator(".qj-settings-directory");
  await app.getByRole("button", { name: "查看全部", exact: true }).click();
  await expect(dir.locator("button > span")).toHaveCount(35);
  const names = await dir.locator("button > span").allTextContents();
  expect(new Set(names).size).toBe(names.length);
  expect(names).toEqual(expect.arrayContaining(["首页快捷指令", "代码审查", "消息渠道", "记忆", "浏览器操作"]));
  await expect(dir.getByRole("region", { name: "分身" }).getByRole("button")).toHaveCount(10);
  await expect(dir.getByRole("switch")).toHaveCount(0);
  await app.getByRole("searchbox", { name: "搜索插件" }).fill("飞书");
  await dir.getByRole("button", { name: "消息渠道" }).click();
  await expect(app.getByText("飞书机器人", { exact: true })).toBeVisible();
  await find("分身模型", "bot:general");
  await find("分身权限", "bot:permissions");
  await find("分身记忆", "bot:data");
  await expect(app.getByRole("button", { name: "编辑记忆" })).toHaveCount(1);
  await expect(app.getByRole("button", { name: "编辑设定" })).toHaveCount(1);
  await find("实时画面", "bot:browser");
  await expect(app.getByRole("button", { name: "查看实时画面" })).toHaveCount(1);
  await find("一共花了多少钱", "plugin:feature:builtin:session-usage");
  await find("允许列表", "plugin:feature:builtin:sandbox");
  await expect(app.locator('[data-settings-field="shellAllowPrefixes"]')).toBeFocused();
});

test("narrow settings keep avatar choices separate and fit connector controls", async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const { rail, find } = await openSettings(app);
  await rail.getByRole("button", { name: "外观", exact: true }).click();
  await app.getByRole("button", { name: "界面缩放" }).click();
  await app.getByRole("option", { name: "125%" }).click();
  await expect.poll(() => app.evaluate(() => document.documentElement.style.getPropertyValue("--ui-scale"))).toBe("1.25");
  await find("头像", "bot:voice");
  const choices = app.getByRole("radiogroup", { name: "头像形象" }).getByRole("radio");
  await expect(choices).toHaveCount(12);
  expect(await choices.evaluateAll(controls => controls.every(el => el.clientWidth >= 48 && el.scrollWidth <= el.clientWidth + 1))).toBe(true);
  await choices.first().click();
  await expect(choices.first()).toBeChecked();
  await find("接入应用", "bot:connectors");
  const search = app.getByLabel("搜索连接器", { exact: true });
  await search.fill("Gmail");
  await expect(app.getByTestId("bot-connectors-directory")).toContainText("Gmail");
  expect(await search.evaluate(el => el.clientWidth)).toBeGreaterThan(215);
  await expect(app.locator(".settings-page-scroll")).toBeVisible();
  expect(await app.locator(".settings-page-scroll").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("Bot plugin shortcuts go straight to an editable panel and protect drafts on return", async ({ app }) => {
  const { find } = await openSettings(app);
  await find("分身插件", "bot:plugins");
  const pane = app.getByTestId("bot-plugins-settings-pane");
  const open = async (id: string) => {
    await pane.getByRole("tab", { name: "可设置" }).click();
    await pane.locator('[data-bot-plugin="' + id + '"]').getByRole("button", { name: "连接设置" }).click();
  };
  const back = app.getByRole("button", { name: "返回分身插件", exact: true });
  await open("bot-feishu");
  const hook = app.getByLabel("飞书 Webhook 地址", { exact: true });
  await expect(hook).toHaveAttribute("type", "password");
  await expect(app.getByTestId("test-feishu-connector")).toBeDisabled();
  await hook.fill("draft");
  await back.click();
  const dialog = app.getByRole("dialog", { name: "还有未保存的更改" });
  await dialog.getByRole("button", { name: "继续编辑" }).click();
  await expect(hook).toHaveValue("draft");
  await back.click();
  await dialog.getByRole("button", { name: "放弃更改" }).click();
  await expect(dialog).toHaveCount(0);
  await open("bot-telegram");
  await expect(app.getByLabel("Telegram Bot Token")).toBeVisible();
  await back.click();
  await open("bot-process-sensor");
  await expect(app.getByLabel("添加盯守进程名")).toBeVisible();
  await back.click();
  await open("bot-email");
  const preset = app.getByLabel("邮箱类型");
  await preset.selectOption("custom");
  await app.getByLabel(/收件服务器/).fill("imap.example.test");
  await app.getByLabel(/发件服务器/).fill("smtp.example.test");
  await app.getByLabel("邮箱授权码或密码").fill("sample");
  await preset.selectOption("qq");
  await expect(app.getByLabel("邮箱授权码或密码")).toHaveValue("");
  await preset.selectOption("custom");
  await expect(app.getByLabel(/收件服务器/)).toHaveValue("imap.example.test");
  await expect(app.getByLabel(/发件服务器/)).toHaveValue("smtp.example.test");
  await back.click();
  await dialog.getByRole("button", { name: "放弃更改" }).click();
  await open("bot-feishu");
  await expect(hook).toHaveValue("");
});

test("Escape dismisses the discard prompt before leaving an edited calendar", async ({ app }) => {
  const { find } = await openSettings(app);
  await find("接入应用", "bot:connectors");
  await app.locator('[data-connector-id="local-ics"]').click();
  const path = app.getByLabel("日历文件或文件夹", { exact: true });
  await path.fill("example.ics");
  await path.press("Escape");
  const confirm = app.getByRole("dialog", { name: "放弃未保存的设置？" });
  await expect(confirm).toBeVisible();
  await app.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(path).toHaveValue("example.ics");
  await expect(path).toBeFocused();
  await path.press("Escape");
  await confirm.getByRole("button", { name: "放弃更改" }).click();
  await expect(app.getByTestId("bot-connectors-directory")).toBeVisible();
});

test("the email dialog keeps the draft when a user cancels closing it", async ({ app }) => {
  const { find } = await openSettings(app);
  await find("邮箱", "bot:channels");
  await app.getByRole("button", { name: /外部邮箱/ }).click();
  const dialog = app.getByRole("dialog", { name: "连接外部邮箱" });
  await dialog.getByLabel("邮箱地址").fill("reader@example.test");
  await app.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "继续编辑" })).toBeFocused();
  await dialog.getByRole("button", { name: "继续编辑" }).click();
  await expect(dialog.getByLabel("邮箱地址")).toBeFocused();
  await expect(dialog.getByLabel("邮箱地址")).toHaveValue("reader@example.test");
  await dialog.getByRole("button", { name: "取消" }).click();
  await dialog.getByRole("button", { name: "放弃更改" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(app.locator('[data-bot-settings-current="channels"]')).toBeVisible();
});

test("MCP drafts stay local to each transport and incomplete headers cannot be saved", async ({ app }) => {
  const { find } = await openSettings(app);
  await find("自定义 MCP", "bot:connectors");
  await app.getByRole("button", { name: /添加自定义 MCP/ }).click();
  const sheet = app.getByTestId("bot-custom-mcp-sheet");
  await sheet.getByLabel("自定义 MCP 名称").fill("测试");
  await sheet.getByLabel("MCP 服务器 URL").fill("https://example.test/mcp");
  await sheet.getByLabel("MCP 身份验证方式").selectOption("token");
  await sheet.getByLabel("请求头键 1").fill("X-Example");
  await expect(sheet.getByRole("alert")).toContainText("请同时填写");
  await expect(sheet.getByRole("button", { name: "添加并连接" })).toBeDisabled();
  await sheet.getByRole("tab", { name: "本地程序" }).click();
  await sheet.getByLabel("MCP STDIO 程序路径").fill("example-program");
  await sheet.getByRole("button", { name: "添加参数" }).click();
  await sheet.getByLabel("启动参数 1").fill("a b");
  await expect(sheet.getByRole("button", { name: "添加并连接" })).toBeEnabled();
  await sheet.getByRole("tab", { name: "远程地址" }).click();
  await expect(sheet.getByLabel("请求头键 1")).toHaveValue("X-Example");
  await sheet.getByLabel("请求头值 1").fill("example");
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  await sheet.getByRole("button", { name: "取消" }).click();
  await app.getByRole("button", { name: "放弃更改" }).click();
  await expect(app.getByTestId("bot-connectors-directory")).toBeVisible();
  await expect(app.getByRole("dialog")).toHaveCount(0);
});


test("the saved MCP entry survives cancelling removal without displaying private URL arguments", async ({ app, harness }) => {
  const store = harness.host.botHost.ctx.botFeatureRuntime.store;
  await store.configureProactive({ mcpServers: [{
    id: "example-local-only", name: "临时文档", enabled: false, transport: "http", command: "", args: [],
    cwd: "", env: {}, inheritEnvironment: false, headers: {}, trustedReadOnly: false,
    url: "https://example.invalid/mcp?private=hidden-example",
  }] });
  await app.reload();
  const { find } = await openSettings(app);
  await find("自定义 MCP", "bot:connectors");
  const row = app.getByRole("button", { name: /临时文档/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("hidden-example");
  await row.click();
  const login = app.getByLabel("MCP 身份验证方式");
  await expect(login).toHaveValue("keep");
  const address = app.getByLabel("MCP 服务器 URL");
  const original = await address.inputValue();
  await address.fill("https://other.example.invalid/mcp");
  await expect(app.getByRole("button", { name: "保存并连接" })).toBeDisabled();
  await expect(app.getByRole("alert")).toContainText("地址已更改");
  await login.selectOption("none");
  await app.getByRole("button", { name: "保存并连接" }).click();
  const logout = app.getByRole("dialog", { name: "移除原来的登录凭据？" });
  await logout.getByRole("button", { name: "取消" }).click();
  await expect(address).toHaveValue("https://other.example.invalid/mcp");
  await address.fill(original);
  await login.selectOption("keep");
  await app.getByRole("button", { name: "移除服务" }).click();
  const prompt = app.getByRole("dialog", { name: "移除「临时文档」？" });
  await prompt.getByRole("button", { name: "取消" }).click();
  await expect(app.getByLabel("自定义 MCP 名称")).toHaveValue("临时文档");
  await app.getByRole("button", { name: "返回连接器", exact: true }).click();
  await expect(row).toBeVisible();
  expect((await store.ensureLoaded()).connectorConfigs?.mcpServers?.some(server => server.id === "example-local-only")).toBe(true);
});

test("diagnostic intervals, rewind consequences and diagram examples update as the user edits", async ({ app }) => {
  const { find } = await openSettings(app);
  await find("图表", "plugin:feature:builtin:diagram-viewer");
  const examples = app.getByRole("region", { name: "图表效果示例" });
  await expect(examples.locator("code")).toHaveCount(0);
  const mermaid = app.getByRole("switch", { name: "Mermaid 图表" });
  await mermaid.click();
  await expect(examples.locator("code")).toHaveCount(1);
  await app.getByRole("button", { name: "取消", exact: true }).click();
  await expect(examples.locator("code")).toHaveCount(0);
  await find("回退范围", "plugin:feature:builtin:smart-rewind");
  const page = app.locator('[data-feature-id="smart-rewind"]');
  await page.locator("select").selectOption({ label: "仅对话，保留代码" });
  await expect(page.getByRole("region", { name: "回退效果示例" })).toContainText("保留当前代码");
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await find("运行诊断", "plugin:feature:builtin:observability");
  await app.getByRole("spinbutton", { name: /刷新间隔/ }).fill("1500");
  await expect(app.getByRole("region", { name: "诊断刷新示例" })).toContainText("每 1.5 秒刷新");
  await app.getByRole("button", { name: "取消", exact: true }).click();
});

test("the Bot web preview editor rejects unusable addresses before saving", async ({ app }) => {
  const { find } = await openSettings(app);
  await find("分身插件", "bot:plugins");
  const pane = app.getByTestId("bot-plugins-settings-pane");
  await pane.getByRole("tab", { name: "可设置" }).click();
  await pane.getByRole("searchbox").fill("预览网址");
  await pane.getByRole("button", { name: "设置", exact: true }).click();
  const dialog = app.getByTestId("bot-plugin-config-modal");
  const save = dialog.getByRole("button", { name: "保存并生效" });
  await expect(save).toBeDisabled();
  await dialog.getByRole("textbox").fill("file:///not-a-page");
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("http");
  await dialog.getByRole("textbox").fill("http://localhost:8211");
  await save.click();
  await expect(dialog).toHaveCount(0);
  await pane.getByRole("button", { name: "设置", exact: true }).click();
  await expect(dialog.getByRole("textbox")).toHaveValue("http://localhost:8211");
});
