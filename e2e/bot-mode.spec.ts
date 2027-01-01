import { showBotList, enterBot, expect, test, textReply, openBotView } from "./fixtures.ts";

const shots = process.env.QJ_SHOTS;

test("the roster menu and the empty chat fit after resizing, including the last menu action", async ({ app }, info) => {
  await app.setViewportSize({ width: 1430, height: 945 });
  await enterBot(app);
  const more = app.locator('[data-bot-nav="more"]');
  const menu = app.getByRole("menu", { name: "分身更多菜单" });
  await more.click();
  await expect(menu).toBeVisible();
  for (const viewport of [{ width: 1280, height: 800 }, { width: 810, height: 540 }]) {
    await app.setViewportSize(viewport);
    await expect(menu).toBeInViewport({ ratio: 0.999 });
    await expect.poll(() => menu.evaluate(node => {
      const rail = node.closest("[data-slot='sidebar']")?.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return !!rail && box.top >= rail.top && box.bottom <= rail.bottom && node.clientHeight > 150;
    })).toBe(true);
  }
  await expect(app.getByTestId("bot-hero-character")).toBeInViewport({ ratio: 0.99 });
  await expect(app.getByTestId("bot-hero-task-deck")).toBeInViewport({ ratio: 0.99 });
  await expect(app.locator("#muse-msg-input")).toBeInViewport();
  const preferences = menu.getByRole("menuitem", { name: /分身设置/ });
  await preferences.scrollIntoViewIfNeeded();
  await expect(preferences).toBeInViewport();
  await app.screenshot({ path: info.outputPath("compact-menu.png") });
  await preferences.click();
  await expect(menu).toHaveCount(0);
  await expect(app.locator(".settings-page")).toHaveAttribute("data-active-settings-page", "bot:general");
});

