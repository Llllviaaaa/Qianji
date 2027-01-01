import { dirname, isAbsolute, join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const catalog = process.env.QIANJI_E2E_MARKET_INDEX ?? "";

async function visit(app: Page) {
  await app.getByRole("button", { name: "扩展插件", exact: true }).click();
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await app.getByRole("button", { name: "更多市场操作" }).click();
}

test("favorites survive a reload, and browsing sources is independent of installing", async ({ app }) => {
  await visit(app);
  await app.getByRole("button", { name: "收藏 便笺板", exact: true }).click();
  await app.getByRole("button", { name: "收藏", exact: true }).click();
  await expect(app.locator("[data-market-id]")).toHaveCount(1);
  await app.reload();
  await visit(app);
  await app.getByRole("button", { name: "收藏", exact: true }).click();
  await app.getByRole("button", { name: "取消收藏 便笺板" }).click();
  await expect(app.getByText(/点击插件名称旁/)).toBeVisible();
  await app.getByRole("button", { name: "管理市场来源" }).click();
  const sources = app.getByRole("dialog", { name: "管理市场来源" });
  await expect(sources.getByRole("button", { name: /开发者投稿/ })).toBeVisible();
  await sources.getByRole("button", { name: /仅本地/ }).click();
  await expect(sources).toHaveCount(0);
  await expect(app.locator('[data-market-id="quick-notes"]')).toBeVisible();
});

test("source management rejects a duplicate, remembers the selection and requires confirmation to remove", async ({ app }, info) => {
  test.skip(Boolean(catalog), "Uses the default cache-only Host so custom directories never receive a request");
  await visit(app);
  const open = app.getByRole("button", { name: "管理市场来源" });
  await open.click();
  const dialog = app.getByRole("dialog", { name: "管理市场来源" });
  const input = dialog.getByLabel("目录地址");
  await input.fill("https://github.com/Llllviaaaa/Qianji-Plugins");
  await dialog.getByRole("button", { name: "添加来源" }).click();
  await expect(dialog.getByRole("alert")).toContainText("已经添加");
  await input.fill("https://catalog.example.org/index.json");
  await dialog.getByRole("button", { name: "添加来源" }).click();
  const custom = dialog.getByRole("button", { name: /自定义 · catalog.example.org/ });
  await expect(custom).toHaveAttribute("aria-pressed", "true");
  await app.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toContainText("catalog.example.org");
  await expect(app.locator("[data-market-id]")).toHaveCount(0);
  await app.reload();
  await visit(app);
  await open.click();
  await expect(custom).toHaveAttribute("aria-pressed", "true");
  await app.screenshot({ path: info.outputPath("sources.png") });
  await dialog.getByRole("button", { name: "移除 catalog.example.org" }).click();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(custom).toBeVisible();
  await dialog.getByRole("button", { name: "移除 catalog.example.org" }).click();
  await dialog.getByRole("button", { name: "确认移除" }).click();
  await expect(custom).toHaveCount(0);
  await dialog.getByRole("button", { name: "关闭市场来源" }).click();
  await expect(open).toContainText("全部来源");
  await expect(app.locator('[data-market-id="text-workshop"]')).toBeVisible();
});

// Opt in with the absolute path of a trusted Qianji-Plugins checkout's index.json.
// "online" instead exercises the published directory in an isolated E2E Host.
test.describe("Qianji-Plugins catalog", () => {
  test.skip(!catalog, "Supply the official marketplace fixture to run the catalog smoke test");
  test.beforeEach(async ({ app }) => {
    if (isAbsolute(catalog)) {
      await app.route("https://raw.githubusercontent.com/Llllviaaaa/Qianji-Plugins/main/screenshots/*.png",
        route => route.fulfill({ path: join(dirname(catalog), "screenshots", new URL(route.request().url()).pathname.split("/").pop() ?? "") }));
    }
    await app.setViewportSize({ width: 1430, height: 945 });
    await visit(app);
    await expect(app.locator('[data-market-id="markdown-table"]')).toBeVisible();
  });

  test("real preview, confirmed install, update management and table conversion", async ({ app, harness }, info) => {
    test.setTimeout(105_000);
    const table = app.locator('[data-market-id="markdown-table"]');
    await expect(table.getByRole("button", { name: "安装 表格转换器" })).toBeVisible();
    await expect(table.locator(".plugin-icon-tile svg")).toBeVisible();
    await expect(app.locator("[data-market-id] img")).toHaveCount(0);
    await app.screenshot({ path: info.outputPath("discover.png") });
    await table.getByRole("button", { name: "安装 表格转换器" }).click();
    const dialog = app.getByRole("dialog", { name: "表格转换器" });
    await expect(dialog).toContainText("SHA-256");
    await expect.poll(() => dialog.locator(".market-gallery img").evaluateAll(nodes => nodes.some(n => (n as HTMLImageElement).naturalWidth > 0))).toBe(true);
    await dialog.getByRole("button", { name: "放大预览图 1" }).click();
    await expect(app.getByRole("dialog", { name: "表格转换器大图" })).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await app.screenshot({ path: info.outputPath("detail.png") });
    await dialog.getByRole("button", { name: "信任并安装" }).click();
    await expect(table).toContainText("已安装");
    await app.getByRole("navigation", { name: "浏览市场" }).getByRole("button", { name: "已安装", exact: true }).click();
    await expect(app.locator("[data-market-id]")).toHaveCount(1);
    const manifest = join(harness.dataDir, "plugins", "markdown-table", "package.json");
    const pkg = JSON.parse(readFileSync(manifest, "utf8"));
    writeFileSync(manifest, JSON.stringify({ ...pkg, version: "0.0.1" }));
    await app.getByRole("button", { name: "刷新市场" }).click();
    await expect(table).toContainText("0.0.1 →");
    await app.getByRole("button", { name: /^更新管理/ }).click();
    await table.getByRole("button", { name: "更新 表格转换器" }).click();
    await app.getByRole("button", { name: "信任并更新" }).click();
    await expect(app.getByText("当前来源没有可用更新")).toBeVisible();
    expect(JSON.parse(readFileSync(manifest, "utf8")).version).toBe(pkg.version);
    await app.getByRole("navigation", { name: "浏览市场" }).getByRole("button", { name: "已安装", exact: true }).click();
    await table.getByRole("button", { name: "打开 表格转换器" }).click();
    const panel = app.locator("section.converter");
    await panel.locator("textarea").first().fill("城市,地点\n杭州,孤山");
    await expect(panel.getByRole("cell", { name: "孤山" })).toBeVisible();
  });

  test("browsing keeps local icons when preview images are slow or offline", async ({ app }) => {
    const table = app.locator('[data-market-id="markdown-table"]');
    const thumb = table.locator(".plugin-icon-tile svg");
    await table.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(thumb).toBeInViewport();
    const position = await thumb.boundingBox();
    expect(position).not.toBeNull();
    let release: () => void = () => {};
    const stalled = new Promise<void>(done => { release = done; });
    let started = false;
    await app.route("**/screenshots/*.png", async route => {
      started = true;
      await stalled;
      await route.abort("internetdisconnected");
    });
    try {
      await table.getByRole("button", { name: /查看.*详情/ }).click();
      await expect.poll(() => started).toBe(true);
      await expect(thumb).toBeVisible();
      await expect(app.getByRole("button", { name: "信任并安装" })).toBeEnabled();
    } finally { release(); }
    await expect(app.locator(".market-gallery img")).toHaveCount(0);
    await app.keyboard.press("Escape");
    await expect(thumb).toBeVisible();
    expect(await thumb.boundingBox()).toEqual(position);
  });

  test("themes switch exclusively, survive management, and revert when disabled", async ({ app }, info) => {
    await app.getByRole("navigation", { name: "浏览市场" }).getByRole("button", { name: "主题", exact: true }).click();
    await expect(app.locator("[data-market-id]")).toHaveCount(2);
    const color = () => app.evaluate(() => getComputedStyle(document.body).getPropertyValue("--qj-bg-app").trim());
    const original = await color();
    for (const [name, expected] of [["青瓷", "#f9faf6"], ["夜港", "#111b2a"]]) {
      await app.getByRole("button", { name: "安装 " + name, exact: true }).click();
      await app.getByRole("button", { name: "信任并安装" }).click();
      await expect.poll(color).toBe(expected);
    }
    await expect(app.locator('[data-market-id="theme-porcelain"]')).toContainText("已停用");
    await app.screenshot({ path: info.outputPath("themes.png") });
    await app.setViewportSize({ width: 800, height: 650 });
    const root = app.locator(".plugin-market-catalog");
    expect(await root.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await app.screenshot({ path: info.outputPath("compact.png") });
    await app.getByRole("button", { name: "管理 夜港" }).click();
    await app.locator('article[data-plugin-id="theme-night-harbor"]').getByRole("switch").click();
    await expect.poll(color).toBe(original);
  });
});
