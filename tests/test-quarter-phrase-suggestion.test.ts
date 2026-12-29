import { describe, expect, it } from "vitest";
import type { UiMessage } from "../src/types";
import { repeatedRequest } from "../src/builtin-plugins/core-composer/phraseSuggestion";

const phrase = "请保留原意，删掉套话，用简短的中文改写。";
function message(n: number, changes: Partial<UiMessage> = {}): UiMessage {
  return { id: String(n), role: "user", content: phrase, timestamp: n, ...changes };
}

describe("常用写法建议", () => {
  it("只统计当前对话里最近一次要求的三条独立用户消息", () => {
    const thread = [message(1), message(2, { role: "assistant" }), message(3), message(3)];
    expect(repeatedRequest(thread)).toBeNull();
    thread.push(message(4, { content: "重写专题引言" }));
    expect(repeatedRequest([...thread, message(5, { content: "  " + phrase })])).toBe(phrase);
    expect(repeatedRequest([...thread, message(5), message(6, { content: "下一个话题另开讨论" })])).toBeNull();
    expect(repeatedRequest([message(5)])).toBeNull();
  });

  it("不把重放消息、失败请求或图片计入重复次数", () => {
    const pair = [message(1, { entryId: "a" }), message(2)];
    for (const extra of [
      message(3, { entryId: "a" }), message(4, { isError: true }), message(5, { isAborted: true }),
      message(6, { images: [{ type: "image", mimeType: "image/png", data: "test" }] }),
    ]) {
      expect(repeatedRequest([...pair, extra])).toBeNull();
      expect(repeatedRequest([extra, ...pair])).toBeNull();
    }
  });

  it("跳过附件、命令、引用、连接器、敏感内容和长正文", () => {
    for (const content of [
      "谢谢", "/edit " + phrase, "> " + phrase, "请看 D:\\notes.txt", "联系 editor@example.test",
      "密码：仅限模拟使用", "请校对 sk-" + "x".repeat(32), "测试号码是 13000000000",
      "核对会务信息，联系客户 130-0000-0000", "请回电给 １３０ ００００ ００００",
      "[已关联连接器上下文: 会议室]", phrase + "\n\n附加的本地文件：\n- 书目.txt: C:/书目.txt", phrase.repeat(20),
    ]) {
      expect(repeatedRequest([1, 2, 3].map(n => message(n, { content })))).toBeNull();
    }
  });

  it("九十天累积的长会话只看末尾 120 条，不回扫旧要求", () => {
    const history = Array.from({ length: 90 * 40 }, (_, n) => message(n, { role: "assistant" }));
    expect(repeatedRequest([message(-1), ...history, message(3601), message(3602)])).toBeNull();
    expect(repeatedRequest([...history, message(3601), message(3602), message(3603)])).toBe(phrase);
  });
});
