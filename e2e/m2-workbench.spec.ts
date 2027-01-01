import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

test("slash commands run via Host Commands service and Sidebar Ctrl+K searches FTS5 session bodies", async ({
  app,
  harness,
}) => {
  // 1. Typing `/` in the composer opens the live Host slash-command menu.
  await composer(app).fill("/doc");
  const suggestionMenu = app.getByRole("listbox", { name: "快捷指令" });
  await expect(suggestionMenu).toBeVisible();
  await expect(suggestionMenu).toContainText("/doctor");
  await expect(suggestionMenu).toContainText("内置");

  // Selecting `/doctor` and submitting renders Host diagnostics inline without consuming a model turn.
  await suggestionMenu.getByRole("option", { name: /\/doctor/ }).click();
  await app.getByTitle("发送").click();
  await expect(answer(app, "千机 宿主诊断报告")).toBeVisible();
  expect(harness.provider.requests).toHaveLength(0);

  // 2. Send a real prompt whose assistant answer contains a unique phrase not present in the user prompt/title.
  harness.provider.push(textReply("定位完成：根因位于 QuantumFluxCapacitor42 模块的缓存失效策略。"));
  await send(app, "帮我检查模块问题");
  await settled(app);
  await expect(answer(app, /QuantumFluxCapacitor42/)).toBeVisible();
  expect(harness.provider.requests).toHaveLength(1);

  // 3. Start a new blank task so we leave the session, then search for the assistant-only phrase in Sidebar.
  await app.getByRole("button", { name: "新会话" }).click();
  const searchInput = app.getByRole("textbox", { name: "搜索会话与项目" });
  await expect(searchInput).toBeVisible();
  await searchInput.fill("QuantumFluxCapacitor42");

  // FTS5 search matches the assistant reply body and renders the snippet under the matched session row!
  const snippetButton = app.locator(".thread-search-snippet", { hasText: "QuantumFluxCapacitor42" });
  await expect(snippetButton).toBeVisible();
  await snippetButton.click();

  // Clicking the FTS5 snippet opens that session back up.
  await expect(answer(app, /根因位于 QuantumFluxCapacitor42 模块/)).toBeVisible();
});