test("Agent ⇄ Bot 1:1 Muse layout matches Agent palette, opens Side-Chat drawer, wires Virtual Server & Spaces CRUD, and completes bidirectional handoff", async ({
  app,
  harness,
}) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  const shot = async (name: string) => {
    if (shots) await app.screenshot({ path: `${shots}/${name}.png` });
  };

  // Answer background semantic reflection (`:reflect`) out-of-band so it never races the main FIFO chat reply queue
  const baseStream = harness.provider.stream.bind(harness.provider);
  harness.provider.stream = async function* (request, signal) {
    if (request.sessionId?.endsWith(":reflect")) {
      yield* textReply("{}");
      return;
    }
    yield* baseStream(request, signal);
  };

  await showBotList(app);
  const botRow = app.locator('[data-bot-nav="chat"]');
  await expect(botRow).toBeVisible();
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "agent");

  const agentMetrics = await app.evaluate(() => {
    const panel = document.querySelector(".primary-sidebar-panel")?.getBoundingClientRect();
    const winCtrls = document.querySelector(".window-controls")?.getBoundingClientRect();
    const menubar = document.querySelector(".window-menubar")?.getBoundingClientRect();
    const stageBg = getComputedStyle(document.querySelector(".stage-canvas") as Element).backgroundColor;
    return {
      panelWidth: panel?.width ?? 0,
      winRight: winCtrls?.right ?? 0,
      winTop: winCtrls?.top ?? 0,
      menubarHeight: menubar?.height ?? 0,
      stageBg,
    };
  });

  // The Bot's row in the sidebar puts the Bot on the stage
  await enterBot(app);
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "bot");
  // ...at its main chat, which the row beneath the Bot marks
  await expect(app.getByTestId("bot-main-chat-row").getByRole("button")).toHaveAttribute("aria-current", "page");
  await app.waitForTimeout(360);

  // Verify zero prototype demo conversations & removed dashboard clutter
  await expect(app.locator("#pane-bot")).not.toContainText("PR #142");
  const charStage = app.getByTestId("bot-character-stage");
  await expect(charStage).toBeVisible();
  await expect(app.getByTestId("bot-emote-strip")).toHaveCount(0);
  await expect(app.getByTestId("bot-interact-bar")).toHaveCount(0);
  await expect(app.getByTestId("bot-mini-screen")).toHaveCount(0);
  await expect(app.getByTestId("bot-computer-preview")).toHaveCount(0);
  await expect(app.getByTestId("bot-awareness-grid")).toHaveCount(0);
  await expect(app.getByTestId("bot-vserver-pill")).toBeVisible();
  await expect(charStage).toHaveAttribute("data-expression", /^(calm|sleepy)$/);
  await expect(charStage).toHaveAttribute("data-action", "idle");
  await expect(app.getByTestId("bot-hero-orb")).toBeVisible();

  // Clicking / petting plush avatar triggers happy wave + 3-hit celebrate combo
  const plushBust = charStage.locator("button.qj-char-rig");
  await plushBust.click();
  await expect(charStage).toHaveAttribute("data-expression", "happy");
  await plushBust.click();
  await plushBust.click();
  await expect(charStage).toHaveAttribute("data-action", "celebrate");

  // Typing in composer triggers curious expression, clearing restores calm/sleepy baseline
  const chatInput = app.locator("#muse-msg-input");
  await chatInput.click();
  await chatInput.fill("今天帮我巡检工作区");
  await expect(charStage).toHaveAttribute("data-expression", "curious");
  await expect(charStage).toHaveAttribute("data-action", "nod");
  await chatInput.fill("");
  await expect(charStage).toHaveAttribute("data-expression", /^(calm|sleepy)$/);

  // Toggle right companion panel closed & back open while empty hero is mounted
  await app.locator("#btn-toggle-right-panel").click();
  await expect(app.getByTestId("bot-hero-character")).toBeVisible();
  await app.locator("#btn-toggle-right-panel").click();
  await expect(app.getByTestId("bot-hero-orb")).toBeVisible();

  // Send a real message and verify `<think>` reasoning block is stripped in both Muse bubble and Search modal
  harness.provider.push(
    textReply("<think>先查看工作区</think>工作区一切正常，随时准备协助。"),
  );
  await chatInput.fill("帮我查看一下状态");
  await chatInput.press("Enter");
  await expect(app.locator(".qj-sanctuary-bubble-bot").first()).toContainText("工作区一切正常，随时准备协助。");
  await expect(app.locator("#pane-bot")).not.toContainText("先查看工作区");
  await openBotView(app, "search");
  await expect(app.locator(".qj-muse-search-modal")).toContainText("工作区一切正常");
  await expect(app.locator(".qj-muse-search-modal")).not.toContainText("先查看工作区");
  await app.keyboard.press("Escape");

  // Send a long multi-section message to overflow #muse-chat-scroll and verify auto-scroll to bottom + scroll-to-bottom pill
  const longSections = Array.from(
    { length: 24 },
    (_, idx) => `### 巡检分项 ${idx + 1}\n- 工作区模块与门禁状态核验通过，无阻塞风险。`,
  ).join("\n\n");
  harness.provider.push(
    textReply(`已完成长清单核查：\n\n${longSections}\n\n全部 24 项核查完毕。`),
  );
  await chatInput.fill("生成完整多模块长清单测试自动滚到底部");
  await chatInput.press("Enter");
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("全部 24 项核查完毕。");

  await expect
    .poll(() =>
      app.locator("#muse-chat-scroll").evaluate((el) => ({
        overflows: el.scrollHeight > el.clientHeight + 200,
        dist: Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight),
      })),
    )
    .toEqual({ overflows: true, dist: expect.any(Number) });
  const distAfterLong = await app.locator("#muse-chat-scroll").evaluate((el) =>
    Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight),
  );
  expect(distAfterLong).toBeLessThanOrEqual(48);

  // Scroll to top -> floating `回到底部` button appears; sending a new message while scrolled up snaps right back to bottom!
  await app.locator("#muse-chat-scroll").evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect(app.getByTestId("bot-scroll-to-bottom-btn")).toBeVisible();

  harness.provider.push(textReply("收到，已自动定位到最新消息底部。"));
  await chatInput.fill("在顶部发消息也必须立即滚到底部看到最新消息");
  await chatInput.press("Enter");
  await expect(app.locator(".qj-sanctuary-bubble-user").last()).toContainText("在顶部发消息也必须立即滚到底部看到最新消息");
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("收到，已自动定位到最新消息底部。");
  await expect
    .poll(() =>
      app.locator("#muse-chat-scroll").evaluate((el) => Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)),
    )
    .toBeLessThanOrEqual(48);

  // A Bot's chats fold away from the switch on its row, and Ctrl+J folds every Bot; the row stays
  const chats = app.getByTestId("bot-sessions");
  await expect(chats.getByRole("button", { name: /主聊天$/ })).toBeVisible();
  await botRow.hover();
  await app.getByRole("button", { name: "折叠 千机" }).click();
  await expect(chats).toHaveCount(0);
  await expect(botRow).toBeVisible();
  await expect(app.getByRole("button", { name: "展开 千机" })).toBeVisible();
  await app.getByRole("button", { name: "展开 千机" }).click();
  await expect(chats).toHaveCount(1);
  await app.keyboard.press("Control+J");
  await expect(chats).toHaveCount(0);
  await app.keyboard.press("Control+J");
  await expect(chats).toHaveCount(1);

  // The frame around the stage is the Agent's: same menubar, sidebar and background
  const botMetrics = await app.evaluate(() => {
    const winCtrls = document.querySelector(".window-controls")?.getBoundingClientRect();
    const panel = document.querySelector(".primary-sidebar-panel")?.getBoundingClientRect();
    const menubar = document.querySelector(".window-menubar")?.getBoundingClientRect();
    const botStage = document.querySelector("#pane-bot") as Element;
    const botBg = getComputedStyle(botStage).backgroundColor;
    return {
      panelWidth: panel?.width ?? 0,
      winRight: winCtrls?.right ?? 0,
      winTop: winCtrls?.top ?? 0,
      menubarHeight: menubar?.height ?? 0,
      botBg,
    };
  });

  expect(Math.round(agentMetrics.menubarHeight)).toBe(52);
  expect(Math.round(botMetrics.menubarHeight)).toBe(52);
  expect(Math.abs(botMetrics.winRight - agentMetrics.winRight)).toBeLessThanOrEqual(1);
  expect(Math.abs(botMetrics.winTop - agentMetrics.winTop)).toBeLessThanOrEqual(1);
  expect(botMetrics.panelWidth).toBeGreaterThan(200);
  expect(Math.abs(botMetrics.panelWidth - agentMetrics.panelWidth)).toBeLessThanOrEqual(1);
  expect(botMetrics.botBg).toBe(agentMetrics.stageBg);

  // Open Avatar Settings via companion portrait pencil badge & switch character preset
  await app.locator("#btn-edit-avatar").click();
  const settingsModal = app.locator(".qj-bset-page");
  await expect(settingsModal).toBeVisible();
  const characters = settingsModal.getByRole("radiogroup", { name: "头像形象" });
  await expect(characters.getByRole("radio")).toHaveCount(12);
  await expect(characters.getByRole("radio", { name: "彗星" })).toHaveAttribute("aria-checked", "true");
  await expect(settingsModal.locator(".qj-settings-state-item img.qj-halfbeat")).toHaveCount(12);
  await shot("avatar-settings");
  await characters.getByRole("radio", { name: "飞鳐" }).click();
  await expect(characters.getByRole("radio", { name: "飞鳐" })).toHaveAttribute("aria-checked", "true");
  // A character keeps its shape in another colour pair
  const coats = settingsModal.getByRole("radiogroup", { name: "头像配色" });
  await expect(coats.getByRole("radio")).toHaveCount(8);
  await expect(coats.getByRole("radio", { name: "薄荷·钴蓝" })).toHaveAttribute("aria-checked", "true");
  await coats.getByRole("radio", { name: "明黄·橙红" }).click();
  await expect(coats.getByRole("radio", { name: "明黄·橙红" })).toHaveAttribute("aria-checked", "true");
  await expect(characters.getByRole("radio", { name: "飞鳐" })).toHaveAttribute("aria-checked", "true");
  await app.getByRole("button", { name: "返回工作区" }).click();
  await expect(charStage).toHaveAttribute("data-preset", "kite-sun");
  const stageAvatar = charStage.locator("img.qj-halfbeat");
  await expect(stageAvatar).toHaveAttribute("data-character", "kite");
  await expect(stageAvatar).toHaveAttribute("data-coat", "sun");
  // painted through a colour matrix that is in the page
  const paint = await stageAvatar.evaluate((img: HTMLImageElement) => {
    const id = /url\("?#([^")]+)"?\)/.exec(getComputedStyle(img).filter)?.[1] ?? "";
    return document.getElementById(id)?.querySelector("feColorMatrix")?.getAttribute("values") ?? "";
  });
  expect(paint).not.toBe("");
  // the sprite really loads: a broken picture has no natural size
  await expect.poll(() => stageAvatar.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320);
  await shot("stage-kite");

  // In local execution mode, right-sidebar remote VNC screen card is hidden; open Computer settings via ⚙️
  await expect(app.getByTestId("bot-live-screen-card")).toHaveCount(0);
  await expect(app.getByTestId("bot-header-computer-btn")).toHaveCount(0);
  await app.getByTestId("bot-panel-settings-btn").click();
  await expect(settingsModal).toBeVisible();
  await expect(app.getByTestId("vserver-manage-btn")).toBeVisible();

  // Verify local sandboxed / unsandboxed toggle works cleanly in local mode
  await expect(app.getByTestId("local-sandbox-mode-group")).toBeVisible();
  await app.getByTestId("local-sandbox-unsandboxed").click();
  await expect(app.getByTestId("local-sandbox-summary-note")).toContainText("无沙箱模式已开启");
  await app.getByTestId("local-sandbox-sandboxed").click();
  await expect(app.getByTestId("local-sandbox-summary-note")).toContainText("沙箱模式已开启");

  await app.getByTestId("vserver-manage-btn").click();
  await app.locator('[data-vserver-mode="remote"]').click();
  await expect(app.getByText("执行节点地址")).toBeVisible();

  // Verify `允许操作本机电脑` master toggle switches cleanly between local approval policy & remote-desktop-only mode
  await expect(app.getByTestId("local-computer-master-switch")).toBeVisible();
  const localMasterSwitch = app.getByRole("switch", { name: "允许操作本机电脑" });
  await expect(localMasterSwitch).toBeVisible();
  await expect(app.getByTestId("local-permission-group")).toBeVisible();
  await localMasterSwitch.click();
  await expect(app.getByTestId("local-computer-isolated-note")).toBeVisible();
  await expect(app.getByTestId("local-permission-group")).toHaveCount(0);
  await localMasterSwitch.click();
  await expect(app.getByTestId("local-permission-group")).toBeVisible();

  await app.getByRole("button", { name: "返回工作区" }).click();
  await expect(app.getByTestId("bot-vserver-pill")).toContainText("远程执行节点");
  await expect(app.getByTestId("bot-live-screen-card")).toBeVisible();

  // Verify RokBot-aligned portal desktop viewer: 1-click open, never obscured by 34px titlebar, and 3 guaranteed exits
  await app.getByTestId("bot-header-computer-btn").click();
  const viewerBackdrop = app.getByTestId("computer-desktop-viewer-backdrop");
  const viewerHeader = app.getByTestId("computer-vnc-expanded-header");
  const exitViewerBtn = app.getByTestId("computer-vnc-exit-fullscreen-btn");
  await expect(viewerHeader).toBeVisible();
  await expect(app.getByTestId("bot-companion-panel")).toBeVisible();
  const headerBox = await viewerHeader.boundingBox();
  expect(headerBox).not.toBeNull();
  expect(headerBox?.y ?? 0).toBeGreaterThanOrEqual(34);

  // Maximize inside window -> exit button stays strictly below 34px titlebar, and Escape ALWAYS exits
  await app.getByTestId("computer-vnc-maximize-btn").click();
  await expect(viewerBackdrop).toHaveAttribute("data-maximized", "true");
  await expect(exitViewerBtn).toBeVisible();
  const maxExitBox = await exitViewerBtn.boundingBox();
  expect(maxExitBox).not.toBeNull();
  expect(maxExitBox?.y ?? 0).toBeGreaterThanOrEqual(34);
  await app.keyboard.press("Escape");
  await expect(viewerHeader).toHaveCount(0);

  // Clicking right-sidebar live screen card opens viewer directly -> top-right close button exits cleanly
  await app.getByTestId("bot-live-screen-card").click();
  await expect(viewerHeader).toBeVisible();
  await exitViewerBtn.click();
  await expect(viewerHeader).toHaveCount(0);

  // Clicking backdrop margin outside viewer shell exits cleanly
  await app.getByTestId("bot-header-computer-btn").click();
  await expect(viewerHeader).toBeVisible();
  await viewerBackdrop.click({ position: { x: 8, y: 8 } });
  await expect(viewerHeader).toHaveCount(0);

  // Create a real Space via `创建空间`, open it in `资源库`, and hand off to Agent Workbench
  await openBotView(app, "spaces");
  const spaceInput = app.locator("#muse-msg-input");
  await spaceInput.fill("我想创建一个空间，关于 千机双形态体验验证");
  await spaceInput.press("Enter");
  await expect(app.getByText("千机双形态体验验证").first()).toBeVisible();

  await openBotView(app, "library");
  await app.getByText("千机双形态体验验证").first().click();
  await app.getByRole("button", { name: /在 Agent 工作台中打开/ }).click();

  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "agent");
  await expect(app.getByTestId("bot-handoff-return")).toBeVisible();

  await app.getByTestId("bot-handoff-return").getByRole("button", { name: /完成并回传 Bot/ }).click();
  const dialog = app.getByRole("dialog", { name: "回传到分身主聊天" });
  await expect(dialog.getByRole("button", { name: "确认回传" })).toBeDisabled();
  await dialog.getByLabel("任务摘要").fill("核对完成，未改动文件");
  await dialog.getByRole("button", { name: "确认回传" }).click();
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "bot");

  // Cold-reload the app and verify persisted Bot chat history renders immediately at the bottom without sending a message!
  await app.reload();
  await enterBot(app);
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "bot");
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("Agent 工作台已完成接力回传：核对完成，未改动文件");
  await expect(app.locator("#pane-bot")).toContainText("收到，已自动定位到最新消息底部。");
  await expect
    .poll(() =>
      app.locator("#muse-chat-scroll").evaluate((el) => Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)),
    )
    .toBeLessThanOrEqual(64);
});

