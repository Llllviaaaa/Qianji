/** Desktop notifications for Bot replies: when they show, what they say, and where a click goes. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotReplyNotice } from "@qianji/protocol";
import { createNotices } from "../src/notifications";
import {
  botMuteKey, groupMuteKey, listenForBotReplies, setReplyMuted,
} from "../src/builtin-plugins/bot-mode/botReplyNotices";

const reply = (extra: Partial<BotReplyNotice> = {}): BotReplyNotice => ({
  botId: "bot-1", botName: "代码审查", sessionId: "s1", where: "主聊天", text: "看完了。", at: 1, ...extra,
});

function listen() {
  let handler: ((notice: BotReplyNotice) => void) | undefined;
  const shown: Array<{ id: string; title: string; body: string; onClick?: () => void }> = [];
  const navigation = {
    setShellMode: vi.fn(),
    notifyDesktop: vi.fn(async (notice: (typeof shown)[number]) => { shown.push(notice); return true; }),
  };
  const off = listenForBotReplies({ onNotification: (_method, h) => { handler = h; return () => {}; } }, navigation);
  return { send: (n: BotReplyNotice) => handler?.(n), shown, navigation, off };
}

describe("Bot reply notifications", () => {
  beforeEach(() => {
    setReplyMuted(botMuteKey("bot-1"), false);
    setReplyMuted(groupMuteKey("g1"), false);
  });

  it("names the Bot, and the chat or group unless it is the main chat", () => {
    const { send, shown } = listen();
    send(reply());
    send(reply({ sessionId: "s2", where: "周报" }));
    send(reply({ sessionId: undefined, groupId: "g1", where: "评审小组" }));
    expect(shown.map((n) => [n.id, n.title, n.body])).toEqual([
      ["bot-reply:s1", "代码审查", "看完了。"],
      ["bot-reply:s2", "代码审查 · 周报", "看完了。"],
      ["bot-reply:g1", "代码审查 · 评审小组", "看完了。"],
    ]);
  });

  it("says nothing for a muted Bot or group", () => {
    const { send, shown } = listen();
    setReplyMuted(botMuteKey("bot-1"), true);
    send(reply());
    setReplyMuted(botMuteKey("bot-1"), false);
    setReplyMuted(groupMuteKey("g1"), true);
    send(reply({ sessionId: undefined, groupId: "g1", where: "评审小组" }));
    expect(shown).toEqual([]);
    send(reply({ sessionId: undefined, groupId: "g2", where: "别的组" }));
    expect(shown).toHaveLength(1);
  });

  it("goes to Bot mode when clicked", () => {
    const { send, shown, navigation } = listen();
    send(reply());
    shown[0]?.onClick?.();
    expect(navigation.setShellMode).toHaveBeenCalledWith("bot");
  });
});

describe("desktop notifications", () => {
  let front = false;
  const made: Array<{ title: string; options: NotificationOptions; onclick?: () => void }> = [];
  class FakeNotification {
    static permission: NotificationPermission = "default";
    static requestPermission = vi.fn(async () => { FakeNotification.permission = "granted"; return "granted" as const; });
    onclick?: () => void;
    onclose?: () => void;
    constructor(title: string, options: NotificationOptions) { made.push(Object.assign(this, { title, options })); }
    close() {}
  }

  beforeEach(() => {
    front = false;
    made.length = 0;
    FakeNotification.permission = "default";
    vi.stubGlobal("Notification", FakeNotification);
    vi.stubGlobal("window", { Notification: FakeNotification, focus: vi.fn(), setTimeout });
    vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => front });
  });
  afterEach(() => vi.unstubAllGlobals());

  const notices = (settings: Partial<{ notificationsEnabled: boolean; notifyOnCompletion: boolean }> = {}) => createNotices({
    get: () => ({
      toasts: [], notifications: [],
      settings: { notificationsEnabled: true, notifyOnApproval: true, notifyOnCompletion: true, notifyOnlyWhenUnfocused: true, ...settings },
    }),
    set: () => {},
    dismissToast: () => {},
    sessionIsBeingViewed: () => false,
  });

  it("asks for permission once and shows while the window is in the background", async () => {
    const onClick = vi.fn();
    expect(await notices().desktop({ id: "a", title: "千机", body: "好了", onClick })).toBe(true);
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(made[0]).toMatchObject({ title: "千机", options: { body: "好了", tag: "a" } });
    made[0]?.onclick?.();
    await vi.waitFor(() => expect(onClick).toHaveBeenCalled());
  });

  it("shows nothing while the window is in front, or with notifications off", async () => {
    front = true;
    expect(await notices().desktop({ id: "a", title: "t", body: "b" })).toBe(false);
    front = false;
    expect(await notices({ notificationsEnabled: false }).desktop({ id: "a", title: "t", body: "b" })).toBe(false);
    expect(await notices({ notifyOnCompletion: false }).desktop({ id: "a", title: "t", body: "b" })).toBe(false);
    expect(made).toEqual([]);
  });
});
