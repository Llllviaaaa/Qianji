import { answer, composer, expect, send, settled, test, textReply } from "./fixtures.ts";

const phrase = "请保留原意，删掉套话，用简短的中文改写。";

for (const accept of [false, true]) {
  test("编辑跨三个月重复同一要求后" + (accept ? "确认保存，并保留草稿" : "忽略本对话的建议"), async ({ app, harness }) => {
    await app.setViewportSize({ width: 800, height: 600 });
    const toggle = app.getByRole("button", { name: "常用写法", exact: true });
    const hint = app.getByTitle("这条要求已用过多次，可存为常用写法");
    const records = () => app.evaluate(() => Object.entries(localStorage)
      .filter(([key]) => key.startsWith("qianji:project-phrases:v1:")).map(([, value]) => value));
    const start = Date.now();
    for (const day of [1, 31, 61, 90]) {
      await app.clock.setFixedTime(start + (day - 1) * 86_400_000);
      const reply = "已完成第 " + day + " 天改写";
      harness.provider.push(textReply(reply));
      await send(app, phrase);
      await expect(answer(app, reply)).toBeVisible();
      await settled(app);
      if (day !== 61) {
        await expect(hint).toHaveCount(0);
        continue;
      }
      await expect(hint).toBeVisible();
      await expect(app.locator(".qj-phrase-panel")).toHaveCount(0);
      const draft = "本期采访稿保留两段原话。";
      await composer(app).fill(draft);
      await toggle.click();
      await expect(app.locator(".qj-phrase-suggestion")).toContainText(phrase);
      await expect(app.getByRole("button", { name: "存为常用写法", exact: true })).toBeInViewport();
      expect(await records()).toEqual([]);
      if (accept) await app.screenshot({ path: test.info().outputPath("quarter-editor.png"), animations: "disabled" });
      await app.getByRole("button", { name: accept ? "存为常用写法" : "本对话不再提示", exact: true }).click();
      await expect(hint).toHaveCount(0);
      await expect(composer(app)).toHaveValue(draft);
      await app.keyboard.press("Escape");
      expect(harness.provider.requests).toHaveLength(3);
    }
    expect(await records()).toEqual(accept ? [JSON.stringify([phrase])] : []);
    expect(harness.provider.requests).toHaveLength(4);
  });
}
