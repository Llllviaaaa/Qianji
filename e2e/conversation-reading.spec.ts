import { answer, composer, expect, send, settled, test, textReply, userRow } from "./fixtures.ts";

test("reading earlier text during a stream pauses following until explicitly resumed", async ({ app, harness }) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  harness.provider.push(async function* (_request, signal) {
    signal.addEventListener("abort", release, { once: true });
    yield { type: "text-delta", index: 0, text: "第一部分\n\n" + "这是一段足够长的回答。\n\n".repeat(40) };
    await gate;
    yield { type: "text-delta", index: 0, text: "继续补充。\n\n".repeat(40) + "回答结束" };
    yield { type: "finish", reason: "stop" };
  }, textReply("新问题的回答"));
  const scroller = app.locator(".core-conversation-stage .conversation-scroll");
  const gap = () => scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  try {
    await send(app, "生成一段长文");
    await expect(answer(app, "第一部分")).toBeVisible();
    await expect.poll(gap).toBeLessThanOrEqual(3);
    await scroller.evaluate((el) => { el.scrollTop = 0; });
    await expect(app.getByRole("button", { name: "最新回复", exact: true })).toBeInViewport();
  } finally {
    release();
  }
  await expect(answer(app, "回答结束")).toBeVisible();
  await settled(app);
  await expect(userRow(app, "生成一段长文")).toBeInViewport();
  await app.getByRole("button", { name: "回到底部", exact: true }).click();
  await expect.poll(gap).toBeLessThanOrEqual(3);
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  await expect(userRow(app, "生成一段长文")).toBeInViewport();
  await send(app, "继续");
  await expect(answer(app, "新问题的回答")).toBeInViewport();
  await expect.poll(gap).toBeLessThanOrEqual(3);
});

test("a late scroll event after a reflow keeps the latest reply in view until the reader scrolls up", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  harness.provider.push(textReply("这是会随着工作区宽度改变而换行的一段项目记录。".repeat(150)));
  await send(app, "生成工作记录");
  await expect(answer(app, "这是会随着工作区宽度改变")).toBeVisible();
  await settled(app);
  const scroller = app.locator(".core-conversation-stage .conversation-scroll");
  const gap = () => scroller.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(gap).toBeLessThanOrEqual(3);
  await scroller.evaluate(el => {
    // Queue a native bottom scroll, then grow by one more line before delivery.
    const content = el.querySelector<HTMLElement>(".conversation");
    if (!content) throw new Error("Missing transcript");
    const pad = parseFloat(getComputedStyle(content).paddingBottom);
    content.style.paddingBottom = `${pad + 22}px`;
    el.scrollTop = el.scrollHeight;
    content.style.paddingBottom = `${pad + 44}px`;
  });
  await expect.poll(gap, { timeout: 3500 }).toBeLessThanOrEqual(3);
  const files = app.locator('.pid-wb-topbar-controls [data-wb-tab="files"]');
  await files.click();
  await expect(app.getByRole("complementary", { name: "右侧工作台" })).toBeVisible();
  await expect.poll(gap).toBeLessThanOrEqual(3);
  await scroller.evaluate(el => { el.scrollTop = 0; });
  const back = app.getByRole("button", { name: "回到底部", exact: true });
  await expect(back).toBeInViewport();
  await files.click();
  await expect(userRow(app, "生成工作记录")).toBeInViewport();
  await expect(back).toBeInViewport();
  await back.click();
  await expect.poll(gap).toBeLessThanOrEqual(3);
});

