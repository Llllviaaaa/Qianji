import type { LlmRequest } from "@qianji/llm";
import { expect, settled, test, textReply, toolReply } from "./fixtures.ts";

const shots = process.env.QJ_SHOTS;

test("one Bot asks another: a chip on its reply, and the question listed under the other Bot", async ({ app, harness }) => {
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
  const composer = app.locator("#muse-msg-input");
  const reply = app.locator(".qj-sanctuary-bubble-bot");
  const row = (name: string) => rail.getByRole("button", { name: `${name} 主聊天` });

  await app.locator('[data-bot-nav="chat"]').click();
  await rail.getByRole("button", { name: "新建 Bot" }).click();
  await app.getByRole("radio", { name: "代码审查" }).click();
  harness.provider.push(textReply("你好，我是代码审查。"));
  await app.getByRole("button", { name: "创建", exact: true }).click();
  await expect(reply.last()).toContainText("我是代码审查");
  await settled(app);

  await row("千机").click();
  // Each Bot's turns, answered by who is asking; 代码审查 answers once the test lets it
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const answer = (request: LlmRequest) => {
    const system = request.system ?? "";
    if (system.includes("你是「代码审查」")) {
      return (async function* () {
        await held;
        yield* textReply("第 12 行会空指针。");
      })();
    }
    return request.messages.at(-1)?.role === "tool-result"
      ? textReply("代码审查说第 12 行会空指针。")
      : toolReply([{ id: "a1", name: "bot_ask", args: { bot: "代码审查", question: "这段改动有问题吗？" } }]);
  };
  harness.provider.push(...Array.from({ length: 3 }, () => answer));
  await composer.fill("帮我问问代码审查");
  await composer.press("Enter");

  // While it waits for the answer, the chat says whom it asked
  await expect(app.getByTestId("bot-live-thinking").getByTestId("bot-peer-chip")).toHaveText("正在询问 代码审查");
  release();
  await expect(reply.last()).toContainText("代码审查说第 12 行会空指针。");
  const chip = app.getByTestId("bot-peer-chip");
  await expect(chip).toHaveText("已询问 代码审查");
  await settled(app);
  if (shots) await app.screenshot({ path: `${shots}/peer-chip.png`, animations: "disabled" });

  // The question sits under the other Bot, marked as coming from a Bot
  const asked = rail.getByTestId("bot-session-row").filter({ hasText: "来自 千机" });
  await expect(asked).toHaveCount(1);
  await expect(asked.getByTestId("bot-peer-session")).toBeVisible();

  await chip.click();
  await expect(asked.getByRole("button").first()).toHaveAttribute("aria-current", "page");
  // The chip opened it at the question, in that Bot's own chat
  await expect(reply.last()).toContainText("第 12 行会空指针。");
  await expect(app.locator(".qj-sanctuary-bubble-user").last()).toContainText("千机 向你提问");
  if (shots) await app.screenshot({ path: `${shots}/peer-thread.png`, animations: "disabled" });
});
