import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// Compare CSS-pixel edges with the desktop and compact design boards. Glyph rasters depend on the OS.
async function checkBox(node: Locator, x: number, y: number, width: number, height: number) {
  await expect(node).toBeVisible();
  await expect.poll(async () => {
    const box = await node.boundingBox();
    if (!box) return Infinity;
    return Math.max(Math.abs(box.x - x), Math.abs(box.y - y), Math.abs(box.width - width), Math.abs(box.height - height));
  }, { message: `${node} at (${x}, ${y}), ${width} × ${height}` }).toBeLessThanOrEqual(1);
}

test("desktop and compact workspaces keep their composer, tabs and controls on the reference grid", async ({ app }) => {
  const files = app.locator('.pid-wb-topbar-controls [data-wb-tab="files"]');
  const pane = app.locator(".pid-right-workbench:visible");
  const home = app.locator(".main-stage .composer-card").first();
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.evaluate(() => document.fonts.ready);
  await checkBox(app.locator(".pid-sidebar-compose"), 14, 60, 226, 38);
  await checkBox(app.locator(".sidebar-search-row"), 14, 109, 226, 34);
  await checkBox(app.locator(".qj-roster-toggle"), 14, 144, 226, 34);
  await checkBox(app.locator('[data-entry="page:plugins"]'), 14, 214, 226, 34);
  await checkBox(app.locator(".notification-button"), 14, 805, 226, 34);
  await checkBox(app.locator(".footer-account"), 14, 845, 226, 37);
  await checkBox(files, 983, 10, 64, 32);
  await checkBox(home, 466, 375, 762, 150);
  await files.click();
  await checkBox(pane, 844, 52, 596, 848);
  await checkBox(pane.locator(".qj-workbench-tabs"), 845, 52, 595, 44);
  await checkBox(pane.locator(".pid-wb-file-tree-rail:visible"), 845, 96, 202, 804);
  await checkBox(files, 983, 10, 64, 32);
  await files.click();
  await app.setViewportSize({ width: 1024, height: 720 });
  await checkBox(app.locator(".footer-account"), 12, 668, 178, 36);
  await checkBox(home, 284, 287, 658, 150);
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="preview"]').click();
  await checkBox(pane, 428, 52, 596, 668);
  await checkBox(pane.locator(".qj-workbench-tabs"), 429, 52, 595, 44);
  await app.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
  await checkBox(home, 284, 287, 658, 150);
});

test("expanded folders keep full file labels after selecting a file and expose its action by keyboard", async ({ app }) => {
  await app.evaluate(async () => {
    const { __TAURI_INTERNALS__: tauri } = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> };
    };
    await tauri.invoke("write_workspace_file", {
      path: "src/components/EmptyAlbum.tsx", content: "export const EmptyAlbum = () => null;",
    });
  });
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.locator('.pid-wb-topbar-controls [data-wb-tab="files"]').click();
  const tree = app.locator(".pid-wb-file-tree-rail:visible");
  const entry = (name: string) => tree.locator(".pid-wb-tree-main").filter({
    has: app.getByText(name, { exact: true }),
  });
  await entry("src").click();
  await entry("components").click();
  const file = entry("EmptyAlbum.tsx");
  await file.click();
  await expect(app.locator(".pid-wb-code-main .cm-content")).toContainText("EmptyAlbum");
  const row = tree.locator(".pid-wb-tree-row.active");
  const action = row.getByRole("button", { name: "附加到主对话" });
  await file.hover();
  await expect(action).toHaveCSS("opacity", "1");
  await app.mouse.move(5, 5);
  await expect(action).toHaveCSS("pointer-events", "none");
  const label = file.locator(".pid-wb-tree-name");
  expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect((await row.boundingBox())?.height).toBe(30);
  await file.focus();
  await app.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await expect(action).toHaveCSS("opacity", "1");
  await app.keyboard.press("Enter");
  await expect(app.getByRole("button", { name: "移除附件 EmptyAlbum.tsx", exact: true })).toBeVisible();
});

test("settings and plugin directory keep their columns and expose all headings", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.getByRole("button", { name: "设置", exact: true }).click();
  const rail = app.locator(".settings-navigation");
  const header = app.locator(".settings-stage-header-inner");
  await checkBox(rail, 0, 0, 254, 900);
  await checkBox(header, 444, 64, 806, 42);
  const last = rail.getByRole("button", { name: "高级功能", exact: true });
  await checkBox(rail.locator(".settings-nav-filter-wrap"), 15, 65, 224, 35);
  await checkBox(last, 12, 739, 230, 35);
  await rail.getByRole("button", { name: "插件", exact: true }).click();
  await checkBox(app.locator(".plugins-search-box:visible").first(), 406, 201, 735, 38);
  await rail.getByRole("button", { name: "通用", exact: true }).click();
  await app.setViewportSize({ width: 1024, height: 720 });
  await checkBox(rail, 0, 0, 205, 720);
  await checkBox(header, 259, 47, 712, 38);
  await checkBox(rail.locator(".settings-nav-filter-wrap"), 15, 53, 175, 35);
  await checkBox(last, 12, 606, 181, 29);
});
