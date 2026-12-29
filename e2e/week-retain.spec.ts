import { join } from "node:path";
import type { Page } from "@playwright/test";
import { answer, composer, expect, type Harness, send, settled, test, textReply, userBubble } from "./fixtures.ts";

const keep = (page: Page) => page.getByRole("button", { name: "留到下次", exact: true });
const forget = (page: Page) => page.getByRole("button", { name: "取消本机保留", exact: true });
const attachment = (page: Page) => page.getByRole("button", { name: "移除附件 notes.txt" });

async function reopen(page: Page, harness: Harness) {
  const context = page.context();
  const url = page.url();
  await page.close();
  await harness.restart();
  const next = await context.newPage();
  await next.goto(url);
  await expect(composer(next)).toBeEnabled();
  return next;
}

async function resume(page: Page, title: string, reply: string) {
  await page.locator(".sidebar-scroll .thread-row", { hasText: title }).click();
  await expect(answer(page, reply)).toBeVisible();
}

test("only explicitly retained text returns after closing the window, until retention is cancelled", async ({ app, harness }) => {
  const draft = "按渠道拆分回款，列出未确认项";
  harness.provider.push(textReply("已核对回款"));
  await send(app, "核对华东回款");
  await expect(answer(app, "已核对回款")).toBeVisible();
  await settled(app);
  await app.evaluate(path => { Object.assign(window, { __E2E_OPEN_PATH__: path }); }, join(harness.workspace, "notes.txt"));
  await app.getByRole("button", { name: "添加附件与切换模式" }).click();
  await app.getByRole("menuitem", { name: /文件或图片/ }).click();
  await expect(attachment(app)).toBeVisible();
  await composer(app).fill(draft);
  await keep(app).click();
  await expect(forget(app)).toBeVisible();

  await app.getByRole("button", { name: "新会话", exact: true }).click();
  harness.provider.push(textReply("已估算支出"));
  await send(app, "估算华南支出");
  await expect(answer(app, "已估算支出")).toBeVisible();
  await settled(app);
  await composer(app).fill("临时核算，不留到明天");
  await expect(keep(app)).toBeVisible();

  const tuesday = await reopen(app, harness);
  await resume(tuesday, "估算华南支出", "已估算支出");
  await expect(composer(tuesday)).toHaveValue("");
  await resume(tuesday, "核对华东回款", "已核对回款");
  await expect(composer(tuesday)).toHaveValue(draft);
  await expect(attachment(tuesday)).toHaveCount(0);
  await expect(forget(tuesday)).toBeVisible();
  await tuesday.screenshot({ path: test.info().outputPath("analyst-retained.png"), animations: "disabled" });
  await forget(tuesday).click();
  await expect(keep(tuesday)).toBeVisible();
  await expect(composer(tuesday)).toHaveValue(draft);

  const wednesday = await reopen(tuesday, harness);
  await resume(wednesday, "核对华东回款", "已核对回款");
  await expect(composer(wednesday)).toHaveValue("");
  expect(harness.provider.requests).toHaveLength(2);
});

test("a retained follow-up is sent once and never restored after successful delivery", async ({ app, harness }) => {
  const draft = "再按地区排序";
  harness.provider.push(textReply("已汇总"));
  await send(app, "汇总本周收入");
  await expect(answer(app, "已汇总")).toBeVisible();
  await settled(app);
  await composer(app).fill(draft);
  await keep(app).click();
  await expect(forget(app)).toBeVisible();
  harness.provider.push(textReply("已排序"));
  await app.getByTitle("发送").click();
  await expect(answer(app, "已排序")).toBeVisible();
  await settled(app);

  const next = await reopen(app, harness);
  await resume(next, "汇总本周收入", "已排序");
  await expect(composer(next)).toHaveValue("");
  await expect(userBubble(next, draft)).toHaveCount(1);
  expect(harness.provider.requests).toHaveLength(2);
});

test("an expired draft does not come back on the eighth day", async ({ app, harness }) => {
  harness.provider.push(textReply("已整理库存"));
  await send(app, "准备库存周报");
  await expect(answer(app, "已整理库存")).toBeVisible();
  await settled(app);
  await composer(app).fill("下周复核库存");
  await keep(app).click();
  await expect(forget(app)).toBeVisible();
  const url = app.url();
  const context = app.context();
  await app.close();
  const next = await context.newPage();
  await next.clock.setFixedTime(Date.now() + 7 * 86_400_000);
  await next.goto(url);
  await expect(composer(next)).toBeEnabled();
  await resume(next, "准备库存周报", "已整理库存");
  await expect(composer(next)).toHaveValue("");
  expect(await next.evaluate(() => Object.keys(localStorage).some(key => key.startsWith("qianji:kept-draft:")))).toBe(false);
  expect(harness.provider.requests).toHaveLength(1);
});
