import { expect, test, textReply } from "./fixtures.ts";

test("a channel keeps its group, color and instructions, and they survive a reload", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1360, height: 850 });
  const goBot = () => app.locator('#mode-pill [data-mode-tab="bot"]').click();
  const channels = app.getByTestId("bot-channels");
  const row = channels.getByTestId("bot-channel-row");
  const openRowMenu = async () => {
    await row.hover();
    await row.getByRole("button", { name: /^更多频道操作/ }).click();
  };
  await goBot();

  await channels.getByRole("button", { name: "新建频道或分组" }).click();
  await app.getByRole("menuitem", { name: "新建分组" }).click();
  await app.getByRole("textbox", { name: "分组名称" }).fill("千机开发");
  await app.getByRole("button", { name: "创建", exact: true }).click();
  await expect(channels.getByRole("region", { name: "千机开发" })).toBeVisible();

  await channels.getByRole("button", { name: "新建频道或分组" }).click();
  await app.getByRole("menuitem", { name: "新建频道" }).click();
  await app.getByRole("textbox", { name: "频道名称" }).fill("插件 打包");
  await app.getByRole("button", { name: "创建", exact: true }).click();
  await expect(row).toContainText("插件-打包");

  await openRowMenu();
  await app.getByRole("menuitemcheckbox", { name: "千机开发" }).click();
  await expect(channels.getByRole("region", { name: "千机开发" }).getByTestId("bot-channel-row")).toHaveCount(1);
  await openRowMenu();
  await app.getByRole("button", { name: "绿色" }).click();
  await expect(row.locator('.qj-chan-icon[data-color="green"]')).toBeVisible();
  await openRowMenu();
  await app.getByRole("menuitem", { name: "频道说明" }).click();
  await app.getByRole("textbox", { name: "频道说明" }).fill("改任何文件前先问我");
  await app.getByRole("button", { name: "保存", exact: true }).click();

  harness.provider.push(textReply("好的"));
  const composer = app.locator("#muse-msg-input");
  await composer.fill("看一下进展");
  await composer.press("Enter");
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("好的");

  await app.reload();
  await goBot();
  await expect(row.locator('.qj-chan-icon[data-color="green"]')).toBeVisible();
  await openRowMenu();
  await app.getByRole("menuitem", { name: "频道说明" }).click();
  await expect(app.getByRole("textbox", { name: "频道说明" })).toHaveValue("改任何文件前先问我");
  await app.getByRole("button", { name: "取消", exact: true }).click();

  const group = channels.getByRole("region", { name: "千机开发" });
  await group.getByRole("button", { name: /^千机开发/ }).click();
  await expect(row).toHaveCount(0);
  await group.getByRole("button", { name: /^千机开发/ }).click();
  await group.getByRole("button", { name: "更多分组操作 千机开发" }).click();
  await app.getByRole("menuitem", { name: "删除分组 千机开发" }).click();
  await app.getByRole("menuitem", { name: "确认删除分组 千机开发" }).click();
  await expect(group).toHaveCount(0);
  await expect(row).toContainText("插件-打包");
});
