import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

test("market notebook keeps local notes separate by workspace and requires confirmation to delete", async ({ app, harness }) => {
  const openPanel = async (install = false) => {
    await app.getByRole("button", { name: "扩展插件", exact: true }).click();
    await app.getByRole("button", { name: "插件市场", exact: true }).click();
    const item = app.locator('[data-market-id="quick-notes"]');
    if (install) {
      await item.getByRole("button", { name: "安装 便笺板" }).click();
      await app.getByRole("button", { name: "信任并安装" }).click();
    }
    await item.getByRole("button", { name: "打开 便笺板" }).click();
    await expect(app.getByTestId("quick-notes-panel")).toBeVisible();
  };
  const panel = app.getByTestId("quick-notes-panel");
  const body = panel.getByLabel("便笺内容");
  const search = panel.getByLabel("搜索便笺");
  const create = panel.getByRole("button", { name: "新建便笺" });
  const first = new URL(app.url());
  const second = new URL(first);
  const workspace = join(harness.workspace, "other");
  mkdirSync(workspace);
  second.searchParams.set("workspace", workspace);

  await openPanel(true);
  await create.click();
  await body.fill("第一张便笺\n甲项目待办");
  await expect(panel.getByRole("status")).toContainText("已保存");
  await create.click();
  await body.fill("第二张便笺");
  await search.fill("甲项目");
  await expect(panel.getByRole("group", { name: "便笺列表" }).getByRole("button")).toHaveCount(1);
  await panel.getByText("第一张便笺", { exact: true }).click();
  await expect(body).toHaveValue("第一张便笺\n甲项目待办");

  await app.goto(second.toString());
  await openPanel();
  await expect(panel).toContainText("新建一张便笺");
  await create.click();
  await body.fill("乙项目便笺");

  await app.goto(first.toString());
  await openPanel();
  await expect(panel).not.toContainText("乙项目便笺");
  await expect(body).toHaveValue("第二张便笺");
  await panel.getByLabel("删除便笺").click();
  await panel.getByRole("button", { name: "取消" }).click();
  await expect(body).toHaveValue("第二张便笺");
  await panel.getByLabel("删除便笺").click();
  await panel.getByRole("button", { name: "确认删除" }).click();
  await expect(body).toHaveValue("第一张便笺\n甲项目待办");
  await app.reload();
  await openPanel();
  await expect(body).toHaveValue("第一张便笺\n甲项目待办");
});