test("primary sidebar stays pinned across split-screen/narrow resizes, previews out-of-flow without layout shift, and ignores Ctrl+B in inputs", async ({
  app,
}) => {
  const sidebarPanel = app.locator(".primary-sidebar-panel");
  const workSurface = app.locator(".work-surface");

  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "pinned");

  // 1. Pressing Ctrl+B inside the composer textarea must NOT toggle/unpin the sidebar.
  await composer(app).focus();
  await app.keyboard.press("Control+b");
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "pinned");

  // 2. 840px split-screen (between 761px and the old 900px media query) keeps the sidebar docked.
  await app.setViewportSize({ width: 840, height: 800 });
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "pinned");

  // 3. Narrow <= 760px collapses reversibly without overwriting persisted pin state; drawer renders cleanly at <= 720px.
  await app.setViewportSize({ width: 700, height: 800 });
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "closed");
  expect(await app.evaluate(() => window.localStorage.getItem("qianji:sidebar-pinned:v1"))).toBe("1");

  await app.locator(".window-menubar [data-sidebar-toggle]").click();
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "preview");
  const panelBoxNarrow = await sidebarPanel.boundingBox();
  const asideBoxNarrow = await app.locator(".sidebar.codex-sidebar").boundingBox();
  expect(panelBoxNarrow).not.toBeNull();
  expect(asideBoxNarrow).not.toBeNull();
  // Legacy `@media (max-width: 900px) { top: 41px }` must not offset the floating list; it has an 8px inset.
  expect(Math.abs((asideBoxNarrow?.y ?? 0) - (panelBoxNarrow?.y ?? 0))).toBeLessThanOrEqual(9);
  await app.getByRole("button", { name: "收起侧栏" }).click();
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "closed");

  // 4. Returning to wide viewport automatically restores docked pinned sidebar.
  await app.setViewportSize({ width: 1280, height: 800 });
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "pinned");

  // 5. Explicit unpin -> out-of-flow hover preview with zero `.work-surface` layout shift -> re-pin via `<Pin>` -> reload persistence.
  await app.locator(".window-menubar [data-sidebar-toggle]").click();
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "closed");
  expect(await app.evaluate(() => window.localStorage.getItem("qianji:sidebar-pinned:v1"))).toBe("0");

  const surfaceBeforePreview = await workSurface.boundingBox();
  await app.locator(".sidebar-hover-zone").hover({ position: { x: 4, y: 200 } });
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "preview");
  const surfaceDuringPreview = await workSurface.boundingBox();
  expect(surfaceDuringPreview?.x).toBe(surfaceBeforePreview?.x);

  // Move pointer to main chat surface: preview closes with zero layout shove on `.work-surface`.
  await app.mouse.move(700, 300);
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "closed");
  const surfaceAfterClose = await workSurface.boundingBox();
  expect(surfaceAfterClose?.x).toBe(surfaceBeforePreview?.x);

  // Hover again and click explicit `<Pin>` button inside sidebar header.
  await app.locator(".sidebar-hover-zone").hover({ position: { x: 4, y: 200 } });
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "preview");
  await app.locator(".sidebar-pin-button").click();
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "pinned");
  expect(await app.evaluate(() => window.localStorage.getItem("qianji:sidebar-pinned:v1"))).toBe("1");

  await app.reload();
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "pinned");

  // 6. Customize `shortcutToggleSidebar` via Settings -> 快捷键 -> 展开或收起侧栏快捷键 and verify live chord + tooltip update.
  await app.getByRole("button", { name: "设置", exact: true }).click();
  const settingsView = app.getByRole("region", { name: "设置", exact: true });
  await settingsView.locator(".settings-nav-scroll").getByRole("button", { name: "快捷键" }).click();
  const recorder = settingsView.getByRole("button", { name: "展开或收起侧栏快捷键" });
  await expect(recorder.locator("kbd")).toHaveText(["Ctrl", "B"]);
  await recorder.click();
  await expect(recorder).toContainText("按下组合键…");
  await app.keyboard.press("Control+Shift+b");
  await expect(recorder.locator("kbd")).toHaveText(["Ctrl", "Shift", "B"]);
  await settingsView.getByRole("button", { name: "返回工作区" }).click();
  await expect(settingsView).toHaveCount(0);

  await expect(app.locator(".window-menubar [data-sidebar-toggle]")).toHaveAttribute("title", "隐藏侧栏 (Ctrl+Shift+B)");
  await app.keyboard.press("Control+Shift+b");
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "closed");
  await app.keyboard.press("Control+Shift+b");
  await expect(sidebarPanel).toHaveAttribute("data-sidebar-panel-state", "pinned");
});

test("several open panes leave the conversation 360px, and stack when they no longer fit side by side", async ({
  app,
}) => {
  await app.setViewportSize({ width: 1360, height: 860 });
  for (const tab of ["files", "preview", "review"]) {
    await app.locator(`.pid-wb-topbar-controls [data-wb-tab="${tab}"]`).click();
  }

  await app.getByRole("button", { name: "打开工具", exact: true }).click();
  await app.getByRole("button", { name: "平铺已打开的工具", exact: true }).click();
  const workbench = app.getByRole("complementary", { name: "右侧工作台" });
  const grid = workbench.locator(".pid-wb-panes-grid");
  const conversationWidth = async () => (await app.locator(".stage-canvas").boundingBox())?.width ?? 0;
  const paneColumns = async () => {
    const boxes = await Promise.all(
      ["files", "preview", "review"].map((id) => workbench.locator(`[data-pane-id="${id}"]`).boundingBox()),
    );
    return new Set(boxes.map((box) => Math.round(box?.x ?? -1))).size;
  };
  await expect(grid).toHaveAttribute("data-has-horizontal-split", "true");
  await expect.poll(conversationWidth).toBeGreaterThanOrEqual(359);
  expect(await paneColumns()).toBe(2);

  // Too narrow for two columns beside a 360px conversation.
  await app.setViewportSize({ width: 1000, height: 860 });
  await expect(grid).toHaveAttribute("data-has-horizontal-split", "false");
  await expect.poll(conversationWidth).toBeGreaterThanOrEqual(359);
  expect(await paneColumns()).toBe(1);

  // The saved layout comes back with the room.
  await app.setViewportSize({ width: 1360, height: 860 });
  await expect(grid).toHaveAttribute("data-has-horizontal-split", "true");
});