test("a paged thread keeps absolute turn numbers and can jump to a question from the keyboard", async ({ app, harness }) => {
  const model = { provider: "scripted", model: "m" };
  const session = harness.host.host.ctx.sessions.create({ cwd: harness.workspace, model });
  for (let i = 1; i <= 88; i++) {
    session.append("user", { content: [{ type: "text", text: `索引检查第${i}次` }] });
    session.append("assistant", {
      content: [{ type: "text", text: `答复第${i}次` }],
      model,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      stop: "stop",
    });
  }
  await session.flush();
  await app.reload();
  await app.emulateMedia({ reducedMotion: "reduce" });
  await app.locator(".thread-row", { hasText: "索引检查" }).first().click();
  const firstPage = userRow(app, "索引检查第9次");
  await expect(firstPage).toHaveCount(1);
  await expect(userRow(app, "索引检查第1次")).toHaveCount(0);
  const rail = app.getByRole("button", { name: /查看对话轮次/ });
  await expect(rail).toBeInViewport();
  await rail.focus();
  await rail.press("Enter");
  const field = app.getByRole("searchbox", { name: "查找已加载的提问" });
  await expect(field).toBeFocused();
  await field.fill("找不到的文本");
  await expect(app.getByText("没有匹配的提问")).toBeVisible();
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(rail).toBeFocused();
  await rail.press("Enter");
  await field.fill("第9次");
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(app.getByRole("button", { name: /跳到第 9 轮/ })).toBeInViewport();
  await expect(app.locator(".dsh-claude-turn-nav-text mark")).toHaveText("第9次");
  await field.press("Enter");
  await expect(firstPage).toBeInViewport();
  await expect(rail).toHaveAccessibleName(/当前第 9 轮/);
  await rail.press("Alt+ArrowDown");
  await expect(rail).toHaveAccessibleName(/当前第 10 轮/);
  await app.locator(".conversation-scroll").evaluate((el) => { el.scrollTop = 0; });
  await app.getByRole("button", { name: /更早的 8 轮/ }).click();
  await expect(userRow(app, "索引检查第1次")).toHaveCount(1);
  await expect(firstPage).toBeInViewport();
});

test("find a question outside the last 80 turns without losing an unsent follow-up", async ({ app, harness }) => {
  const model = { provider: "scripted", model: "m" };
  const session = harness.host.host.ctx.sessions.create({ cwd: harness.workspace, model });
  for (let i = 1; i <= 88; i++) {
    const text = i === 1 ? "本周交付清单" : i === 3 ? "请核对开票金额" : `补充交付记录 ${i}`;
    session.append("user", { content: [{ type: "text", text }] });
    session.append("assistant", {
      content: [{ type: "text", text: `已归档第 ${i} 条记录` }], model,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, stop: "stop",
    });
  }
  await session.flush();
  await app.reload();
  await app.emulateMedia({ reducedMotion: "reduce" });
  await app.locator(".thread-row", { hasText: "本周交付清单" }).first().click();
  const rail = app.getByRole("button", { name: /查看对话轮次/ });
  await expect(rail).toBeVisible();
  await composer(app).fill("等核对完成再发给会计");
  const old = userRow(app, "请核对开票金额");
  await expect(old).toHaveCount(0);
  await rail.press("Enter");
  const field = app.getByRole("searchbox", { name: "查找已加载的提问" });
  await field.fill("开票金额");
  await expect(app.getByText(/没有匹配的提问/)).toBeVisible();
  await app.screenshot({ path: test.info().outputPath("older-search.png") });
  const earlier = app.getByRole("button", { name: "继续查找更早的 8 轮" });
  await expect(earlier).toBeInViewport({ timeout: 2500 });
  await field.press("Tab");
  await expect(earlier).toBeFocused();
  await earlier.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("开票金额");
  await expect(app.getByRole("button", { name: /跳到第 3 轮/ })).toBeInViewport();
  await app.screenshot({ path: test.info().outputPath("older-match.png") });
  await field.press("Enter");
  await expect(old).toBeInViewport();
  await expect(composer(app)).toHaveValue("等核对完成再发给会计");
  expect(harness.provider.requests).toHaveLength(0);
});

test("expanding a collapsed prompt keeps its beginning in view", async ({ app, harness }) => {
  harness.provider.push(textReply("已收到"));
  await send(app, "请检查下面的记录。\n" + "需要检查的文本。\n".repeat(65));
  await expect(answer(app, "已收到")).toBeVisible();
  await settled(app);
  await app.locator(".dshc-bubble-expand").click();
  await expect(app.locator(".dshc-bubble.is-expanded")).toBeVisible();
  await expect(app.getByRole("button", { name: "回到底部", exact: true })).toBeInViewport({ timeout: 4000 });
  await expect.poll(() => app.locator(".conversation-scroll").evaluate((el) => el.scrollTop)).toBeLessThan(30);
});
