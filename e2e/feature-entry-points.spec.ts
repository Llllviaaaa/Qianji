import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { answer, composer, expect, openHubPlugin, send, settled, test, textReply, toolReply, userRow } from "./fixtures.ts";

async function smallWindow(app: Page) {
  await app.setViewportSize({ width: 800, height: 600 });
  await app.getByRole("button", { name: "设置", exact: true }).click();
  await app.locator(".settings-navigation").getByRole("button", { name: "外观", exact: true }).click();
  await app.getByRole("button", { name: "界面缩放" }).click();
  await app.getByRole("option", { name: "125%" }).click();
  await expect.poll(() => app.evaluate(() => document.documentElement.style.getPropertyValue("--ui-scale"))).toBe("1.25");
  await app.getByRole("button", { name: "返回工作区" }).click();
}

async function inFront(panel: Locator) {
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth
      && [0.12, 0.5, 0.9].every(x => [0.09, 0.52, 0.9].every(y =>
        el.contains(document.elementFromPoint(box.left + box.width * x, box.top + box.height * y))));
  })).toBe(true);
}

async function save(panel: Locator) {
  await panel.getByRole("button", { name: "保存更改" }).click();
  await expect(panel.getByRole("status")).toContainText("设置已保存");
}

test("home customization stays discoverable when all shortcuts have been hidden", async ({ app, harness }) => {
  await app.getByRole("button", { name: "自定义首页快捷指令" }).click();
  const panel = app.locator('[data-feature-id="quick-prompts"]');
  const optional = panel.getByRole("switch", { name: "排查潜在缺陷" });
  await expect(optional).toHaveAttribute("aria-checked", "false");
  await optional.click();
  for (const name of ["梳理项目结构", "排查潜在缺陷", "审查未提交的更改"]) {
    await panel.getByRole("switch", { name }).click();
  }
  await save(panel);
  const back = app.getByRole("button", { name: "返回工作区" });
  await back.click();
  await expect(app.getByRole("button", { name: "梳理项目结构" })).toHaveCount(0);
  await app.getByRole("button", { name: "添加快捷指令" }).click();
  await panel.getByRole("button", { name: "新建指令" }).click();
  await panel.getByLabel("自定义按钮名称").fill("列待办");
  await panel.getByLabel("指令内容", { exact: true }).fill("列出今天需要跟进的事");
  await panel.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expect(panel.getByRole("dialog")).toHaveCount(0);
  await back.click();
  await app.getByRole("button", { name: "列待办", exact: true }).click();
  await expect(composer(app)).toHaveValue("列出今天需要跟进的事");
  expect(harness.provider.requests).toHaveLength(0);
});

test("usage stays in front at 125%, previews currency temporarily and links to persistent preferences", async ({ app, harness }) => {
  await app.evaluate(() => localStorage.setItem("qianji-plugin:session-usage:currency", "USD"));
  await app.reload();
  await smallWindow(app);
  const ring = app.locator("[data-session-usage-ring]");
  const usage = app.locator("[data-session-usage-popover]");
  await composer(app).fill("留着这段话");
  await ring.click();
  await inFront(usage);
  await usage.getByRole("button", { name: /临时查看美元/ }).click();
  await expect(usage).toContainText("费用 · 美元");
  await app.keyboard.press("Escape");
  await expect(usage).toHaveCount(0);
  await expect(ring).toBeFocused();
  await ring.press("Enter");
  await expect(usage).toContainText("费用 · 人民币");
  await usage.getByRole("button", { name: "费用设置" }).click();
  await expect(usage).toHaveCount(0);
  const panel = app.locator('[data-feature-id="session-usage"]');
  await panel.getByRole("combobox", { name: "显示币种" }).selectOption({ label: "美元 (USD)" });
  await save(panel);
  await app.getByRole("button", { name: "返回工作区" }).click();
  await expect(composer(app)).toHaveValue("留着这段话");
  expect(harness.provider.requests).toHaveLength(0);
  await ring.hover();
  await expect(usage).toContainText("费用 · 美元");
  await usage.getByRole("button", { name: /临时查看人民币/ }).hover();
  await expect(usage).toBeVisible();
  await app.keyboard.press("Control+,");
  await expect(app.locator(".settings-navigation")).toBeVisible();
  await expect(usage).toHaveCount(0);
  await app.getByRole("button", { name: "返回工作区" }).click();
  harness.provider.push(textReply("已保留。"));
  await send(app, "留着这段话");
  await expect(answer(app, "已保留。")).toBeVisible();
  await settled(app);
  await ring.click();
  await inFront(usage);
  await expect(usage).toContainText("费用 · 美元");
  await usage.getByRole("button", { name: "费用设置" }).click();
  await expect(panel.getByRole("combobox", { name: "显示币种" }).locator("option:checked")).toHaveText("美元 (USD)");
});

