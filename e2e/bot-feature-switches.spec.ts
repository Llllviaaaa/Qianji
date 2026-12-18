import { expect, test, textReply, expectBotViews, openBotView } from "./fixtures.ts";

test("Bot plugin switches retire live views independently and survive a browser reload", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  const goBot = () => app.locator('[data-bot-nav="chat"]').click();
  const nav = (id: string) => app.locator('[data-bot-nav="' + id + '"]');
  const switchFor = (id: string) => app.locator('[data-bot-plugin="' + id + '"]').getByRole("switch");
  const openPlugins = async () => {
    await nav("more").click();
    await app.getByRole("menuitem", { name: "分身插件" }).click();
    await expect(app.getByTestId("bot-plugins-settings-pane")).toBeVisible();
  };
  const toggle = async (id: string, enabled: boolean) => {
    const control = switchFor(id);
    await expect(control).toHaveAttribute("aria-checked", String(!enabled));
    await control.click();
    await expect(control).toHaveAttribute("aria-checked", String(enabled));
    await expect(control).toBeEnabled();
  };
  const close = () => app.getByRole("button", { name: "返回应用" }).click();
  const chat = app.locator("#muse-msg-input");
  const heartbeat = app.getByTitle("查看 Heartbeat 详情与运行记录");
  const createSchedule = app.getByTestId("bot-companion-new-scheduled");
  const views = ["feed", "ideas", "goals", "spaces"];
  await goBot();
  await expect(heartbeat).toBeVisible();
  await expect(createSchedule).toBeVisible();
  await openBotView(app, "feed");
  await expect(app.getByTestId("bot-feed-view")).toBeVisible();
  await openPlugins();
  await toggle("bot-feed", false);
  await expect(app.getByTestId("bot-feed-view")).toHaveCount(0);
  await expectBotViews(app, { feed: 0, goals: 1 });
  await toggle("bot-patrol", false);
  await expect(heartbeat).toHaveCount(0);
  await expect(createSchedule).toHaveCount(1);
  for (const feature of views.slice(1)) {
    await toggle("bot-" + feature, false);
    await expect(nav(feature)).toHaveCount(0);
  }
  await toggle("bot-files", false);
  await expectBotViews(app, { library: 0 });
  await toggle("schedule", false);
  await toggle("bot-reflection", false);
  await toggle("bot-soul", false);
  await toggle("memory", false);
  await toggle("bot-inbox", false);
  await toggle("bot-live-view", false);
  await expect(app.locator('[data-companion-tab="inbox"]')).toHaveCount(0);
  await expect(switchFor("bot-github")).toBeChecked();
  await expect(switchFor("bot-google-workspace")).toBeChecked();
  await close();
  await expect(createSchedule).toHaveCount(0);
  await expect(chat).toBeEnabled();
  await expect(app.getByTestId("hero-task-patrol")).toHaveCount(0);
  await expect(app.getByTestId("hero-task-briefing")).toHaveCount(0);
  await expect(app.getByTestId("hero-task-goals")).toHaveCount(0);
  await expect(app.getByTestId("hero-task-audit")).toBeVisible();

  harness.provider.push(textReply("分身主聊仍在运行"));
  await chat.fill("请确认连接");
  await chat.press("Enter");
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("分身主聊仍在运行");
  await app.reload();
  await goBot();
  await openPlugins();
  await expect(switchFor("bot-reflection")).not.toBeChecked();
  await expect(switchFor("bot-soul")).not.toBeChecked();
  await expect(switchFor("memory")).not.toBeChecked();
  await expect(switchFor("bot-inbox")).not.toBeChecked();
  await expect(switchFor("bot-live-view")).not.toBeChecked();
  await expect(switchFor("schedule")).not.toBeChecked();
  await expectBotViews(app, { feed: 0, ideas: 0, goals: 0, spaces: 0 });
  await toggle("bot-patrol", true);
  await expect(heartbeat).toHaveCount(1);
  await expect(createSchedule).toHaveCount(0);
  await toggle("bot-files", true);
  await expectBotViews(app, { library: 1 });
  await toggle("bot-reflection", true);
  await toggle("bot-live-view", true);
  await toggle("bot-inbox", true);
  await expect(app.locator('[data-companion-tab="inbox"]')).toHaveCount(1);
  await toggle("memory", true);
  await toggle("bot-soul", true);
  await toggle("schedule", true);
  for (const view of views) {
    await toggle("bot-" + view, true);
  }
  await expectBotViews(app, { feed: 1, ideas: 1, goals: 1, spaces: 1 });
  await close();
  await expect(createSchedule).toBeVisible();
  for (const view of views) {
    await openBotView(app, view);
    await expect(app.locator('[data-qj-slot="bot.feature.views"][data-qj-plugin="bot-' + view + '"] > *').first()).toBeVisible();
  }
});

