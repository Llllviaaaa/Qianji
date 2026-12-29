import { answer, composer, expect, send, settled, test, textReply, userBubble } from "./fixtures.ts";

const review = "周一梳理登录改动";
const questions = ["复核缓存隔离", "记录失败用例\n附上重试步骤", "检查回滚开关"];
const draft = "等周一例会确认再合并";

test.beforeEach(async ({ app, harness }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  for (const task of [review, "周二检查超时", "周三核对权限", "周四准备回归"]) {
    harness.provider.push(textReply("已记录" + task));
    await send(app, task);
    await expect(answer(app, "已记录" + task)).toBeVisible();
    await settled(app);
  }
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  harness.provider.push(async function* (_request, signal) {
    signal.addEventListener("abort", release, { once: true });
    yield { type: "text-delta", index: 0, text: "正在检查本周改动" };
    await gate;
  });
  try {
    await send(app, "周五汇总上线风险");
    await expect(answer(app, "正在检查本周改动")).toBeVisible();
    await app.getByRole("button", { name: /^运行中发送/ }).click();
    await app.getByRole("menuitemradio", { name: /排队到下一轮/ }).click();
    await composer(app).evaluate(input => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File(["fixture"], "internal.png", { type: "image/png" }));
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    });
    await app.getByRole("button", { name: "移除附件 internal.png" }).waitFor();
    await app.locator(".send-button").click();
    const pending = app.getByRole("list", { name: "待发送的追问" });
    await expect(pending).toContainText("internal.png");
    for (const text of questions) {
      await composer(app).fill(text);
      await app.locator(".send-button").click();
      await expect(composer(app)).toHaveValue("");
    }
    await composer(app).fill(draft);
    await expect(composer(app)).toBeInViewport({ ratio: 1 });
    await app.getByRole("button", { name: "停止", exact: true }).click();
    await settled(app);
    await expect(pending.getByText("已暂停")).toHaveCount(4);
    expect(harness.provider.requests).toHaveLength(5);
  } finally {
    release();
  }
});

test("周末回看暂停的追问，切走能找回，重载前能看到清空提醒", async ({ app, harness }) => {
  const pending = app.getByRole("list", { name: "待发送的追问" });
  await app.getByRole("button", { name: "新会话", exact: true }).click();
  await expect(pending).toHaveCount(0);
  await app.locator(".thread-row", { hasText: review }).click();
  await expect(pending.getByText("已暂停")).toHaveCount(4);
  await pending.getByRole("listitem").last().getByRole("button", { name: "发送" }).focus();
  await expect(composer(app)).toBeInViewport({ ratio: 1 });
  await app.screenshot({ path: test.info().outputPath("engineer-week.png"), animations: "disabled" });
  await expect.soft(app.getByText("刷新或退出后，追问会清空")).toBeInViewport({ ratio: 1, timeout: 1500 });
  await app.reload();
  await app.locator(".thread-row", { hasText: review }).click();
  await expect(userBubble(app, "周五汇总上线风险")).toBeVisible();
  await expect(composer(app)).toHaveValue(draft);
  await expect(pending).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(5);
});

test("复制排队文字会跳过附件，剪贴板不可用时保留原始追问和草稿", async ({ app, harness }) => {
  const pending = app.getByRole("list", { name: "待发送的追问" });
  const copy = app.getByRole("button", { name: "复制追问文字", exact: true });
  await app.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async () => { throw new Error("denied"); },
    } });
  });
  await expect(copy).toBeInViewport({ ratio: 1, timeout: 2000 });
  await copy.click();
  await expect(app.getByText("复制失败，请检查剪贴板权限后重试")).toBeVisible();
  await app.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { document.body.dataset.copied = text; },
    } });
  });
  await copy.press("Enter");
  await expect(app.getByText("已复制追问文字，不含附件")).toBeVisible();
  expect(await app.evaluate(() => document.body.dataset.copied)).toBe(questions.join("\n\n"));
  await expect(composer(app)).toHaveValue(draft);
  await expect(pending.getByText("已暂停")).toHaveCount(4);
  for (const text of questions) {
    await pending.getByRole("listitem").filter({ hasText: text }).getByRole("button", { name: "移除追问" }).click();
  }
  await expect(pending).toContainText("internal.png");
  await expect(copy).toBeDisabled();
  expect(harness.provider.requests).toHaveLength(5);
});
