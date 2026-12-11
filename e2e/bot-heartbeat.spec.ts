import { expect, test } from "./fixtures.ts";

test("pausing the Bot Heartbeat is saved by the Host and survives a reload", async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.locator('#mode-pill [data-mode-tab="bot"]').click();

  const heartbeat = app.getByTitle("查看 Heartbeat 详情与运行记录");
  await expect(heartbeat).not.toContainText("已暂停");
  await heartbeat.click();
  await app.getByRole("button", { name: "暂停巡检" }).click();
  // The switch updates before the Host answers; the button label has to still read "resume" afterwards.
  await expect(app.getByRole("button", { name: "暂停巡检" })).toHaveCount(0);

  await app.reload();
  await app.locator('#mode-pill [data-mode-tab="bot"]').click();
  await expect(app.getByTitle("查看 Heartbeat 详情与运行记录")).toContainText("已暂停");
});
