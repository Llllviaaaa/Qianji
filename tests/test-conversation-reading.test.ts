import { describe, expect, it } from "vitest";
import { groupMessagesIntoTurns } from "../src/builtin-plugins/core-conversation/conversationHelpers";
import { currentTurnIndex, turnFilter } from "../src/builtin-plugins/core-conversation/TurnNavigator";
import { groupTranscriptMessages } from "../src/lib/transcriptTurns";
import type { UiMessage } from "../src/types";

const message = (role: UiMessage["role"], id: string, content = id): UiMessage => ({
  id, role, content, timestamp: 1,
});

describe("reading a long conversation", () => {
  it("preserves absolute turn numbers and skips hidden answer processing until paging", () => {
    const messages: UiMessage[] = [message("notice", "older")];
    for (let i = 0; i < 120; i++) {
      messages.push(message("user", `u${i}`), message("assistant", `a${i}`));
    }
    let reads = 0;
    Object.defineProperty(messages[2], "content", { get: () => { reads++; return "first answer"; } });
    const recent = groupMessagesIntoTurns(messages, 80);
    expect(recent).toHaveLength(80);
    expect(recent[0].turnIndex).toBe(41);
    expect(recent[0].userMessage?.id).toBe("u40");
    expect(recent[79].isLastTurn).toBe(true);
    expect(reads).toBe(0);
    const all = groupMessagesIntoTurns(messages, 160);
    expect(all).toHaveLength(121);
    expect(all[0].assistantMessages[0].id).toBe("older");
    expect(all[1].assistantMessages[0].content).toBe("first answer");
    expect(all[41]).toBe(recent[0]);
  });

  it("reuses untouched turns while handling streamed deltas, edits, splits and rewind", () => {
    const old = [
      message("user", "u1"), message("assistant", "a1"), message("notice", "n"),
      message("assistant", "a2"), message("user", "u2"), message("assistant", "a3"),
    ];
    const before = groupMessagesIntoTurns(old);
    const delta = [...old.slice(0, 5), message("assistant", "a3", "streamed")];
    const next = groupMessagesIntoTurns(delta);
    expect(next[0]).toBe(before[0]);
    expect(next[1]).not.toBe(before[1]);
    expect(next[1].assistantMessages[0].content).toBe("streamed");
    const edited = [old[0], message("assistant", "a1", "edited"), ...delta.slice(2)];
    const revised = groupMessagesIntoTurns(edited);
    expect(revised[0]).not.toBe(next[0]);
    expect(revised[0].assistantMessages.map((m) => m.content)).toEqual(["edited", "n", "a2"]);
    expect(revised[1]).toBe(next[1]);
    const rewind = groupMessagesIntoTurns(edited.slice(0, 4));
    expect(rewind).toHaveLength(1);
    expect(rewind[0].isLastTurn).toBe(true);
    expect(rewind[0]).not.toBe(revised[0]);
    expect(groupMessagesIntoTurns([])).toEqual([]);
  });

  it("uses a shared readonly snapshot and keeps answers updated on new array identities", () => {
    const messages = Object.freeze([message("user", "u"), message("assistant", "a")]);
    const first = groupTranscriptMessages(messages);
    expect(groupTranscriptMessages(messages)).toBe(first);
    expect(groupTranscriptMessages([...messages, message("assistant", "b")])[1].content).toBe("b");
  });

  it("locates a visible user turn in at most seven geometry reads for 80 turns", () => {
    for (let target = -1; target <= 80; target++) {
      let reads = 0;
      const index = currentTurnIndex(80, target * 50, (i) => { reads++; return i * 50; });
      expect(index).toBe(Math.max(0, Math.min(79, target)));
      expect(reads).toBeLessThanOrEqual(7);
    }
  });

  it("highlights literal multilingual hits in context without slicing emoji", () => {
    const match = turnFilter("[test].*");
    expect(match("İ🙂前文中文[Test].*尾巴")).toEqual({
      before: "…🙂前文中文", match: "[Test].*", after: "尾巴",
    });
    expect(match("ordinary testing")).toBeNull();
    expect(turnFilter("")("x".repeat(59) + "🙂ok")?.after).toBe("x".repeat(59) + "🙂");
  });
});
