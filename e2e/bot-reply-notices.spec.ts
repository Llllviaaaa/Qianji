import type { LlmRequest } from "@qianji/llm";
import { expect, settled, test, textReply } from "./fixtures.ts";

const shots = process.env.QJ_SHOTS;

type Note = { title: string; body: string };
declare global {
  interface Window {
    __notes: Array<Note & { onclick?: () => void }>;
    __front: boolean;
  }
}

test("a reply in a group while the window is in the background shows a notification that opens the group", async ({ app, harness }) => {
  await app.setViewportSize({ width: 1360, height: 900 });
  const baseStream = harness.provider.stream.bind(harness.provider);
  harness.provider.stream = async function* (request, signal) {
    if (request.sessionId?.endsWith(":reflect")) {
      yield* textReply("{}");
      return;
    }
    yield* baseStream(request, signal);
  };
  // The page's desktop notifications, recorded; and a window that can be put in the background
  await app.evaluate(() => {
    window.__notes = [];
    window.__front = true;
    class Recorded {
      static permission = "granted";
      static requestPermission = async () => "granted";
      onclick?: () => void;
      onclose?: () => void;
      constructor(public title: string, options: { body: string }) {
        window.__notes.push(Object.assign(this, { body: options.body }));
      }
      close() {}
    }
    Object.assign(window, { Notification: Recorded });
    document.hasFocus = () => window.__front;
  });
  const rail = app.getByTestId("bot-left-rail");

  await app.locator('[data-bot-nav="chat"]').click();
  await rail.getByRole("button", { name: "新建 Bot" }).click();
  await app.getByRole("radio", { name: "代码审查" }).click();
  harness.provider.push(textReply("你好，我是代码审查。"));
  await app.getByRole("button", { name: "创建", exact: true }).click();
  await expect(app.locator(".qj-sanctuary-bubble-bot").last()).toContainText("我是代码审查");
  await settled(app);
  // Made while the window was in front: no notification
  expect(await app.evaluate(() => window.__notes.length)).toBe(0);

  await rail.getByRole("button", { name: "新建群组" }).click();
  const dialog = app.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "千机" }).check();
  await dialog.getByRole("checkbox", { name: "代码审查" }).check();
  await dialog.getByRole("textbox", { name: "群组名称" }).fill("评审小组");
  await dialog.getByRole("button", { name: "创建" }).click();
  const chat = app.getByTestId("bot-group-chat");
  const box = chat.getByRole("textbox", { name: "群聊消息" });

  // The answer waits until the user has gone elsewhere and the window is in the background
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  harness.provider.push(async function* (request: LlmRequest) {
    await held;
    yield* textReply(`${/你是「([^」]+)」/.exec(request.system ?? "")?.[1] ?? "?"}：这段没问题。`);
  });
  await box.fill("看看这段");
  await box.press("Enter");
  await rail.getByRole("button", { name: "千机 主聊天" }).click();
  await expect(chat).toHaveCount(0);
  await app.evaluate(() => { window.__front = false; });
  release();

  await expect.poll(() => app.evaluate(() => window.__notes.map((n) => [n.title, n.body]))).toEqual([["千机 · 评审小组", "千机：这段没问题。"]]);
  await app.evaluate(() => { window.__front = true; window.__notes[0]?.onclick?.(); });
  await expect(chat.getByRole("heading", { name: "评审小组" })).toBeVisible();
  await expect(chat.getByTestId("bot-group-message").last()).toContainText("这段没问题");

  // Muted, the group says nothing
  const bell = chat.getByRole("button", { name: "回复时通知" });
  await expect(bell).toHaveAttribute("aria-pressed", "true");
  await bell.click();
  await expect(bell).toHaveAttribute("aria-pressed", "false");
  if (shots) await app.screenshot({ path: `${shots}/group-muted.png`, animations: "disabled" });
  harness.provider.push(textReply("千机：还有别的吗？"));
  await app.evaluate(() => { window.__front = false; });
  await box.fill("再看看");
  await box.press("Enter");
  await expect(chat.getByTestId("bot-group-message").last()).toContainText("还有别的吗");
  await settled(app);
  expect(await app.evaluate(() => window.__notes.length)).toBe(1);
});
