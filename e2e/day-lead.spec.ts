import { existsSync } from "node:fs";
import { join } from "node:path";
import { errorReply } from "@qianji/testkit";
import { answer, composer, expect, send, settled, test, textReply, toolReply } from "./fixtures.ts";

function pause() {
  let resume = () => {};
  const wait = new Promise<void>((resolve) => { resume = resolve; });
  return { wait, resume };
}

test("项目经理在同一项目并行跟进风险、成本、会议和审批时能区分后台失败与完成", async ({ app, harness }) => {
  const risks = pause();
  const costs = pause();
  const minutes = pause();
  const row = (name: string) => app.locator(".thread-row", { hasText: name });
  const start = app.getByRole("button", { name: "新会话", exact: true });
  const notice = app.locator(".sidebar-notification-row.unread");
  const bell = app.getByRole("button", { name: "通知", exact: true });
  const capture = (name: string) => app.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled" });
  harness.provider.push(
    async function* (_request, signal) {
      signal.addEventListener("abort", risks.resume, { once: true });
      yield { type: "text-delta", index: 0, text: "正在梳理。" };
      await risks.wait;
      yield* textReply("交付前还有两项风险。");
    },
    async function* (_request, signal) {
      signal.addEventListener("abort", costs.resume, { once: true });
      await costs.wait;
      yield* errorReply({ kind: "auth", message: "模拟鉴权失败", status: 401, retryable: false });
    },
    textReply("下午开会。"),
    async function* (_request, signal) {
      signal.addEventListener("abort", minutes.resume, { once: true });
      await minutes.wait;
      yield* toolReply([{ id: "m1", name: "write", args: { path: "minutes.txt", content: "会议纪要" } }]);
    },
    textReply("已取消写入。"),
  );
  try {
    await send(app, "整理交付风险");
    await expect(app.locator(".dshc-answer[data-streaming]")).toContainText("正在梳理");
    await start.click();
    await send(app, "核算成本");
    await expect.poll(() => harness.provider.requests.length).toBe(2);
    await start.click();
    await send(app, "确认开会时间");
    await expect(answer(app, "下午开会。")).toBeVisible();
    await settled(app);
    await expect(row("交付风险").locator('[data-status="running"]')).toBeVisible();
    await expect(row("核算成本").locator('[data-status="running"]')).toBeVisible();
    await capture("morning-running");
    risks.resume();
    await expect(bell.locator(".notification-dot")).toBeVisible();
    await bell.click();
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("已完成");
    costs.resume();
    await expect(notice).toHaveCount(2);
    await capture("afternoon-results");
    await expect(notice.filter({ hasText: "任务失败" })).toContainText("核算成本", { timeout: 3000 });
    await expect(notice.filter({ hasText: "任务已完成" })).toContainText("整理交付风险");
    await expect(app.locator(".sidebar-notifications")).not.toContainText(/模拟鉴权失败|HTTP 401/);
    await bell.click();
    await expect(row("核算成本")).toContainText("失败");
    await expect(row("交付风险")).toContainText("新回复");
    await capture("afternoon-status");
    await row("核算成本").click();
    await expect(app.getByText("认证失败", { exact: true })).toBeVisible();
    await expect(row("核算成本")).not.toContainText("失败");
    await capture("afternoon-failure");
    await row("交付风险").click();
    await expect(answer(app, "交付前还有两项风险")).toBeVisible();
    await expect(bell.locator(".notification-dot")).toHaveCount(0);
    await expect(row("核算成本")).not.toContainText("失败");
    await start.click();
    await send(app, "保存会议纪要");
    await expect.poll(() => harness.provider.requests.length).toBe(4);
    await row("确认开会时间").click();
    await composer(app).fill("明早先确认交付进度");
    minutes.resume();
    await expect(row("保存会议纪要")).toContainText("待审批");
    await capture("evening-approval");
    await row("保存会议纪要").click();
    await expect(app.locator("[data-permission-dialog]")).toBeVisible();
    await app.getByRole("button", { name: "拒绝", exact: true }).click();
    await expect(answer(app, "已取消写入。")).toBeVisible();
    await settled(app);
    expect(existsSync(join(harness.workspace, "minutes.txt"))).toBe(false);
    await row("确认开会时间").click();
    await expect(composer(app)).toHaveValue("明早先确认交付进度");
  } finally {
    risks.resume();
    costs.resume();
    minutes.resume();
  }
});

test("值班员手动停止生成时，保留已显示的文字且不误报任务完成", async ({ app, harness }) => {
  const partial = pause();
  harness.provider.push(async function* (_request, signal) {
    signal.addEventListener("abort", partial.resume, { once: true });
    yield { type: "text-delta", index: 0, text: "第一批值班记录已核对。" };
    await partial.wait;
  });
  try {
    await send(app, "核对值班记录");
    await expect(app.locator(".dshc-answer[data-streaming]")).toContainText("第一批值班记录");
    // Stop just as the operator leaves the window. Viewed sessions otherwise suppress notices.
    await app.evaluate(() => { Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false }); });
    await app.getByRole("button", { name: "停止", exact: true }).click();
    await settled(app);
    await expect(answer(app, "第一批值班记录")).toBeVisible();
    await app.getByRole("button", { name: "通知", exact: true }).click();
    const notice = app.locator(".sidebar-notification-row");
    await expect(notice).toHaveCount(1);
    await app.screenshot({ path: test.info().outputPath("dispatch-stop.png"), animations: "disabled" });
    await expect(notice).toContainText("任务已停止", { timeout: 3000 });
    await expect(notice).toContainText("核对值班记录");
    await expect(notice).not.toContainText("任务已完成");
  } finally {
    partial.resume();
  }
});
