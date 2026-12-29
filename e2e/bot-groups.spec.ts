import type { LlmRequest } from "@qianji/llm";
import { expect, settled, test, textReply } from "./fixtures.ts";

const shots = process.env.QJ_SHOTS;

test("a group chat: make one, the first Bot answers, @ completes a name and calls that Bot", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1360, height: 900 });
  // Answer background reflection (`:reflect`) out-of-band so it never takes a chat's scripted reply
  const baseStream = harness.provider.stream.bind(harness.provider);
  harness.provider.stream = async function* (request, signal) {
    if (request.sessionId?.endsWith(":reflect")) {
      yield* textReply("{}");
      return;
    }
    yield* baseStream(request, signal);
  };
  const rail = app.getByTestId("bot-left-rail");
  const reply = app.locator(".qj-sanctuary-bubble-bot");

  await app.locator('[data-bot-nav="chat"]').click();
  await rail.getByRole("button", { name: "新建 Bot" }).click();
  await app.getByRole("radio", { name: "代码审查" }).click();
  harness.provider.push(textReply("你好，我是代码审查。"));
  await app.getByRole("button", { name: "创建", exact: true }).click();
  await expect(reply.last()).toContainText("我是代码审查");
  await settled(app);

  // Each Bot answers in its own words
  const answer = (request: LlmRequest) => textReply(`${/你是「([^」]+)」/.exec(request.system ?? "")?.[1] ?? "?"} 收到`);
  harness.provider.push(...Array.from({ length: 2 }, () => answer));

  await rail.getByRole("button", { name: "新建群组" }).click();
  const dialog = app.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "千机" }).check();
  await dialog.getByRole("checkbox", { name: "代码审查" }).check();
  await expect(dialog.getByRole("combobox", { name: "谁来回复" })).toHaveValue(/^bot:/);
  await expect(dialog.getByRole("combobox", { name: "谁来回复" }).locator("option:checked")).toHaveText("千机");
  await dialog.getByRole("textbox", { name: "群组名称" }).fill("评审小组");
  await dialog.getByRole("button", { name: "创建" }).click();

  const chat = app.getByTestId("bot-group-chat");
  await expect(chat.getByRole("heading", { name: "评审小组" })).toBeVisible();
  await expect(rail.getByTestId("bot-group-row")).toHaveCount(1);
  const box = chat.getByRole("textbox", { name: "群聊消息" });
  const said = chat.getByTestId("bot-group-message");

  await box.fill("大家好");
  await box.press("Enter");
  await expect(said.last()).toContainText("千机 收到");
  await expect(said).toHaveCount(2);

  const mentions = chat.getByRole("listbox", { name: "提及" });
  await box.fill("@");
  await expect(mentions).toBeVisible();
  await box.press("Shift+Enter");
  await app.screenshot({ path: test.info().outputPath("mention.png"), animations: "disabled" });
  await expect(box).toHaveValue("@\n");
  await box.fill("@代");
  await expect(mentions).toBeVisible();
  await box.press("Escape");
  await expect(mentions).toBeHidden();
  await expect(box).toHaveValue("@代");
  await expect(box).toBeFocused();
  await expect(said).toHaveCount(2);
  await box.fill("");
  await box.pressSequentially("@代");
  await expect(chat.getByRole("option", { name: "@代码审查" })).toBeVisible();
  await box.press("Enter");
  await expect(box).toHaveValue("@代码审查 ");
  await box.pressSequentially("看一下");
  await box.press("Enter");
  await expect(said.last()).toContainText("代码审查 收到");
  await expect(said).toHaveCount(4);
  await expect(chat.getByTestId("bot-group-typing")).toHaveCount(0);
  if (shots) await app.screenshot({ path: `${shots}/group-chat.png`, animations: "disabled" });

  // A reply shows as it is written
  let finish = () => {};
  const held = new Promise<void>((resolve) => { finish = resolve; });
  harness.provider.push(async function* () {
    yield { type: "text-delta" as const, index: 0, text: "先写到一半" };
    await held;
    yield { type: "text-delta" as const, index: 0, text: "，现在写完了。" };
    yield { type: "finish" as const, reason: "stop" as const };
  });
  await box.fill("慢慢说");
  await box.press("Enter");
  await expect(chat.getByTestId("bot-group-live")).toContainText("先写到一半");
  await expect(chat.getByTestId("bot-group-live")).toContainText("千机 · 正在回复");
  // While a Bot answers you can still send, or stop it
  await box.fill("插一句");
  await expect(chat.getByRole("button", { name: "发送" })).toBeEnabled();
  await expect(chat.getByRole("button", { name: "停止" })).toBeVisible();
  if (shots) await app.screenshot({ path: `${shots}/group-live.png`, animations: "disabled" });
  await box.fill("");
  await expect(chat.getByRole("button", { name: "发送" })).toHaveCount(0);
  finish();
  await expect(said.last()).toContainText("先写到一半，现在写完了。");
  await expect(chat.getByTestId("bot-group-live")).toHaveCount(0);

  // Opening a Bot's chat leaves the group
  await rail.getByRole("button", { name: "千机 主聊天" }).click();
  await expect(chat).toHaveCount(0);
  await rail.getByTestId("bot-group-row").getByRole("button").click();
  await expect(app.getByTestId("bot-group-chat").getByTestId("bot-group-message")).toHaveCount(6);

  // A reply that lands while you are elsewhere marks the group unread
  let later = () => {};
  const waiting = new Promise<void>((resolve) => { later = resolve; });
  harness.provider.push(async function* () {
    yield { type: "text-delta" as const, index: 0, text: "稍后" };
    await waiting;
    yield { type: "text-delta" as const, index: 0, text: "再回复你。" };
    yield { type: "finish" as const, reason: "stop" as const };
  });
  await box.fill("等会儿说");
  await box.press("Enter");
  await expect(chat.getByTestId("bot-group-live")).toContainText("稍后");
  await rail.getByRole("button", { name: "千机 主聊天" }).click();
  later();
  const groupRow = rail.getByTestId("bot-group-row");
  await expect(groupRow.getByLabel("有新消息")).toBeVisible();

  // Search finds a group's message and opens the group at it, which reads it
  await app.keyboard.press("Control+k");
  await app.getByRole("textbox", { name: "搜索分身内容" }).fill("大家好");
  const hit = app.locator(".qj-muse-search-hit", { hasText: "你：大家好" });
  await expect(hit).toContainText("评审小组");
  if (shots) await app.screenshot({ path: `${shots}/group-search.png`, animations: "disabled" });
  await hit.click();
  await expect(chat.locator(".qj-bot-group-msg.found")).toContainText("大家好");
  await expect(said.last()).toContainText("稍后再回复你。");
  await expect(groupRow.getByLabel("有新消息")).toHaveCount(0);

  // A reply that failed can be asked for again
  harness.provider.push(textReply(""));
  await box.fill("再说一次");
  await box.press("Enter");
  await expect(said.last()).toContainText("没有回答");
  if (shots) await app.screenshot({ path: `${shots}/group-retry.png`, animations: "disabled" });
  harness.provider.push(textReply("这次答上了。"));
  await chat.getByRole("button", { name: "重试" }).click();
  await expect(said.last()).toContainText("这次答上了。");
  await expect(said.filter({ hasText: "没有回答" })).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "重试" })).toHaveCount(0);
  // The search hit's mark has faded
  await expect(chat.locator(".qj-bot-group-msg.found")).toHaveCount(0);

  // What you typed stays with its group
  await box.fill("只给评审小组的草稿");
  await rail.getByRole("button", { name: "新建群组" }).click();
  await dialog.getByRole("checkbox", { name: "千机" }).check();
  await dialog.getByRole("checkbox", { name: "代码审查" }).check();
  await dialog.getByRole("textbox", { name: "群组名称" }).fill("第二组");
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(chat.getByRole("heading", { name: "第二组" })).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await rail.getByTestId("bot-group-row").filter({ hasText: "评审小组" }).getByRole("button").click();
  await expect(chat.getByRole("heading", { name: "评审小组" })).toBeVisible();
  await expect(box).toHaveValue("只给评审小组的草稿");

  // An image goes with a message, shows in the room, and opens over it
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await chat.getByLabel("选择图片").setInputFiles({ name: "截图.png", mimeType: "image/png", buffer: pixel });
  await expect(chat.getByTestId("bot-group-pending-images").locator("img")).toHaveCount(1);
  harness.provider.push(textReply("图里是一个像素。"));
  await box.fill("看看这张");
  await box.press("Enter");
  await expect(said.last()).toContainText("图里是一个像素。");
  await expect(chat.getByTestId("bot-group-pending-images")).toHaveCount(0);
  const picture = chat.getByRole("button", { name: "查看截图.png" });
  await expect(picture).toBeVisible();
  if (shots) await app.screenshot({ path: `${shots}/group-image.png`, animations: "disabled" });
  await picture.click();
  await expect(app.getByRole("dialog", { name: "图片" })).toBeVisible();
  await app.keyboard.press("Escape");
  await expect(app.getByRole("dialog", { name: "图片" })).toHaveCount(0);
});
