import { answer, expect, send, test, textReply, toolReply } from "./fixtures.ts";

const askTwoQuestions = () =>
  toolReply([
    {
      id: "q1",
      name: "question",
      args: {
        questions: [
          { id: "store", question: "用哪种存储？", options: ["SQLite", "Postgres"] },
          { id: "where", question: "部署在哪里？", options: ["本地", "云端"] },
        ],
      },
    },
  ]);

test("answer a questionnaire by keyboard and with a custom answer", async ({ app, harness }) => {
  harness.provider.push(askTwoQuestions(), textReply("记下了。"));
  await send(app, "帮我定方案");

  const card = app.locator("[data-question-dialog]");
  await expect(card.getByRole("heading", { name: "用哪种存储？" })).toBeVisible();
  await expect(card.getByRole("radio", { name: /SQLite/ })).toBeFocused();
  await app.keyboard.press("2");
  await expect(card.getByRole("radio", { name: /Postgres/ })).toBeChecked();
  await card.getByRole("button", { name: "下一题" }).click();

  await card.getByRole("radio", { name: /其他/ }).click();
  await card.getByPlaceholder("输入自定义补充回答…").fill("两边都要");
  await card.getByPlaceholder("输入自定义补充回答…").press("Enter");
  await card.getByRole("button", { name: "审阅答案" }).click();
  await expect(card.locator(".qj-question-review-a")).toHaveText(["Postgres", /两边都要/]);
  await card.getByRole("button", { name: "提交回答" }).click();

  await expect(answer(app, "记下了。")).toBeVisible();
  await expect(card).toHaveCount(0);
  const sentBack = JSON.stringify(harness.provider.requests.at(-1));
  expect(sentBack).toContain("answered");
  expect(sentBack).toContain("Postgres");
  expect(sentBack).toContain("两边都要");
});

test("Escape skips a questionnaire and tells the model", async ({ app, harness }) => {
  harness.provider.push(askTwoQuestions(), textReply("那我按默认来。"));
  await send(app, "帮我定方案");

  const card = app.locator("[data-question-dialog]");
  await expect(card.getByRole("radio", { name: /SQLite/ })).toBeFocused();
  await app.keyboard.press("Escape");

  await expect(answer(app, "那我按默认来。")).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(JSON.stringify(harness.provider.requests.at(-1))).toContain("cancelled");
});

test("custom answers stay with their question when reviewing a choice in a small window", async ({ app, harness }) => {
  await app.setViewportSize({ width: 800, height: 600 });
  harness.provider.push(askTwoQuestions(), textReply("记录完成。"));
  await send(app, "请先核对方案");
  const card = app.locator("[data-question-dialog]");
  const other = card.getByRole("radio", { name: /其他/ });
  const field = card.getByRole("textbox");
  await card.getByRole("radio", { name: /SQLite/ }).click();
  await other.click();
  await field.fill("改用本地文件");
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
  await expect(field).toBeFocused();
  await app.screenshot({ path: test.info().outputPath("custom-choice.png") });
  await expect(card.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(card.getByRole("button", { name: "下一题" })).toBeDisabled();
  await expect(card.getByRole("button", { name: "确认自定义答案" })).toBeInViewport({ ratio: 1 });
  await field.press("Escape");
  await expect(other).toBeFocused();
  await expect(card.getByRole("radio", { name: /SQLite/ })).toBeChecked();
  await app.keyboard.press("Space");
  await expect(field).toHaveValue("改用本地文件");
  await card.getByRole("tab", { name: "问题 2" }).click();
  await other.click();
  await app.screenshot({ path: test.info().outputPath("different-question.png") });
  await expect(field).toHaveValue("");
  await field.fill("离线电脑");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(other).toBeFocused();
  await other.press("Space");
  await expect(field).toHaveValue("离线电脑");
  await field.press("Enter");
  await expect(card.getByRole("tab", { name: "审阅提交" })).toBeDisabled();
  await card.getByRole("button", { name: "审阅答案" }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("改用本地文件");
  await field.press("Enter");
  await card.getByRole("tab", { name: "审阅提交" }).click();
  await expect(card.locator(".qj-question-review-a")).toHaveText([/改用本地文件/, /离线电脑/]);
  await app.screenshot({ path: test.info().outputPath("custom-review.png") });
  await card.getByRole("button", { name: "提交回答" }).click();
  await expect(answer(app, "记录完成。")).toBeVisible();
  expect(harness.provider.requests).toHaveLength(2);
});
