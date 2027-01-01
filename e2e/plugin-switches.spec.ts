import { expect, test } from "./fixtures.ts";

test("Agent plugin switches preview dependent suspension, respect cancel and restore pending services", async ({ app }) => {
  await app.getByRole("button", { name: "扩展插件", exact: true }).click();
  await app.getByRole("navigation", { name: "插件中心" }).getByRole("button", { name: "已安装", exact: true }).click();
  await app.getByPlaceholder("按名称或功能搜索插件").fill("swarm");
  const swarm = app.locator('article[data-plugin-id="swarm"]');
  const rpc = app.locator('article[data-plugin-id="swarm-rpc"]');
  const plan = app.getByRole("dialog", { name: "确认插件变更" });
  await expect(rpc).toContainText("运行中");
  await swarm.getByRole("switch").click();
  await expect(plan).toContainText("swarm-rpc");
  await expect(plan).toContainText("保留开关和配置");
  await plan.getByRole("button", { name: "取消" }).click();
  await expect(swarm).toHaveAttribute("data-enabled", "true");
  await swarm.getByRole("switch").click();
  await plan.getByRole("button", { name: "确认变更" }).click();
  await expect(swarm).toContainText("已停用");
  await expect(rpc).toContainText("待就绪");
  await expect(rpc).toHaveAttribute("data-enabled", "true");
  await rpc.getByRole("button", { name: "检查依赖" }).click();
  await expect(plan).toContainText("同时变更");
  await plan.getByRole("button", { name: "确认变更" }).click();
  await expect(swarm).toContainText("运行中");
  await expect(rpc).toContainText("运行中");
});