test("the Bot composer picks its permission and its pages share one header", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await enterBot(app);
  await expect(app.locator(".app-shell")).toHaveAttribute("data-shell-mode", "bot");

  // The Bot starts with full access; the picker is the Agent's, in the Bot's composer.
  const permission = app.getByTestId("bot-composer-permission-btn");
  await expect(permission).toContainText("完全访问");
  await permission.click();
  await app.getByRole("menuitemradio", { name: /只读/ }).click();
  await expect(permission).toContainText("只读");
  await expect(app.getByTestId("bot-composer-model-btn")).toBeVisible();

  // 动态, 点子, 目标 and 资源库 each have the header the plugin pages have; the chat button is among its actions.
  for (const [view, title] of [["feed", "动态"], ["ideas", "点子"], ["goals", "目标"], ["library", "资源库"]] as const) {
    await openBotView(app, view);
    const header = app.locator(".qj-bot-page-header");
    await expect(header.getByRole("heading", { name: title })).toBeVisible();
    const box = await header.boundingBox();
    expect(box?.height).toBeGreaterThan(47);
    expect(box?.height).toBeLessThan(60);
  }
  await openBotView(app, "feed");
  await app.locator(".qj-bot-page-header").getByTestId("bot-open-split-chat").click();
  await expect(app.getByTestId("bot-split-chat-pane")).toBeVisible();
});
