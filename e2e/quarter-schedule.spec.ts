import { composer, expect, test, userRow } from "./fixtures.ts";

test("运营复用第 90 次日报指令，先看草稿，取消后可重新配置并保存停用任务", async ({ app, harness }) => {
  const { sessions, schedule } = harness.host.host.ctx;
  const model = { provider: "scripted", model: "m" };
  const chat = sessions.create({ cwd: harness.workspace, model });
  const prompt = "汇总昨日运营指标\n按渠道列出新增、退订和异常。";
  for (let day = 1; day <= 90; day++) {
    chat.append("user", { content: [{ type: "text", text: prompt }] });
    chat.append("assistant", {
      content: [{ type: "text", text: "第 " + day + " 天的日报已整理。" }], model,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, stop: "stop",
    });
  }
  await chat.flush();
  await app.reload();
  await app.locator(".thread-row", { hasText: "汇总昨日运营指标" }).first().click();
  const row = userRow(app, "汇总昨日运营指标").last();
  const editor = app.getByRole("dialog", { name: "新建计划任务" });
  const open = async () => {
    await row.hover();
    await row.getByRole("button", { name: "设为定时任务" }).click();
    await expect(editor.getByLabel("要完成的任务")).toHaveValue(prompt);
    await expect(editor.getByLabel("名称")).toHaveValue("汇总昨日运营指标");
    await expect(editor.getByLabel("工作目录")).toHaveValue(harness.workspace);
    await expect(editor).toContainText("scripted / m");
    await expect(editor.getByLabel("运行权限")).toHaveValue("read-only");
    await expect(editor.getByRole("checkbox")).not.toBeChecked();
  };
  const note = "下次单独跟进退订异常";
  await expect(row).toBeVisible();
  await composer(app).fill(note);
  await open();
  await editor.getByLabel("名称").press("Enter");
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "取消" }).click();
  await expect(editor).toHaveCount(0);
  expect(schedule.list()).toHaveLength(0);
  const bar = app.locator(".window-menubar");
  await bar.getByRole("button", { name: "后退" }).click();
  await expect(composer(app)).toHaveValue(note);
  await bar.getByRole("button", { name: "前进" }).click();
  await expect(app.locator(".scheduled-tasks-page")).toBeVisible();
  await expect(editor).toHaveCount(0);
  await bar.getByRole("button", { name: "后退" }).click();
  await open();
  await editor.getByLabel("频率").selectOption("weekdays");
  await app.screenshot({ path: test.info().outputPath("quarter-schedule.png"), animations: "disabled" });
  const save = editor.getByRole("button", { name: "保存任务" });
  await editor.getByLabel("要完成的任务").fill("测试口令：示例内容");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("可能的密钥");
  expect(schedule.list()).toHaveLength(0);
  await editor.getByLabel("要完成的任务").fill(prompt);
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(schedule.list()).toMatchObject([{
    prompt, model, cwd: harness.workspace, permissionMode: "read-only", enabled: false, frequency: "weekdays",
  }]);
  expect(harness.provider.requests).toHaveLength(0);
});

test("含附件、引用、连接器或疑似凭证的对话不能直接转为定时任务", async ({ app, harness }) => {
  const { sessions, schedule } = harness.host.host.ctx;
  const model = { provider: "scripted", model: "m" };
  const chat = sessions.create({ cwd: harness.workspace, model });
  const prompts = [
    "核对渠道清单\n\n附加的本地文件：\n- 月报.txt: D:/meeting/月报.txt",
    "> 昨日报告\n\n对比昨日记录",
    "[已关联连接器上下文: 日历]\n汇总运营日程",
    "核对接口状态，密码：示例内容",
    "检查会务信息，参会验证码：123456",
    "整理参会表\n　> 参会表",
  ];
  for (const text of prompts) {
    chat.append("user", { content: [{ type: "text", text }] });
    chat.append("assistant", {
      content: [{ type: "text", text: "已收到" }], model,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, stop: "stop",
    });
  }
  await chat.flush();
  await app.reload();
  await app.locator(".thread-row", { hasText: "核对渠道清单" }).first().click();
  for (const [index, title] of ["核对渠道清单", "对比昨日记录", "汇总运营日程", "核对接口状态", "检查会务信息", "整理参会表"].entries()) {
    const row = userRow(app, title);
    await row.hover();
    await row.getByRole("button", { name: "设为定时任务" }).click();
    await expect(app.getByText(index === 3 || index === 4 ? /可能的密钥/ : /定时任务只带入纯文字/).last()).toBeVisible();
    await expect(app.getByRole("dialog", { name: "新建计划任务" })).toHaveCount(0);
  }
  expect(schedule.list()).toHaveLength(0);
  expect(harness.provider.requests).toHaveLength(0);
});
