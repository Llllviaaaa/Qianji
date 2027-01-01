import { readFile } from "node:fs/promises";
import { answer, expect, send, settled, test, textReply, toolReply } from "./fixtures.ts";

test("selects two crops across captures, sends only selected pixels and saves a verified offline comparison", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1500, height: 990 });
  await app.route("https://preview.invalid/**", route => route.fulfill({ body: "Preview" }));
  const shots = await app.evaluate(() => ["#d3e3fd", "#ecb481"].map(color => {
    const image = document.createElement("canvas");
    image.width = 400;
    image.height = 180;
    const pen = image.getContext("2d");
    if (!pen) throw new Error("Canvas unavailable");
    pen.fillStyle = color;
    pen.fillRect(0, 0, 400, 180);
    return image.toDataURL("image/png").split(",")[1];
  }));
  const url = "https://preview.invalid/cart?token=secret-value#drawer";
  let pass = 0;
  harness.host.host.ctx.tools.register({
    name: "browser_preview_fixture", description: "Return a synthetic screenshot", readOnly: true,
    parameters: { type: "object", properties: {} },
    async execute() {
      return { content: [
        { type: "text", text: "Screenshot captured.\nURL: " + url + "\nTitle: 验收页面" },
        { type: "image", mimeType: "image/png", data: shots[pass++] },
      ] };
    },
  });
  const capture = (id: string) => toolReply([{ id, name: "browser_preview_fixture", args: {} }]);
  harness.provider.push(capture("c1"), textReply("已截图"), capture("c2"), textReply("已复测"), textReply("已收到批注"));
  await send(app, "显示测试页");
  await expect(answer(app, "已截图")).toBeVisible();
  await settled(app);
  const toggle = app.locator('button[data-plugin-topbar="web-preview"]');
  if (!(await toggle.getAttribute("aria-pressed") === "true")) await toggle.click();
  const review = app.getByRole("region", { name: "网页截图验收" });
  const button = (name: string) => review.getByRole("button", { name, exact: true });
  const image = review.getByAltText("Agent 浏览器截图");
  const add = async (text: string) => {
    await expect(image).toHaveAttribute("data-selectable", "true");
    await image.scrollIntoViewIfNeeded();
    const rect = await image.boundingBox();
    if (!rect) throw new Error("Missing screenshot");
    await app.mouse.move(rect.x + rect.width * .2, rect.y + rect.height * .2);
    await app.mouse.down();
    await app.mouse.move(rect.x + rect.width * .7, rect.y + rect.height * .7, { steps: 4 });
    await app.mouse.up();
    await review.getByLabel("选区批注").fill(text);
    await button("加入清单").click();
  };
  await add("遮挡文字");
  await expect(review.getByLabel("勾选第 1 条")).toBeChecked();
  expect(harness.provider.requests.length).toBe(2);
  await button("同址复测").click();
  await expect(answer(app, "已复测")).toBeVisible();
  await settled(app);
  await button("保存复测").click();
  await button("已通过").click();
  await add("第二张图的批注");
  await toggle.click();
  await expect(review).toHaveCount(0);
  await toggle.click();
  await expect(review.getByLabel("勾选第 2 条")).toBeChecked();
  await review.getByLabel("勾选第 2 条").uncheck();
  const download = app.waitForEvent("download");
  await button("导出 HTML").click();
  const report = await readFile(await (await download).path(), "utf8");
  expect(report.match(/<img /g)).toHaveLength(2);
  expect(report).toContain("人工确认通过 1 项");
  expect(report).not.toMatch(/secret-value|第二张图的批注|<script/);
  await button("发送所选 (1)").click();
  await expect(answer(app, "已收到批注")).toBeVisible();
  await settled(app);
  const message = harness.provider.requests.at(-1)?.messages.at(-1);
  expect(message?.role).toBe("user");
  const payload = JSON.stringify(message);
  expect(payload).toContain("遮挡文字");
  expect(payload).not.toMatch(/secret-value|第二张图的批注/);
  for (const shot of shots) expect(payload).not.toContain(shot);
  expect(payload).toContain("image/png");
  await expect(review.getByLabel("勾选第 1 条")).not.toBeChecked();
  // Unloading the client from another window leaves the original viewer intact.
  const manager = await app.context().newPage();
  try {
    await manager.goto(app.url());
    await manager.getByRole("button", { name: "扩展插件", exact: true }).click();
    await manager.getByRole("navigation", { name: "插件中心" }).getByRole("button", { name: "已安装", exact: true }).click();
    await manager.getByPlaceholder("按名称或功能搜索插件").fill("preview-notes");
    const card = manager.locator('article[data-plugin-id="preview-notes"]');
    const toggleNotes = async (enabled: boolean) => {
      await card.getByRole("switch").click();
      await expect(card).toHaveAttribute("data-enabled", String(enabled));
    };
    await toggleNotes(false);
    await expect(review).toHaveCount(0);
    await expect(app.locator(".pid-wb-browser-snapshot")).toContainText("验收页面");
    await toggleNotes(true);
    await expect(image).toBeVisible();
    await expect(review.getByLabel("勾选第 1 条")).toHaveCount(0);
  } finally {
    await manager.close();
  }
});