test("Bot files can be switched off while spaces, connectors and text drafts stay usable", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.locator('[data-bot-nav="chat"]').click();
  const toggle = async (enabled: boolean) => {
    await app.locator('[data-bot-nav="more"]').click();
    await app.getByRole("menuitem", { name: "分身插件" }).click();
    const button = app.locator('[data-bot-plugin="bot-files"]').getByRole("switch");
    await button.click();
    await expect(button).toHaveAttribute("aria-checked", String(enabled));
    await expect(button).toBeEnabled();
    await app.getByRole("button", { name: "返回应用" }).click();
  };
  const chat = app.locator("#muse-msg-input");
  const file = app.locator('.qj-muse-pill-composer input[type="file"]');
  const remove = app.getByRole("button", { name: "移除 notes-qj.txt" });
  await chat.fill("保留草稿");
  await file.setInputFiles({ name: "notes-qj.txt", mimeType: "text/plain", buffer: Buffer.from("demo") });
  await expect(remove).toBeVisible();
  await toggle(false);
  await expect(file).toHaveCount(0);
  await expect(remove).toHaveCount(0);
  await expect(chat).toHaveValue("保留草稿");
  await app.getByTestId("composer-plus-btn").click();
  await expect(app.getByText("添加图片、影音与本地文件")).toHaveCount(0);
  await expect(app.getByText("调用技能与快捷指令")).toBeVisible();
  await app.keyboard.press("Escape");
  await openBotView(app, "library");
  await expect(app.getByRole("heading", { name: "资源库" })).toBeVisible();
  await expect(app.locator(".qj-bot-page-tabs")).toContainText("空间");
  await expect(app.locator(".qj-bot-page-tabs")).not.toContainText("文档");
  await expect(app.locator(".qj-bot-page-tabs")).not.toContainText("系统文件");
  await app.locator('[data-bot-nav="chat"]').click();
  await toggle(true);
  await expect(file).toHaveCount(1);
  await expect(remove).toBeVisible();
  await expect(chat).toHaveValue("保留草稿");
});

test("Bot inbox and live view preserve mail setup, remote execution and the local access policy", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  const goBot = () => app.locator('[data-bot-nav="chat"]').click();
  // Plugin sharing is a section of the app's 插件 page; the other sections are pages under 分身.
  const tab = async (id: string) => {
    // The 分身 section of the Settings sidebar starts folded; a page in it is opened through it.
    if (id !== "plugins") {
      const group = app.locator('[data-settings-nav-group="分身"] .settings-nav-group-toggle');
      if (await group.getAttribute("aria-expanded") === "false") await group.click();
    }
    await app.locator('[data-settings-page="' + (id === "plugins" ? id : "bot:" + id) + '"]').click();
  };
  const inbox = app.locator('[data-companion-tab="inbox"]');
  const toggle = async (id: string, enabled: boolean) => {
    const control = app.locator('[data-bot-plugin="' + id + '"]').getByRole("switch");
    await expect(control).toHaveAttribute("aria-checked", String(!enabled));
    await control.click();
    await expect(control).toHaveAttribute("aria-checked", String(enabled));
    await expect(control).toBeEnabled();
  };
  const close = () => app.getByRole("button", { name: "返回应用" }).click();
  const server = app.getByTestId("bot-panel-settings-btn");
  const local = app.getByRole("switch", { name: "允许操作本机电脑" });
  const viewer = app.getByTestId("bot-header-computer-btn");
  const card = app.getByTestId("bot-live-screen-card");
  const liveButton = app.getByRole("button", { name: "查看实时画面" });
  const settings = app.locator(".qj-bset-page");
  await goBot();
  await expect(inbox).toBeVisible();
  await server.click();
  await tab("channels");
  await app.getByRole("button", { name: "启用本地收件箱" }).click();
  await app.getByRole("button", { name: "打开收件箱" }).click();
  await expect(inbox).toHaveAttribute("aria-selected", "true");
  await expect(app.locator('[data-qj-plugin="bot-inbox"]')).toContainText("本地收件箱可用");
  await server.click();
  await app.getByTestId("vserver-manage-btn").click();
  await app.getByTestId("vserver-env-remote").click();
  await expect(local).toBeChecked();
  await local.click();
  await expect(app.getByTestId("local-computer-isolated-note")).toBeVisible();
  await tab("plugins");
  await toggle("bot-inbox", false);
  await expect(inbox).toHaveCount(0);
  await expect(app.locator('[data-companion-tab="activity"]')).toHaveAttribute("aria-selected", "true");
  await expect(viewer).toHaveCount(1);
  await toggle("bot-live-view", false);
  await expect(viewer).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await tab("channels");
  await expect(settings).not.toContainText("本地收件箱");
  await expect(settings).toContainText("外部邮箱");
  await expect(settings).toContainText("Telegram Bot");
  await tab("browser");
  await expect(liveButton).toHaveCount(0);
  await expect(settings).toContainText("MCP 连接器目录");
  await close();
  await expect(app.getByTestId("bot-vserver-pill")).toContainText("远程执行节点");

  await app.reload();
  await goBot();
  await expect(app.getByTestId("bot-vserver-pill")).toContainText("远程执行节点");
  await expect(inbox).toHaveCount(0);
  await expect(viewer).toHaveCount(0);
  await server.click();
  await expect(local).not.toBeChecked();
  await expect(app.getByTestId("local-computer-isolated-note")).toBeVisible();
  await tab("plugins");
  await toggle("bot-live-view", true);
  await expect(inbox).toHaveCount(0);
  await toggle("bot-inbox", true);
  await tab("channels");
  await expect(app.getByRole("button", { name: "打开收件箱" })).toBeVisible();
  await tab("browser");
  await liveButton.first().click();
  await expect(app.getByTestId("bot-liveview-modal")).toBeVisible();
  await app.getByTestId("computer-close-btn").click();
  await expect(settings).toBeVisible();
  await close();
  await expect(card).toBeVisible();
  await viewer.click();
  await expect(app.getByTestId("computer-vnc-expanded-header")).toBeVisible();
  await app.getByTestId("computer-vnc-exit-fullscreen-btn").click();
  await server.click();
  await expect(local).not.toBeChecked();
});
