import { test, composer, expect, textReply } from "./fixtures.ts";
import { E2E_MODEL } from "../packages/host/test/e2e-host.ts";

test("首页快捷指令保留草稿，重复点选不叠加，也不直接发送", async ({ app, harness }) => {
  const input = composer(app);
  await input.fill("优先看前端");
  const start = app.getByRole("button", { name: "梳理项目架构" });
  await start.click();
  await expect(input).toHaveValue(/^优先看前端\n梳理当前项目/);
  const draft = await input.inputValue();
  await start.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(draft);
  expect(harness.provider.requests).toHaveLength(0);
});

test("小窗口项目选择器保留完整路径，支持键盘和中文输入", async ({ app, harness }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  const trigger = app.locator(".chip-project");
  await trigger.click();
  const search = app.getByRole("combobox", { name: "搜索项目" });
  await expect(search).toBeFocused();
  await expect(app.getByRole("option", { selected: true })).toHaveAttribute("title", harness.workspace);
  await expect(app.locator(".qj-project-picker")).toBeInViewport({ ratio: 0.99 });
  await search.fill("完全不匹配");
  await expect(app.getByText("没有匹配的项目", { exact: false })).toBeVisible();
  await search.fill("pid-e2e");
  await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(search).toBeVisible();
  await search.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(search).toBeHidden();
  await expect(trigger).toHaveAttribute("title", harness.workspace);
});

test("首次打开终端才加载 xterm，Agent 首页无需 Live2D 和 ZIP 引擎", async ({ app }) => {
  const scripts = () => app.evaluate(() => performance.getEntriesByType("resource")
    .map(entry => new URL(entry.name).pathname).filter(path => path.endsWith(".js")));
  await expect(app.getByRole("button", { name: "梳理项目架构" })).toBeVisible();
  expect((await scripts()).some(path => /\/(xterm|live2dStageRuntime|pixiCspRuntime|jszip)[.-]/i.test(path))).toBe(false);
  await app.getByRole("button", { name: "集成终端", exact: true }).click();
  await expect(app.getByText("当前环境未检测到可用的本地 PTY Shell。")).toBeVisible();
  expect((await scripts()).some(path => path.includes("/xterm-"))).toBe(true);
});

test("筛选、复制和运行任务时保留原任务，副本由用户主动启用", async ({ app, harness }) => {
  harness.host.host.ctx.schedule.save({
    name: "每日检查", prompt: "列出本地环境问题", cwd: harness.workspace,
    frequency: "daily", hour: 8, minute: 30, permissionMode: "read-only", model: E2E_MODEL, enabled: true,
  });
  await app.getByRole("button", { name: "定时任务" }).click();
  const view = app.locator(".scheduled-tasks-page");
  const rows = view.locator(".scheduled-task-row");
  await expect(rows).toHaveCount(1);
  await view.getByTitle("复制为新任务").click();
  const editor = app.getByRole("dialog", { name: "新建计划任务" });
  await expect(editor.getByLabel("名称")).toHaveValue("每日检查（副本）");
  await expect(editor.getByRole("checkbox")).not.toBeChecked();
  await editor.getByRole("button", { name: "保存任务" }).click();
  await expect(rows).toHaveCount(2);
  await view.getByRole("button", { name: "已停用" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("（副本）");
  const search = view.getByRole("searchbox");
  await search.fill("没有这个项目");
  await view.getByRole("button", { name: "清除筛选" }).click();
  await expect(rows).toHaveCount(2);
  await search.fill("本地环境");
  await expect(rows).toHaveCount(2);
  await view.getByRole("button", { name: "已启用" }).click();
  harness.provider.push(textReply("报告已完成"));
  await view.getByRole("button", { name: "立即运行" }).click();
  await expect(view.locator(".scheduled-run-detail")).toContainText("报告已完成");
  await view.getByRole("checkbox", { name: "只看异常" }).check();
  await expect(view.locator(".scheduled-run-row")).toHaveCount(0);
  await expect(view.getByText("最近没有失败、超时或中断的记录")).toBeVisible();
  expect(harness.host.host.ctx.schedule.list().filter(task => task.enabled)).toHaveLength(1);
});
