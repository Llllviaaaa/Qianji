import type { Page } from "@playwright/test";
import { enterBot, selectBotSettings, expect, test } from "./fixtures.ts";

const adapters = [
  "bot-email", "bot-ics-calendar", "bot-meeting-notes", "bot-telegram", "bot-feishu",
  "bot-notion", "bot-slack", "bot-custom-webhook", "bot-process-sensor",
];
const routes = ["local-ics", "builtin:meeting_notes", "builtin:notion", "builtin:slack", "builtin:custom_webhook"];

function botSettings(app: Page) {
  // The 分身 group can start folded. All Bot pages, including 分身插件, share this route.
  const tab = async (id: string) => {
    await selectBotSettings(app, id);
  };
  const plugin = (id: string) => app.locator('[data-bot-plugin="' + id + '"]');
  const control = (id: string) => plugin(id).getByRole("switch");
  const row = (id: string) => app.locator('[data-connector-id="' + id + '"]');
  return {
    tab, plugin, control, row,
    async open() {
      await app.setViewportSize({ width: 1440, height: 900 });
      await enterBot(app);
      await app.locator('[data-bot-nav="more"]').click();
      await app.getByRole("menuitem", { name: "分身插件" }).click();
    },
    async toggle(id: string, checked: boolean) {
      const button = control(id);
      await expect(button).toHaveAttribute("aria-checked", String(!checked));
      await button.click();
      await expect(button).toHaveAttribute("aria-checked", String(checked));
      await expect(button).toBeEnabled();
    },
  };
}

test("the nine native Bot connectors can be withdrawn independently of Google, GitHub and custom MCP", async ({ app }) => {
  const ui = botSettings(app);
  const settings = app.locator(".qj-bset-page");
  await ui.open();
  await app.getByRole("tab", { name: "含连接器插件" }).click();
  for (const id of adapters) await expect(ui.control(id)).toBeChecked();
  await ui.tab("connectors");
  for (const id of routes) await expect(ui.row(id)).toBeVisible();
  await ui.tab("plugins");
  for (const id of adapters) await ui.toggle(id, false);
  await expect(ui.control("bot-inbox")).toBeChecked();
  await expect(ui.control("bot-google-workspace")).toBeChecked();
  await expect(ui.control("bot-github")).toBeChecked();
  await ui.tab("channels");
  await expect(settings).not.toContainText("IMAP");
  await expect(settings).not.toContainText("Telegram");
  await expect(settings).not.toContainText("飞书机器人");
  await expect(settings).toContainText("本地收件箱");
  await expect(settings).toContainText("Gmail");
  await ui.tab("connectors");
  for (const id of routes) await expect(ui.row(id)).toHaveCount(0);
  for (const id of ["gmail", "calendar", "github"]) await expect(ui.row(id)).toBeVisible();
  await expect(app.getByTestId("open-custom-mcp-btn")).toBeVisible();
  await ui.row("calendar").click();
  await expect(app.getByTestId("connector-detail-calendar")).toBeVisible();
  await app.reload();
  await ui.open();
  for (const id of adapters) await expect(ui.control(id)).not.toBeChecked();
  for (const id of adapters) await ui.toggle(id, true);
  await ui.tab("channels");
  await expect(settings).toContainText("IMAP");
  await expect(settings).toContainText("Telegram Bot");
  await expect(settings).toContainText("飞书机器人");
  await ui.tab("connectors");
  for (const id of routes) await expect(ui.row(id)).toBeVisible();
});

