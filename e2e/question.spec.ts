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
