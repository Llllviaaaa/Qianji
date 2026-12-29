import { existsSync } from "node:fs";
import { join } from "node:path";
import { errorReply } from "@qianji/testkit";
import { answer, composer, expect, send, settled, test, textReply, toolReply } from "./fixtures.ts";

test("产品经理能从首页回到较旧的待确认和失败任务，打开提醒不代替本人作决定", async ({ app, harness }) => {
  const fresh = app.getByRole("button", { name: "新会话", exact: true });
  const home = app.locator(".qj-home-guide");
  const waiting = home.getByRole("button", { name: /待确认.*保存换班规则/ });
  const failed = home.getByRole("button", { name: /任务失败.*复核异常工时/ });
  const more = home.getByRole("button", { name: "另有 1 项需关注" });
  const file = join(harness.workspace, "rules.txt");
  let release = () => {};
  const wait = new Promise<void>(resolve => { release = resolve; });
  harness.provider.push(
    async function* (_request, signal) {
      signal.addEventListener("abort", release, { once: true });
      await wait;
      yield* toolReply([{ id: "rules", name: "write", args: { path: "rules.txt", content: "草案" } }]);
    },
    async function* (_request, signal) {
      signal.addEventListener("abort", release, { once: true });
      await wait;
      yield* errorReply({ kind: "auth", message: "内部模拟错误", status: 401, retryable: false });
    },
    textReply("已整理季度目标。"),
    textReply("已取消写入。"),
  );
  try {
    await send(app, "保存换班规则");
    await expect.poll(() => harness.provider.requests.length).toBe(1);
    await fresh.click();
    await send(app, "复核异常工时");
    await expect.poll(() => harness.provider.requests.length).toBe(2);
    await fresh.click();
    await expect(home).toBeVisible();
    release();
    await expect(waiting).toBeVisible();
    await expect(more).toBeVisible();
    await send(app, "整理季度目标");
    await expect(answer(app, "已整理季度目标。")).toBeVisible();
    await settled(app);
    await fresh.click();
    await app.setViewportSize({ width: 800, height: 600 });
    await expect(home.locator(".qj-home-resume").first()).toContainText("保存换班规则");
    await expect(waiting).toBeInViewport({ ratio: 1 });
    await expect(home.getByTestId("home-resume")).toContainText("整理季度目标");
    await more.press("Enter");
    await expect(failed).toBeVisible();
    await expect(home.locator(".qj-home-resume")).toHaveCount(3);
    await expect(home).not.toContainText(/内部模拟错误|HTTP 401/);
    await app.screenshot({ path: test.info().outputPath("quarter-attention.png"), animations: "disabled" });
    await failed.press("Escape");
    await expect(more).toBeFocused();
    await expect(failed).toHaveCount(0);
    await waiting.click();
    await expect(app.locator("[data-permission-dialog]")).toBeVisible();
    expect(harness.provider.requests).toHaveLength(3);
    expect(existsSync(file)).toBe(false);
    await app.getByRole("button", { name: "拒绝", exact: true }).click();
    await expect(answer(app, "已取消写入。")).toBeVisible();
    await settled(app);
    await fresh.click();
    await expect(failed).toBeVisible();
    await expect(waiting).toHaveCount(0);
    await failed.click();
    await expect(app.getByText("认证失败", { exact: true })).toBeVisible();
    await fresh.click();
    await expect(composer(app)).toBeVisible();
    await expect(home.getByTestId("home-resume")).toBeVisible();
    await expect(failed).toHaveCount(0);
    expect(harness.provider.requests).toHaveLength(4);
    expect(existsSync(file)).toBe(false);
  } finally {
    release();
  }
});