test("right workbench prioritizes top-and-bottom stacking and supports pointer dragging into side-by-side or vertical splits", async ({
  app,
}) => {
  await app.setViewportSize({ width: 1360, height: 860 });

  // 1. Open Files then Browser Preview -> defaults to top-and-bottom (Files on top, Preview on bottom).
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="files"]').click();
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="preview"]').click();

  await app.getByRole("button", { name: "打开工具", exact: true }).click();
  await app.getByRole("button", { name: "平铺已打开的工具", exact: true }).click();
  const workbench = app.getByRole("complementary", { name: "右侧工作台" });
  const filesPane = workbench.locator('[data-pane-id="files"]');
  const previewPane = workbench.locator('[data-pane-id="preview"]');
  await expect(filesPane).toBeVisible();
  await expect(previewPane).toBeVisible();

  const filesVertBox = await filesPane.boundingBox();
  const previewVertBox = await previewPane.boundingBox();
  expect(filesVertBox).not.toBeNull();
  expect(previewVertBox).not.toBeNull();
  if (!filesVertBox || !previewVertBox) throw new Error("Missing pane bounding boxes");
  expect(Math.abs(filesVertBox.x - previewVertBox.x)).toBeLessThanOrEqual(3);
  expect(filesVertBox.y + filesVertBox.height).toBeLessThanOrEqual(previewVertBox.y + 3);

  // 2. Pointer-drag Files header onto the right edge of Browser Preview -> arranges side-by-side (Preview left, Files right).
  const switcher = filesPane.locator(".pid-wb-pane-switcher-btn");
  const switcherMenu = filesPane.getByRole("menu", { name: "切换右侧面板" });
  const grabFilesHeader = async () => {
    const header = await filesPane.locator(".pid-wb-pane-header").boundingBox();
    const title = await filesPane.locator(".pid-wb-pane-title-anchor").boundingBox();
    if (!header || !title) throw new Error("Missing files header bounding box");
    await app.mouse.move(title.x + title.width + 6, header.y + header.height / 2);
    await app.mouse.down();
  };
  await grabFilesHeader();
  await app.mouse.move(previewVertBox.x + previewVertBox.width - 18, previewVertBox.y + previewVertBox.height / 2, {
    steps: 10,
  });
  await expect(previewPane.locator(".pid-wb-drop-indicator.zone-right")).toBeVisible();
  await app.mouse.up();

  const filesHorizBox = await filesPane.boundingBox();
  const previewHorizBox = await previewPane.boundingBox();
  expect(filesHorizBox).not.toBeNull();
  expect(previewHorizBox).not.toBeNull();
  if (!filesHorizBox || !previewHorizBox) throw new Error("Missing horizontal pane bounding boxes");
  expect(Math.abs(filesHorizBox.y - previewHorizBox.y)).toBeLessThanOrEqual(3);
  expect(previewHorizBox.x + previewHorizBox.width).toBeLessThanOrEqual(filesHorizBox.x + 3);

  // 3. Drag Files by its title onto the top edge of Browser Preview -> returns to top-and-bottom (Files on top).
  const titleBox = await switcher.boundingBox();
  if (!titleBox) throw new Error("Missing files title bounding box");
  await app.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);
  await app.mouse.down();
  await app.mouse.move(previewHorizBox.x + previewHorizBox.width / 2, previewHorizBox.y + 18, { steps: 10 });
  await expect(previewPane.locator(".pid-wb-drop-indicator.zone-top")).toBeVisible();
  await app.mouse.up();

  const filesFinalBox = await filesPane.boundingBox();
  const previewFinalBox = await previewPane.boundingBox();
  expect(filesFinalBox).not.toBeNull();
  expect(previewFinalBox).not.toBeNull();
  if (!filesFinalBox || !previewFinalBox) throw new Error("Missing final vertical pane boxes");
  expect(Math.abs(filesFinalBox.x - previewFinalBox.x)).toBeLessThanOrEqual(3);
  expect(filesFinalBox.y + filesFinalBox.height).toBeLessThanOrEqual(previewFinalBox.y + 3);

  // 4. A drag that ends back on the title does not open the switcher; a plain click does.
  await expect(switcherMenu).toBeHidden();
  const restingBox = await switcher.boundingBox();
  if (!restingBox) throw new Error("Missing files title bounding box");
  const centerX = restingBox.x + restingBox.width / 2;
  const centerY = restingBox.y + restingBox.height / 2;
  await app.mouse.move(centerX, centerY);
  await app.mouse.down();
  await app.mouse.move(centerX + 20, centerY, { steps: 4 });
  await app.mouse.move(centerX, centerY, { steps: 4 });
  await app.mouse.up();
  await expect(switcherMenu).toBeHidden();
  await switcher.click();
  await expect(switcherMenu).toBeVisible();
});