test("rewind respects Cancel, Close, settings and protected drafts with the undo notice off", async ({ app, harness }) => {
  await app.evaluate(() => localStorage.setItem("qianji-plugin:smart-rewind:instant-when-clean", "true"));
  await app.reload();
  await smallWindow(app);
  harness.provider.push(textReply("还没回退。"), textReply("这是第二轮。"));
  await send(app, "先写一份大纲");
  await expect(answer(app, "还没回退。")).toBeVisible();
  await settled(app);
  const request = "再列出要点";
  await send(app, request);
  await expect(answer(app, "这是第二轮。")).toBeVisible();
  await settled(app);
  const draft = "保留未发送的想法";
  await composer(app).fill(draft);
  const row = userRow(app, request);
  const sheet = app.locator("[data-smart-rewind-dialog]");
  const open = async () => {
    await row.hover();
    await row.getByRole("button", { name: "回退消息和改动" }).click();
    await expect(sheet.getByRole("button", { name: "回退并放回输入框" })).toBeEnabled();
  };
  await open();
  const close = sheet.getByRole("button", { name: "关闭检查点回退窗口" });
  const confirm = sheet.getByRole("button", { name: "回退并放回输入框" });
  await inFront(sheet);
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await app.keyboard.press("Shift+Tab");
  await expect(confirm).toBeFocused();
  await app.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await app.keyboard.press("Enter");
  await expect(sheet).toHaveCount(0);
  await expect(composer(app)).toHaveValue(draft);
  await open();
  await sheet.getByRole("button", { name: "切换其他轮次" }).press("Enter");
  await sheet.getByRole("tab").first().press("Enter");
  await expect(sheet).toContainText("先写一份大纲");
  await expect(confirm).toBeEnabled();
  await sheet.getByRole("button", { name: "取消" }).press("Enter");
  await expect(sheet).toHaveCount(0);
  await expect(answer(app, "这是第二轮。")).toBeVisible();
  await expect(composer(app)).toHaveValue(draft);
  await open();
  await app.keyboard.press("Control+,");
  await expect(sheet).toHaveCount(0);
  await app.getByRole("button", { name: "返回工作区" }).click();
  await open();
  await sheet.getByRole("button", { name: "回退选项" }).press("Enter");
  await expect(sheet).toHaveCount(0);
  const panel = app.locator('[data-feature-id="smart-rewind"]');
  await expect(panel.getByRole("switch", { name: "没有文件改动时直接回退" })).not.toBeChecked();
  await panel.getByRole("switch", { name: "显示撤销提示" }).click();
  await save(panel);
  await app.getByRole("button", { name: "返回工作区" }).click();
  await expect(composer(app)).toHaveValue(draft);
  await open();
  await confirm.click();
  const banner = app.locator("[data-smart-rewind-banner]");
  await expect(composer(app)).toHaveValue(request);
  await expect(banner.getByRole("button", { name: "撤销回退" })).toHaveCount(0);
  await banner.getByRole("button", { name: "恢复原草稿" }).click();
  await expect(composer(app)).toHaveValue(draft);
  expect(harness.provider.requests).toHaveLength(2);
});

test("a real file change offers three modes, selecting one leaves files and messages intact until confirmed", async ({ app, harness }) => {
  const cwd = harness.workspace;
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8", windowsHide: true });
  git("init", "-q");
  git("add", "--", "notes.txt");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
  const file = join(cwd, "notes.txt");
  writeFileSync(file, "before\n");
  harness.provider.push(
    toolReply([{ id: "read-first", name: "read", args: { path: "notes.txt" } }]),
    toolReply([{ id: "write-next", name: "write", args: { path: "notes.txt", content: "after\n" } }]),
    textReply("已更新文件。"),
  );
  await send(app, "更新这份文档");
  await app.getByRole("button", { name: "允许一次" }).click();
  await expect(answer(app, "已更新文件。")).toBeVisible();
  await settled(app);
  const row = userRow(app, "更新这份文档");
  await row.hover();
  await row.getByRole("button", { name: "回退消息和改动" }).click();
  const sheet = app.locator("[data-smart-rewind-dialog]");
  const options = sheet.getByRole("radio");
  await expect(options).toHaveCount(3);
  await expect(options.first()).toContainText("回退对话与代码改动");
  await options.first().focus();
  await app.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toBeFocused();
  await expect(options.nth(1)).toBeChecked();
  await app.keyboard.press("Enter");
  await expect(sheet).toBeVisible();
  await app.keyboard.press("3");
  await expect(options.last()).toBeChecked();
  await expect(options.last()).toBeFocused();
  await sheet.getByRole("button", { name: "取消" }).press("Enter");
  await expect(sheet).toHaveCount(0);
  expect(readFileSync(file, "utf8")).toBe("after\n");
  await expect(answer(app, "已更新文件。")).toBeVisible();
});

