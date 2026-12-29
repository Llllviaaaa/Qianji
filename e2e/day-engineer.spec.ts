import { answer, composer, expect, send, settled, test, textReply, userBubble } from "./fixtures.ts";

test("工程师停止长任务后能找到尚未处理的追问，再决定是否继续发送", async ({ app, harness }) => {
  let resume = () => {};
  const wait = new Promise<void>((resolve) => { resume = resolve; });
  const followUps = ["列出相关改动的测试范围", "再检查缓存失效风险"];
  const draft = "先暂停评审，等我确认分支";
  const capture = (name: string) => app.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled" });
  harness.provider.push(
    async function* (_request, signal) {
      signal.addEventListener("abort", resume, { once: true });
      yield { type: "text-delta", index: 0, text: "正在核对登录流程。" };
      await wait;
    },
    textReply("收到，等待确认。"),
    textReply("测试范围包括登录和退出。"),
    textReply("缓存可能跨账号复用。"),
  );
  try {
    await send(app, "评审登录模块的重构方案");
    await expect(answer(app, "正在核对登录流程。")).toBeVisible();
    await app.getByRole("button", { name: /^运行中发送/ }).click();
    await app.getByRole("menuitemradio", { name: /排队到下一轮/ }).click();
    for (const question of followUps) {
      await composer(app).fill(question);
      await app.locator(".send-button").click();
      await expect(composer(app)).toHaveValue("");
    }
    expect(harness.provider.requests).toHaveLength(1);
    await composer(app).fill(draft);
    await capture("engineer-queued");
    await app.getByRole("button", { name: "停止", exact: true }).click();
    await settled(app);
    await expect(composer(app)).toHaveValue(draft);
    await capture("engineer-stopped");
    await app.getByRole("button", { name: "新会话", exact: true }).click();
    await expect(app.getByRole("list", { name: "待发送的追问" })).toHaveCount(0);
    await app.locator(".thread-row", { hasText: "评审登录模块的重构方案" }).click();
    await expect(composer(app)).toHaveValue(draft);
    await expect(app.getByText("已暂停", { exact: true })).toHaveCount(2, { timeout: 5000 });
    expect.soft(harness.provider.requests.length).toBe(1);
    for (const question of followUps) {
      await expect.soft(app.getByText(question, { exact: true })).toBeVisible({ timeout: 1000 });
    }
    await app.locator(".send-button").click();
    await expect(answer(app, "收到，等待确认。")).toBeVisible();
    await settled(app);
    await expect(userBubble(app, draft)).toHaveCount(1);
    // Observe the next turn boundary. A cancelled queue must not drain on an unrelated turn.
    await answer(app, "缓存可能跨账号复用。").waitFor({ timeout: 2200 }).catch(() => {});
    await test.info().attach("submitted-turns", {
      body: JSON.stringify(harness.provider.requests.map((req) => req.messages.at(-1))),
      contentType: "application/json",
    });
    await capture("engineer-after-send");
    expect(harness.provider.requests).toHaveLength(2);
    const pending = app.getByRole("list", { name: "待发送的追问" });
    await expect(pending.getByText("已暂停")).toHaveCount(2);
    await composer(app).fill("留给明天的草稿");
    await pending.getByRole("listitem").filter({ hasText: followUps[0] }).getByRole("button", { name: "发送" }).click();
    await expect(answer(app, "测试范围包括登录和退出。")).toBeVisible();
    await settled(app);
    await expect(pending.getByText(followUps[1])).toBeVisible();
    await expect(composer(app)).toHaveValue("留给明天的草稿");
    await pending.getByRole("button", { name: "移除追问" }).click();
    await expect(pending).toHaveCount(0);
    expect(harness.provider.requests).toHaveLength(3);
  } finally {
    resume();
  }
});

test("切换任务再回来仍能管理运行中的追问，只发送保留下来的一条", async ({ app, harness }) => {
  let resume = () => {};
  const wait = new Promise<void>((resolve) => { resume = resolve; });
  const pending = app.getByRole("list", { name: "待发送的追问" });
  harness.provider.push(
    async function* (_request, signal) {
      signal.addEventListener("abort", resume, { once: true });
      yield { type: "text-delta", index: 0, text: "正在核对交接清单" };
      await wait;
      yield* textReply("清单已核对");
    },
    textReply("会议定在三点"),
    textReply("已整理待办"),
  );
  try {
    await send(app, "检查早班交接");
    await expect(answer(app, "正在核对交接清单")).toBeVisible();
    await app.getByRole("button", { name: /^运行中发送/ }).click();
    await app.getByRole("menuitemradio", { name: /排队到下一轮/ }).click();
    for (const text of ["列出内部细节", "只给我待办清单"]) {
      await composer(app).fill(text);
      await app.locator(".send-button").click();
      await expect(pending.getByText(text)).toBeVisible();
    }
    await app.getByRole("button", { name: "新会话", exact: true }).click();
    await expect(pending).toHaveCount(0);
    await send(app, "确认会议时间");
    await expect(answer(app, "会议定在三点")).toBeVisible();
    await settled(app);
    await app.locator(".thread-row", { hasText: "检查早班交接" }).click();
    await expect(pending.getByText("排队中")).toHaveCount(2, { timeout: 5000 });
    await pending.getByRole("listitem").filter({ hasText: "内部细节" }).getByRole("button", { name: "移除追问" }).click();
    await expect(pending.getByRole("listitem")).toHaveCount(1);
    resume();
    await expect(answer(app, "已整理待办")).toBeVisible();
    await settled(app);
    await expect(pending).toHaveCount(0);
    expect(harness.provider.requests).toHaveLength(3);
    expect(JSON.stringify(harness.provider.requests[2].messages.at(-1))).toContain("只给我待办清单");
  } finally {
    resume();
  }
});
