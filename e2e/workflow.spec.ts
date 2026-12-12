import { readFileSync } from "node:fs";
import { join } from "node:path";
import { answer, expect, openHubPlugin, send, settled, test, textReply, toolReply } from "./fixtures.ts";

test("workflow uses session approvals, allows a retry and independently verifies actual file evidence", async ({ app, harness }) => {
  const failures: unknown[] = [];
  harness.host.host.ctx.on("session/event", (_session, event) => {
    if (event.type === "tool-result" && event.data.isError) failures.push(event.data);
  });
  const read = toolReply([{ id: "read-note", name: "read", args: { path: "notes.txt" } }]);
  const report = (evidence: string) => textReply(JSON.stringify({ ok: true, evidence }));
  harness.provider.push(textReply("项目已打开"), read, report("notes.txt 原内容为 hello"),
    read,
    toolReply([{ id: "write-note", name: "write", args: { path: "notes.txt", content: "done" } }]),
    report("已更新 notes.txt"), read, report("独立确认 notes.txt 内容为 done"));
  await send(app, "打开当前项目");
  await expect(answer(app, "项目已打开")).toBeVisible();
  await settled(app);
  await openHubPlugin(app, "开发工作流");
  const page = app.getByRole("region", { name: "开发工作流" });
  await page.getByRole("combobox").selectOption("change");
  await page.getByLabel("任务目标").fill("调整 notes.txt");
  await page.getByLabel("验收标准").fill("内容为 done");
  await page.getByRole("button", { name: "预览工作流" }).click();
  await expect(page.getByRole("region", { name: "工作流预览" })).toContainText("需另行确认");
  expect(harness.provider.requests).toHaveLength(1);
  await page.getByRole("button", { name: "确认并开始审查" }).click();
  await expect(page).toContainText("notes.txt 原内容为 hello");
  await page.getByRole("button", { name: "确认修改工作区" }).click();
  await page.getByRole("button", { name: "拒绝", exact: true }).click();
  await expect(page).toContainText("修改 · 未通过");
  expect(readFileSync(join(harness.workspace, "notes.txt"), "utf8")).toContain("hello");
  await page.getByRole("button", { name: "确认重试修改" }).click();
  await page.getByRole("button", { name: "允许一次", exact: true }).click();
  await expect(page).toContainText("已更新 notes.txt");
  expect(failures).toEqual([]);
  expect(readFileSync(join(harness.workspace, "notes.txt"), "utf8")).toBe("done");
  await page.getByRole("button", { name: "开始独立复核" }).click();
  await expect(page).toContainText("独立确认 notes.txt 内容为 done");
  await expect(page).toContainText("流程已完成");
  expect(harness.provider.requests).toHaveLength(8);
});

test("workflow templates are reusable across project sessions and preview a selected read-only step before starting", async ({ app, harness }) => {
  harness.provider.push(textReply("已打开第一个会话"), textReply("已打开第二个会话"),
    toolReply([{ id: "template-read", name: "read", args: { path: "notes.txt" } }]),
    textReply(JSON.stringify({ ok: true, evidence: "只读确认 notes.txt 第一行是 hello" })));
  await send(app, "进入项目");
  await expect(answer(app, "已打开第一个会话")).toBeVisible();
  await settled(app);
  await openHubPlugin(app, "开发工作流");
  const page = app.getByRole("region", { name: "开发工作流" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByLabel("步骤组合").selectOption("verify");
  await page.getByLabel("任务目标").fill("核对 notes.txt");
  await page.getByLabel("验收标准").fill("第一行包含 hello");
  await page.getByText("各步关注点（可选）").click();
  await page.getByLabel("独立复核关注点").fill("只读第一行，记录具体内容。");
  await page.getByLabel("模板名称").fill("笔记复核");
  await button("保存为模板").click();
  await expect(button("使用模板 笔记复核")).toBeVisible();
  await page.getByLabel("模板名称").fill("交付复核");
  await button("更新模板").click();
  await expect(button("使用模板 笔记复核")).toHaveCount(0);
  await expect(button("使用模板 交付复核")).toBeVisible();
  await page.getByLabel("模板名称").fill("副本");
  await button("另存为新模板").click();
  await button("删除模板 副本").click();
  await button("取消").click();
  await button("删除模板 副本").click();
  await button("确认删除").click();
  await expect(button("使用模板 副本")).toHaveCount(0);
  expect(harness.provider.requests).toHaveLength(1);
  await button("返回会话").click();
  await app.getByRole("button", { name: "新会话", exact: true }).click();
  await send(app, "另开会话复核");
  await expect(answer(app, "已打开第二个会话")).toBeVisible();
  await settled(app);
  await openHubPlugin(app, "开发工作流");
  await button("使用模板 交付复核").click();
  await expect(page.getByLabel("任务目标")).toHaveValue("核对 notes.txt");
  await button("预览工作流").click();
  const plan = page.getByRole("region", { name: "工作流预览" });
  await expect(plan.getByRole("listitem")).toHaveCount(1);
  await expect(plan).toContainText("只读第一行，记录具体内容。");
  await expect(plan).not.toContainText("允许编辑");
  await button("返回编辑").click();
  await page.getByLabel("任务目标").fill("仅本次复核 notes.txt");
  await button("预览工作流").click();
  await expect(plan).toContainText("仅本次复核 notes.txt");
  expect(harness.provider.requests).toHaveLength(2);
  await button("确认并开始独立复核").click();
  await expect(page).toContainText("只读确认 notes.txt 第一行是 hello");
  await expect(page).toContainText("流程已完成");
  await expect(page.getByRole("article")).toHaveCount(1);
  expect(harness.provider.requests).toHaveLength(4);
  expect(readFileSync(join(harness.workspace, "notes.txt"), "utf8")).toContain("hello");
});
