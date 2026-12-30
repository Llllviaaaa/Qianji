import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, composer, expect, send, test, textReply } from "./fixtures.ts";

test("saved permissions can be found and revoked individually without clearing other rules", async ({ app, harness }) => {
  const file = join(harness.dataDir, "permission-plugin-rules.json");
  const rule = (id: string, label: string) => ({ id, label, toolPattern: "fixture_" + id, createdAt: Date.now() });
  const first = rule("report", "查看月报");
  const second = rule("notes", "查看笔记");
  await harness.restart(async () => {
    writeFileSync(file, JSON.stringify({ version: 1, rules: [first, second] }));
  });
  await app.reload();
  await expect(composer(app)).toBeEnabled();
  harness.provider.push(textReply("完成核对"));
  await send(app, "核对测试记录");
  await expect(answer(app, "完成核对")).toBeVisible();
  const id = harness.provider.requests[0]?.sessionId;
  const session = id && await harness.host.host.ctx.sessions.get(id);
  if (!session) throw new Error("Missing active test conversation");
  session.append("custom", { ns: "qianji-permission-grants", data: {
    action: "grant", rule: rule("draft", "查看临时草稿"),
  } });
  await session.flush();

  await app.getByRole("button", { name: "设置", exact: true }).click();
  await app.getByRole("button", { name: "查看权限审批" }).click();
  const section = app.getByTestId("permission-grants-settings-section");
  await expect(section).toContainText("查看临时草稿");
  await expect(section).toContainText("查看月报");
  await app.getByTestId("settings-nav-plugins").click();
  await expect(section).toHaveCount(0);
  const search = app.getByRole("searchbox", { name: "搜索设置" });
  await search.fill("查看月报");
  await expect(app.locator(".settings-nav-scroll")).toContainText("没有匹配的设置");
  await search.fill("撤销授权");
  await search.press("Enter");
  await expect(section.getByRole("heading", { name: "已保存的授权" })).toBeFocused();
  await expect(section).toBeInViewport();

  const revoke = section.getByRole("button", { name: "撤销 始终允许 查看月报", exact: true });
  await revoke.click();
  await section.getByRole("button", { name: "取消" }).click();
  expect(JSON.parse(readFileSync(file, "utf8")).rules).toEqual([first, second]);
  await revoke.click();
  await section.getByRole("button", { name: "确认撤销 始终允许 查看月报" }).click();
  await expect(section).not.toContainText("查看月报");
  await expect(section).toContainText("查看笔记");
  await expect(section).toContainText("查看临时草稿");
  expect(JSON.parse(readFileSync(file, "utf8")).rules).toEqual([second]);
  await section.getByRole("button", { name: "撤销 本次对话 查看临时草稿", exact: true }).click();
  await section.getByRole("button", { name: "确认撤销 本次对话 查看临时草稿" }).click();
  await expect(section).not.toContainText("查看临时草稿");
  await section.getByRole("button", { name: "刷新" }).click();
  await expect(section).toContainText("查看笔记");
  expect(JSON.parse(readFileSync(file, "utf8")).rules).toEqual([second]);
});