test("disabling a connector in a second window tears down only that form and never revives a typed secret", async ({ app }) => {
  const ui = botSettings(app);
  const other = await app.context().newPage();
  try {
    await other.goto(app.url());
    const manager = botSettings(other);
    await manager.open();
    await ui.open();
    await ui.tab("channels");
    const telegram = app.locator('[data-qj-plugin="bot-telegram"]');
    await telegram.getByRole("button", { name: "绑定" }).click();
    await telegram.getByLabel("Telegram Chat ID").fill("local draft");
    const email = app.getByText("外部邮箱 · IMAP / SMTP", { exact: true });
    await email.click();
    const password = app.getByLabel("邮箱授权码或密码");
    await password.fill("temporary-form-value");
    await manager.toggle("bot-email", false);
    await expect(password).toHaveCount(0);
    await expect(email).toHaveCount(0);
    await expect(telegram.getByLabel("Telegram Chat ID")).toHaveValue("local draft");
    await manager.toggle("bot-email", true);
    await email.click();
    await expect(password).toHaveValue("");
    await app.getByRole("dialog", { name: "连接外部邮箱" }).getByRole("button", { name: "关闭对话框" }).click();
    const manageLinks = app.getByRole("button", { name: "管理连接器", exact: true });
    await manageLinks.click();
    const leave = app.getByRole("dialog", { name: "还有未保存的更改" });
    await leave.getByRole("button", { name: "继续编辑" }).click();
    await expect(telegram.getByLabel("Telegram Chat ID")).toHaveValue("local draft");
    await manageLinks.click();
    await leave.getByRole("button", { name: "放弃更改" }).click();
    await ui.row("builtin:custom_webhook").click();
    await app.getByRole("button", { name: "配置 Webhook" }).click();
    await expect(app.getByLabel("Webhook URL")).toBeVisible();
    await manager.toggle("bot-custom-webhook", false);
    await expect(app.getByLabel("Webhook URL")).toHaveCount(0);
    await expect(app.getByTestId("bot-connectors-directory")).toBeVisible();
    await expect(ui.row("builtin:slack")).toBeVisible();
    await manager.toggle("bot-custom-webhook", true);
    await expect(ui.row("builtin:custom_webhook")).toBeVisible();
    await expect(app.getByLabel("Webhook URL")).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test("local connector configuration and process watch settings survive plugin disable and reactivation", async ({ app, harness }) => {
  const ui = botSettings(app);
  await ui.open();
  await ui.plugin("bot-meeting-notes").getByRole("button", { name: "连接设置" }).click();
  const path = app.getByLabel("会议纪要目录", { exact: true });
  await path.fill(harness.workspace);
  await app.getByRole("button", { name: "保存并检查" }).click();
  await expect(app.getByRole("button", { name: "暂停连接" })).toBeVisible();
  await ui.tab("plugins");
  await ui.toggle("bot-meeting-notes", false);
  await ui.toggle("bot-meeting-notes", true);
  await ui.tab("connectors");
  await ui.row("builtin:meeting_notes").click();
  await expect(path).toHaveValue(harness.workspace);
  await ui.tab("general");
  await app.locator(".qj-bot-specific > summary").click();
  const proc = app.getByLabel("添加盯守进程名");
  await proc.fill("qj-connector-test.exe");
  await proc.press("Enter");
  const watched = app.getByRole("button", { name: "移除盯守进程 qj-connector-test.exe" });
  await expect(watched).toBeVisible();
  await ui.tab("plugins");
  await ui.toggle("bot-process-sensor", false);
  await ui.tab("general");
  await app.locator(".qj-bot-specific > summary").click();
  await expect(proc).toHaveCount(0);
  await expect(app.getByText("后台巡检与免打扰", { exact: false }).first()).toBeVisible();
  await ui.tab("plugins");
  await ui.toggle("bot-patrol", false);
  await ui.toggle("bot-process-sensor", true);
  await expect(ui.plugin("bot-process-sensor")).toContainText("启用巡检后可设置进程感知");
  await ui.tab("general");
  await app.locator(".qj-bot-specific > summary").click();
  await expect(proc).toHaveCount(0);
  await ui.tab("plugins");
  await ui.toggle("bot-patrol", true);
  await ui.tab("general");
  await app.locator(".qj-bot-specific > summary").click();
  await expect(watched).toBeVisible();
});

test("feature center drills into account settings and drops only the withdrawn owner's secret form", async ({ app }) => {
  const ui = botSettings(app);
  const other = await app.context().newPage();
  const feature = (id: string) => app.locator('[data-bot-function="' + id + '"]');
  const google = feature("bot-google-workspace");
  const github = feature("bot-github");
  try {
    await other.goto(app.url());
    const manager = botSettings(other);
    await manager.open();
    await ui.open();
    await ui.tab("features");
    for (const [title, id] of [["Google 日历", "calendar"], ["Google 云端硬盘", "google_drive"]]) {
      await google.getByRole("button", { name: new RegExp(title) }).click();
      await expect(app.getByTestId("connector-detail-" + id)).toBeVisible();
      await app.getByRole("button", { name: "返回功能中心" }).click();
    }
    await google.getByRole("button", { name: /Gmail/ }).click();
    await expect(app.locator('[data-qj-plugin="bot-google-workspace"]').getByTestId("connector-detail-gmail")).toBeVisible();
    await app.getByTestId("edit-google-oauth-creds-btn").click();
    const secret = app.getByLabel(/Google OAuth Client Secret/);
    await secret.fill("unsaved-local-text");
    await manager.toggle("bot-github", false);
    await expect(secret).toHaveValue("unsaved-local-text");
    await manager.toggle("bot-google-workspace", false);
    await expect(secret).toHaveCount(0);
    await expect(google.getByRole("switch")).not.toBeChecked();
    await expect(google.getByRole("button", { name: /Gmail/ })).toHaveCount(0);
    await expect(github.getByRole("button", { name: "连接设置" })).toHaveCount(0);
    await ui.tab("channels");
    await expect(app.locator(".qj-bset-page")).not.toContainText(/Gmail · Google OAuth|GitHub 仓库动态/);
    await expect(app.getByText("外部邮箱 · IMAP / SMTP", { exact: true })).toBeVisible();
    await ui.tab("connectors");
    for (const id of ["gmail", "calendar", "google_drive", "github"]) await expect(ui.row(id)).toHaveCount(0);
    await expect(ui.row("local-ics")).toBeVisible();
    await expect(app.getByTestId("open-custom-mcp-btn")).toBeVisible();
    await manager.toggle("bot-google-workspace", true);
    await ui.tab("features");
    await google.getByRole("button", { name: /Gmail/ }).click();
    await app.getByTestId("edit-google-oauth-creds-btn").click();
    await expect(secret).toHaveValue("");
    await app.getByRole("dialog", { name: "Google OAuth 应用凭据" }).getByRole("button", { name: "取消" }).click();
    await app.getByRole("button", { name: "返回功能中心" }).click();
    await manager.toggle("bot-github", true);
    await github.getByRole("button", { name: "连接设置" }).click();
    const git = app.locator('[data-qj-plugin="bot-github"]').getByTestId("connector-detail-github");
    await git.getByTestId("edit-github-oauth-creds-btn").click();
    const gitSecret = app.getByLabel("GitHub OAuth Client Secret", { exact: true });
    await gitSecret.fill("unsaved-github-text");
    await manager.toggle("bot-github", false);
    await expect(gitSecret).toHaveCount(0);
    await manager.toggle("bot-github", true);
    await github.getByRole("button", { name: "连接设置" }).click();
    await git.getByTestId("edit-github-oauth-creds-btn").click();
    await expect(gitSecret).toHaveValue("");
  } finally {
    await other.close();
  }
});