async function disableFeature(app: Page, term: string, id: string) {
  await app.getByRole("button", { name: "设置", exact: true }).click();
  const search = app.getByRole("searchbox", { name: "搜索设置" });
  await search.fill(term);
  await search.press("Enter");
  const feature = app.locator('[data-feature-id="' + id + '"]');
  await expect(feature).toBeVisible();
  const toggle = app.getByRole("switch", { name: "启用" + term, exact: true });
  await expect(toggle).toBeChecked();
  await toggle.click();
  const confirmation = app.getByRole("dialog", { name: "确认插件变更" }).getByRole("button", { name: "确认变更" });
  await expect(confirmation.or(app.locator(".qj-feature-enable [aria-checked=false]"))).toBeVisible();
  if (await confirmation.isVisible()) await confirmation.click();
  await expect(toggle).not.toBeChecked();
  await app.getByRole("button", { name: "返回工作区" }).click();
  return toggle;
}

for (const [tool, term, id] of [
  ["深度审查", "代码审查", "code-review"],
  ["开发工作流", "子智能体", "subagents"],
] as const) {
  test(tool + " links an unavailable dependency to its own settings without starting work", async ({ app, harness }) => {
    const toggle = await disableFeature(app, term, id);
    harness.provider.push(textReply("先核对设置。"));
    await send(app, "准备检查项目");
    await expect(answer(app, "先核对设置。")).toBeVisible();
    await settled(app);
    await openHubPlugin(app, tool);
    const panel = app.getByRole("region", { name: tool, exact: true });
    const input = panel.getByLabel(tool === "深度审查" ? "仅审某个文件" : "任务目标");
    await input.fill("notes.txt");
    await panel.getByRole("button", { name: "查看" + term + "设置" }).click();
    await expect(toggle).not.toBeChecked();
    await app.getByRole("button", { name: "返回工作区" }).click();
    await expect(input).toHaveValue("notes.txt");
    expect(harness.provider.requests).toHaveLength(1);
  });
}

test("the unavailable snapshot notice opens its switch without rewinding the conversation", async ({ app, harness }) => {
  const toggle = await disableFeature(app, "代码快照", "checkpoints");
  harness.provider.push(textReply("我先等你确认。"));
  await send(app, "列出检查步骤");
  await expect(answer(app, "我先等你确认。")).toBeVisible();
  await settled(app);
  const row = userRow(app, "列出检查步骤");
  await row.hover();
  await row.getByRole("button", { name: "回退消息和改动" }).click();
  const sheet = app.locator("[data-smart-rewind-dialog]");
  await sheet.getByRole("button", { name: "查看代码快照" }).click();
  await expect(toggle).not.toBeChecked();
  await app.getByRole("button", { name: "返回工作区" }).click();
  await expect(answer(app, "我先等你确认。")).toBeVisible();
});

test("instant rewind never silently discards an unprotected draft", async ({ app, harness }) => {
  await app.getByRole("button", { name: "设置", exact: true }).click();
  const search = app.getByRole("searchbox", { name: "搜索设置" });
  await search.fill("撤销与回退");
  await search.press("Enter");
  const panel = app.locator('[data-feature-id="smart-rewind"]');
  await panel.getByRole("switch", { name: "没有文件改动时直接回退" }).click();
  await panel.getByRole("switch", { name: "保留未发送的草稿" }).click();
  await save(panel);
  await app.getByRole("button", { name: "返回工作区" }).click();
  harness.provider.push(textReply("好的。"), textReply("已经列好。"));
  await send(app, "开始准备");
  await expect(answer(app, "好的。")).toBeVisible();
  await settled(app);
  await send(app, "整理清单");
  await expect(answer(app, "已经列好。")).toBeVisible();
  await settled(app);
  const row = userRow(app, "整理清单");
  const rewind = row.getByRole("button", { name: "回退消息和改动" });
  const sheet = app.locator("[data-smart-rewind-dialog]");
  await composer(app).fill("正在编写");
  await row.hover();
  await rewind.click();
  await expect(sheet).toContainText("回退会覆盖输入框里的草稿和附件");
  await app.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(composer(app)).toHaveValue("正在编写");
  await expect(rewind).toBeFocused();
  await composer(app).fill("");
  await row.hover();
  await rewind.click();
  await expect(composer(app)).toHaveValue("整理清单");
  await expect(sheet).toHaveCount(0);
});
