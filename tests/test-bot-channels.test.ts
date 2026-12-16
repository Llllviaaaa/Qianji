/**
 * Bot channels: instructions, color and group on side chats, which turns
 * receive the channel instructions, and how the sidebar sections the list.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { AgentLoop } from "@qianji/agent-loop";
import { Credentials, LlmService, type LlmRequest, type StreamChunk } from "@qianji/llm";
import { BOT_CHANNEL_INSTRUCTIONS_LIMIT, type BotSideThreadInfo } from "@qianji/protocol";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import { Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { BotCompanionHarness, BotStateStore } from "../packages/bot/src/index";
import { createBotHarnessHost } from "../packages/bot/src/harness/bot-tools-host";
import { createSideGroup, deleteSideGroup, renameSideGroup } from "../packages/bot/src/store-channels";
import { UNTITLED_SIDE_CHAT_RE } from "../packages/bot/src/store-turn-namer";
import {
  buildChannelSections,
  buildSessionList,
  isChannelUnread,
  isGroupOpen,
  markChannelSeen,
  channelNameFromInput,
  SCHEDULED_GROUP_KEY,
  SESSION_LIST_LIMIT,
  sidebarTimeLabel,
  toggleGroup,
  type BotChannelView,
} from "../src/builtin-plugins/bot-mode/botChannelsModel";

const modelRef = { provider: "mock", model: "companion-v1" };

describe("Bot channels", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function createEnv() {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-bot-channels-"));
    const ctx = new Context();
    cleanups.push(async () => {
      await ctx.fiber.dispose();
      rmSync(dataDir, { recursive: true, force: true });
    });
    for (const plugin of [Credentials, Sessions, Ui, Tools, SystemPrompt, AgentLoop]) await ctx.plugin(plugin);
    await ctx.plugin(LlmService, { maxAttempts: 1 });

    const requests: LlmRequest[] = [];
    ctx.llm.registerAdapter(
      { id: "mock", name: "Mock", api: "mock", baseUrl: "http://mock.local" },
      {
        async *stream(request: LlmRequest): AsyncIterable<StreamChunk> {
          requests.push(request);
          yield { type: "text-delta", index: 0, text: "收到。" };
          yield { type: "finish", reason: "stop" };
        },
      },
    );
    const createStore = () =>
      new BotStateStore(ctx.sessions, { dataDir, displayName: "千机", defaultModel: () => modelRef }, ctx.credentials);
    const store = createStore();
    const harness = new BotCompanionHarness(ctx, createBotHarnessHost(store, () => undefined, () => undefined));
    await store.configureProactive({ modelConfig: { primary: modelRef, patrol: modelRef } });

    /** Runs one turn and returns the system prompt the model received for it. */
    async function systemPromptFor(sessionId: string): Promise<string> {
      const session = await ctx.sessions.get(sessionId);
      if (session === undefined) throw new Error(`missing session ${sessionId}`);
      harness.prompt(session, [{ type: "text", text: "看一下进展" }]);
      await harness.idle(sessionId);
      return requests.find((r) => r.sessionId === sessionId)?.system ?? "";
    }

    return { store, createStore, systemPromptFor };
  }

  it("adds instructions only to the channel that has them", async () => {
    const { store, systemPromptFor } = await createEnv();
    const release = await store.createSideChat("发版检查");
    const notes = await store.createSideChat("周会纪要");
    await store.updateSideChat({ id: release.id, instructions: "  每次先核对版本号。 " });

    const releasePrompt = await systemPromptFor(release.sessionId);
    expect(releasePrompt).toContain("频道「#发版检查」");
    expect(releasePrompt).toContain("每次先核对版本号。\n</channel>");
    expect(await systemPromptFor(notes.sessionId)).not.toContain("<channel>");
    expect(await systemPromptFor((await store.snapshot()).mainSessionId)).not.toContain("<channel>");
  });

  it("persists channel fields and groups, and keeps channels when a group is deleted", async () => {
    const { store, createStore } = await createEnv();
    const channel = await store.createSideChat("插件打包");
    const group = await store.editState((st) => createSideGroup(st, " 千机开发 "));
    await store.updateSideChat({ id: channel.id, groupId: group.id, color: "green", instructions: "x".repeat(1200) });
    await store.editState((st) => renameSideGroup(st, group.id, "开发"));

    const reloaded = await createStore().snapshot();
    expect(reloaded.sideGroups).toEqual([{ id: group.id, name: "开发" }]);
    expect(reloaded.sideThreads[0]).toMatchObject({ groupId: group.id, color: "green" });
    expect(reloaded.sideThreads[0]?.instructions).toHaveLength(BOT_CHANNEL_INSTRUCTIONS_LIMIT);

    await store.editState((st) => deleteSideGroup(st, group.id));
    await store.updateSideChat({ id: channel.id, color: "", instructions: "" });
    const after = await store.snapshot();
    expect(after.sideGroups).toEqual([]);
    expect(after.sideThreads.map((t) => t.id)).toEqual([channel.id]);
    expect(after.sideThreads[0]?.groupId).toBeUndefined();
    expect(after.sideThreads[0]?.color).toBeUndefined();
    expect(after.sideThreads[0]?.instructions).toBeUndefined();
  });

  it("creates a session beside the channels, kept after a reload and named like an untitled chat", async () => {
    const { store, createStore } = await createEnv();
    const channel = await store.createSideChat("资料");
    const session = await store.createSideChat(undefined, "session");

    expect(session.kind).toBe("session");
    expect(session.title).toMatch(/^新会话 · \d{2}:\d{2}$/);
    // The first reply may still name it, as it names an untitled channel.
    expect(UNTITLED_SIDE_CHAT_RE.test(session.title)).toBe(true);
    expect(channel.kind).toBeUndefined();

    const reloaded = await createStore().snapshot();
    expect(reloaded.sideThreads.find((th) => th.id === session.id)?.kind).toBe("session");
    expect(reloaded.sideThreads.find((th) => th.id === channel.id)?.kind).toBeUndefined();
  });

  it("rejects unknown colors, unknown groups and blank group names without writing", async () => {
    const { store } = await createEnv();
    const channel = await store.createSideChat("资料");
    await expect(store.updateSideChat({ id: channel.id, instructions: "保留", color: "red" as never })).rejects.toThrow("颜色");
    await expect(store.updateSideChat({ id: channel.id, groupId: "group-missing" })).rejects.toThrow("分组不存在");
    await expect(store.editState((st) => createSideGroup(st, "   "))).rejects.toThrow("不能为空");
    const snapshot = await store.snapshot();
    expect(snapshot.sideThreads[0]?.instructions).toBeUndefined();
    expect(snapshot.sideGroups).toEqual([]);
  });
});

