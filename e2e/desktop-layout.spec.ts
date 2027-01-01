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
