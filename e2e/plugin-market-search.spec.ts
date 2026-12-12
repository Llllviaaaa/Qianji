import { existsSync } from "node:fs";
import { join } from "node:path";
import { answer, expect, send, settled, test, textReply, toolReply } from "./fixtures.ts";

test("offline slash search navigates to the exact listing and never installs", async ({ app, harness }, info) => {
  await send(app, "/find-plugin 帮我把重复的行删掉");
  const card = app.getByRole("region", { name: "对话插件推荐" });
  await expect(card).toContainText("去重");
  await app.screenshot({ path: info.outputPath("chat-offline.png") });
  await card.getByRole("button", { name: "打开文本工坊的市场详情" }).click();
  const details = app.getByRole("dialog", { name: "文本工坊" });
  await expect(details.getByRole("button", { name: "信任并安装" })).toBeVisible();
  await app.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(0);
  expect(existsSync(join(harness.dataDir, "plugins", "text-workshop"))).toBe(false);
});

test("Agent plugin tool returns clickable catalog results outside the collapsed process", async ({ app, harness }) => {
  harness.provider.push(
    toolReply([{ id: "plugin-request", name: "find_plugin", args: { query: "随手记下项目的待办" } }]),
    textReply("可以用便笺板。"),
  );
  await send(app, "推荐一个能随手记下项目待办的插件");
  await expect(answer(app, "可以用便笺板。")).toBeVisible();
  await settled(app);
  expect(harness.provider.requests[0].tools?.some(tool => tool.name === "find_plugin")).toBe(true);
  await app.getByRole("button", { name: "打开便笺板的市场详情" }).click();
  await expect(app.getByRole("dialog", { name: "便笺板" })).toBeVisible();
  expect(existsSync(join(harness.dataDir, "plugins", "quick-notes"))).toBe(false);
});

test("market matching is local by default and model ranking rejects hallucinations", async ({ app, harness }, info) => {
  await app.getByRole("button", { name: "扩展插件", exact: true }).click();
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await app.getByLabel("搜索插件市场").fill("帮我把重复的行删掉");
  await app.getByRole("button", { name: "AI 找插件" }).click();
  const panel = app.getByRole("region", { name: "AI 找插件" });
  await expect(panel).toContainText("文本工坊");
  await app.screenshot({ path: info.outputPath("market-search.png") });
  expect(harness.provider.requests).toHaveLength(0);
  harness.provider.push(textReply("[99999]"), textReply("[1]"));
  await panel.getByRole("button", { name: "用模型增强" }).click();
  await expect(panel.getByRole("alert")).toContainText("已保留本地结果");
  await expect(panel).toContainText("文本工坊");
  await panel.getByRole("button", { name: "用模型增强" }).click();
  await expect(panel).toContainText("模型精选");
  expect(harness.provider.requests).toHaveLength(2);
  await panel.getByRole("button", { name: "打开文本工坊的市场详情" }).click();
  await expect(app.getByRole("dialog", { name: "文本工坊" })).toBeVisible();
});

test("favorites affect local recommendations and a late model response cannot replace a new query", async ({ app, harness }) => {
  await app.getByRole("button", { name: "扩展插件", exact: true }).click();
  await app.getByRole("button", { name: "插件市场", exact: true }).click();
  await app.getByRole("button", { name: "收藏 便笺板" }).click();
  await app.getByRole("button", { name: "为我推荐" }).click();
  const saved = app.getByRole("region", { name: "为我推荐" });
  await expect(saved.getByRole("button", { name: "打开便笺板的市场详情" })).toContainText("来自你的收藏");
  expect(harness.provider.requests).toHaveLength(0);
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  harness.provider.push(async function* () {
    await gate;
    yield { type: "text-delta", index: 0, text: "[1]" };
    yield { type: "finish", reason: "stop" };
  });
  try {
    await saved.getByRole("button", { name: "用模型增强" }).click();
    await expect.poll(() => harness.provider.requests.length).toBe(1);
    await app.getByLabel("搜索插件市场").fill("JSON");
    await app.getByRole("button", { name: "AI 找插件" }).click();
  } finally {
    release();
  }
  const current = app.getByRole("region", { name: "AI 找插件" });
  await expect(current).toContainText("文本工坊");
  await expect(current).not.toContainText("便笺板");
  await expect(current).toContainText("本地匹配");
  expect(harness.provider.requests).toHaveLength(1);
});