describe("Bot channel list model", () => {
  const view: BotChannelView = {
    sort: "recent", unreadOnly: false, showArchived: false, toggledGroups: [], seen: {}, since: 100,
  };
  const chat = (title: string, updatedAt: number, extra: Partial<BotSideThreadInfo> = {}): BotSideThreadInfo => ({
    id: `side-${title}`, sessionId: `sess-${title}`, sessionFile: `bot-harness:sess-${title}`, title, updatedAt, ...extra,
  });
  const groups = [{ id: "g1", name: "开发" }, { id: "g2", name: "空组" }];
  const threads = [
    chat("置顶的", 10, { pinned: true, groupId: "g1" }),
    chat("b-打包", 200, { groupId: "g1", instructions: "先问我" }),
    chat("a-纪要", 50),
    chat("巡检", 300, { source: "scheduled" }),
    chat("归档的", 400, { archived: true }),
    chat("孤儿", 20, { groupId: "gone" }),
  ];
  const titles = (list: readonly BotSideThreadInfo[]) => list.map((th) => th.title);

  it("sections pinned, grouped, ungrouped and scheduled chats", () => {
    const sections = buildChannelSections(threads, groups, view, "");
    expect(titles(sections.pinned)).toEqual(["置顶的"]);
    expect(sections.groups.map((s) => [s.group.name, titles(s.threads)])).toEqual([["开发", ["b-打包"]], ["空组", []]]);
    expect(titles(sections.ungrouped)).toEqual(["a-纪要", "孤儿"]);
    expect(titles(sections.scheduled)).toEqual(["巡检"]);
    expect(sections.archivedCount).toBe(1);
  });

  it("searches instructions, filters unread, sorts by name and shows archived chats", () => {
    const found = buildChannelSections(threads, groups, view, "先问我");
    expect(found.groups.map((s) => titles(s.threads))).toEqual([["b-打包"]]);
    expect(found.ungrouped).toEqual([]);

    const unread = buildChannelSections(threads, groups, { ...view, unreadOnly: true }, "");
    expect(unread.pinned).toEqual([]);
    expect(titles(unread.scheduled)).toEqual(["巡检"]);

    const all = buildChannelSections(threads, [], { ...view, sort: "name", showArchived: true }, "");
    expect(all.ungrouped).toHaveLength(4);
    expect(titles(all.ungrouped).indexOf("a-纪要")).toBeLessThan(titles(all.ungrouped).indexOf("b-打包"));
  });

  it("tracks unread state and keeps only the scheduled group closed by default", () => {
    const fresh = chat("新消息", 500);
    expect(isChannelUnread(fresh, view)).toBe(true);
    const seen = markChannelSeen(view, fresh);
    expect(isChannelUnread(fresh, seen)).toBe(false);
    expect(isChannelUnread({ ...fresh, updatedAt: 501 }, seen)).toBe(true);

    expect(isGroupOpen(view, "g1")).toBe(true);
    expect(isGroupOpen(view, SCHEDULED_GROUP_KEY)).toBe(false);
    expect(isGroupOpen(toggleGroup(view, SCHEDULED_GROUP_KEY), SCHEDULED_GROUP_KEY)).toBe(true);
    expect(isGroupOpen(toggleGroup(view, "g1"), "g1")).toBe(false);
  });

  it("keeps sessions out of the channel sections", () => {
    const mixed = [chat("频道", 10), chat("会话", 20, { kind: "session" }), chat("定时会话", 30, { kind: "session", source: "scheduled" })];
    const sections = buildChannelSections(mixed, [], view, "");
    expect(titles(sections.ungrouped)).toEqual(["频道"]);
    expect(sections.scheduled).toEqual([]);
  });

  it("lists active sessions newest first, and everything else behind show all", () => {
    const DAY = 86_400_000;
    const now = 100 * DAY;
    const old = now - 50 * DAY;
    // Unread is keyed by session id: every old session below counts as read.
    const readOld = Object.fromEntries(["旧但已读", "旧置顶", "旧运行", "旧等待"].map((t) => [`sess-${t}`, old]));
    const read = { ...view, since: 0, seen: readOld };
    const session = (title: string, updatedAt: number, extra: Partial<BotSideThreadInfo> = {}) =>
      chat(title, updatedAt, { kind: "session", ...extra });
    const sessions = [
      session("三天前", now - 3 * DAY),
      session("今天", now - 1000),
      session("旧但已读", old),
      session("旧置顶", old, { pinned: true }),
      session("旧运行", old, { status: "running" }),
      session("旧等待", old, { status: "awaiting-approval" }),
      session("归档", now - 1000, { archived: true }),
      chat("频道", now - 1000),
    ];
    const short = buildSessionList(sessions, read, false, now);
    expect(titles(short.shown).slice(0, 2)).toEqual(["今天", "三天前"]);
    expect(new Set(titles(short.shown))).toEqual(new Set(["今天", "三天前", "旧置顶", "旧运行", "旧等待"]));
    expect(short.hidden).toBe(1);

    const all = buildSessionList(sessions, read, true, now);
    expect(titles(all.shown)).toContain("旧但已读");
    expect(all.shown).toHaveLength(6);
    expect(all.hidden).toBe(0);
    // Archived sessions and channels are never listed.
    expect(titles(all.shown)).not.toContain("归档");
    expect(titles(all.shown)).not.toContain("频道");

    // An old session that arrived while away is unread, so it is listed.
    const unread = buildSessionList([session("旧未读", old)], { ...view, since: 0 }, false, now);
    expect(titles(unread.shown)).toEqual(["旧未读"]);
  });

  it("keeps the short session list short", () => {
    const many = Array.from({ length: SESSION_LIST_LIMIT + 3 }, (_, i) => chat(`s${i}`, 1000 + i, { kind: "session" }));
    const list = buildSessionList(many, { ...view, since: 0 }, false, 2000);
    expect(list.shown).toHaveLength(SESSION_LIST_LIMIT);
    expect(list.hidden).toBe(3);
    expect(list.shown[0]?.title).toBe(`s${SESSION_LIST_LIMIT + 2}`);
  });

  it("labels a row with the clock today, then a day name, then the date", () => {
    const now = new Date(2026, 11, 16, 15, 0).getTime(); // Wednesday
    const at = (days: number, h = 9, m = 5) => new Date(2026, 11, 16 - days, h, m).getTime();
    expect(sidebarTimeLabel(at(0), now)).toBe("09:05");
    expect(sidebarTimeLabel(at(1), now)).toBe("昨天");
    expect(sidebarTimeLabel(at(3), now)).toBe("周日");
    expect(sidebarTimeLabel(at(10), now)).toBe("12-6");
  });

  it("normalizes channel names", () => {
    expect(channelNameFromInput("  # release  notes ")).toBe("release-notes");
    expect(channelNameFromInput("   ")).toBe("");
  });
});
