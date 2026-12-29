import { join } from "node:path";
import { answer, composer, expect, settled, test, textReply, userRow } from "./fixtures.ts";

test("文案编辑跨七天复用第一天的要求，保留每次草稿和全部回复", async ({ app, harness }) => {
  test.setTimeout(100_000);
  const prompt = "为读书会写两句开场白，语气自然。";
  const headline = "周一主题是春日。";
  const days = ["周二", "周三", "周四", "周五", "周六", "周日"];
  const input = composer(app);
  const first = userRow(app, headline);
  const reuse = first.getByRole("button", { name: "复用提示", exact: true });
  const capture = (name: string) => app.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled" });
  harness.provider.push(textReply("周一版已整理。"), ...days.map((day) => textReply(day + "版已整理。")));
  await app.evaluate(path => {
    (window as Window & { __E2E_OPEN_PATH__?: string }).__E2E_OPEN_PATH__ = path;
  }, join(harness.workspace, "notes.txt"));
  await app.getByRole("button", { name: "选文件做总结" }).click();
  await expect(app.getByRole("button", { name: "移除附件 notes.txt" })).toBeVisible();
  const original = headline + "\n" + prompt;
  await input.fill(original);
  await input.press("Enter");
  await expect(answer(app, "周一版已整理。")).toBeVisible();
  await settled(app);
  await expect(first.getByText("notes.txt")).toBeVisible();
  for (const [i, day] of days.entries()) {
    const note = i % 2 === 0 ? "今天还要提醒大家带书。" : "";
    if (note) await input.fill(note);
    if (i === 0 || i === 4) {
      await app.getByRole("button", { name: "新会话", exact: true }).click();
      await harness.restart();
      await app.reload();
      await app.locator(".thread-row", { hasText: headline }).click();
    }
    await expect(input).toHaveValue(note);
    await first.hover();
    if (i === 0) await capture("writer-options");
    await expect(reuse).toBeVisible({ timeout: 3000 });
    await reuse.click();
    const expected = note ? note + "\n\n" + original : original;
    await expect(input).toHaveValue(expected);
    await expect(input).toBeFocused();
    await expect(app.getByRole("button", { name: "移除附件 notes.txt" })).toHaveCount(0);
    if (i === 0) {
      await expect(app.getByText(/原附件需重新添加/)).toBeVisible();
      await capture("writer-reused");
      await first.hover();
      await reuse.click();
      await expect(input).toHaveValue(expected);
    }
    expect(harness.provider.requests).toHaveLength(i + 1);
    await input.fill(expected.replace(headline, day + "主题是旅行。"));
    await input.press("Enter");
    await expect(answer(app, day + "版已整理。")).toBeVisible();
    await settled(app);
    expect(JSON.stringify(harness.provider.requests.at(-1)?.messages.at(-1))).not.toContain("notes.txt");
    await expect(app.locator(".dshc-user-row")).toHaveCount(i + 2);
  }
  expect(harness.provider.requests).toHaveLength(7);
  await expect(app.locator(".dshc-answer")).toHaveCount(7);
  await capture("writer-week");
});
