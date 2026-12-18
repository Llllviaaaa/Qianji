/**
 * Bot sessions: every chat besides the main one is a session under its Bot. Channels
 * (groups, colours, standing instructions) are gone, and old state drops their fields.
 * Also the sidebar's short list, unread tracking, time labels and the roster's rows.
 */
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { AgentLoop } from "@qianji/agent-loop";
import { Credentials, LlmService, type LlmRequest, type StreamChunk } from "@qianji/llm";
import type { BotSideThreadInfo } from "@qianji/protocol";
import { Sessions } from "@qianji/session";
import { SystemPrompt } from "@qianji/system-prompt";
import { Tools } from "@qianji/tools";
import { Ui } from "@qianji/ui";
import { BotCompanionHarness, BotStateStore } from "../packages/bot/src/index";
import { ROSTER_SESSION_LIMIT, rosterSessions } from "../packages/bot/src/bot-roster";
import { createBotHarnessHost } from "../packages/bot/src/harness/bot-tools-host";
import { UNTITLED_SIDE_CHAT_RE } from "../packages/bot/src/store-turn-namer";
import {
  buildSessionList,
  isSessionUnread,
  markSessionSeen,
  SESSION_LIST_LIMIT,
  sidebarTimeLabel,
  type BotSessionView,
} from "../src/builtin-plugins/bot-mode/botSessionsModel";

const modelRef = { provider: "mock", model: "companion-v1" };

function findStateFile(dir: string): string {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findStateFile(path);
      if (found) return found;
    } else if (entry.name === "state.json") return path;
  }
  return "";
}

describe("Bot sessions", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function createEnv() {
    const dataDir = mkdtempSync(join(tmpdir(), "qj-bot-sessions-"));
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

    return { dataDir, store, createStore, systemPromptFor };
  }

  it("creates a session named like an untitled chat, with no channel fields", async () => {
    const { store, createStore } = await createEnv();
    const session = await store.createSideChat();

    expect(session.title).toMatch(/^新会话 · \d{2}:\d{2}$/);
    // The first reply may still name it.
    expect(UNTITLED_SIDE_CHAT_RE.test(session.title)).toBe(true);
    const reloaded = await createStore().snapshot();
    expect(Object.keys(reloaded.sideThreads[0] ?? {})).not.toContain("kind");
    expect(Object.keys(reloaded)).not.toContain("sideGroups");
  });

  it("drops the channel fields of old state, and no longer adds channel instructions to the prompt", async () => {
    const { dataDir, store, createStore, systemPromptFor } = await createEnv();
    const chat = await store.createSideChat("发版检查");
    await store.snapshot();
    const file = findStateFile(dataDir);
    expect(file).not.toBe("");
    const saved = JSON.parse(readFileSync(file, "utf8")) as { sideThreads: Array<Record<string, unknown>>; sideGroups?: unknown };
    saved.sideGroups = [{ id: "g1", name: "开发" }];
    Object.assign(saved.sideThreads[0] ?? {}, { kind: "channel", groupId: "g1", color: "green", instructions: "每次先核对版本号" });
    writeFileSync(file, JSON.stringify(saved));

    const reopened = createStore();
    const snapshot = await reopened.snapshot();
    const thread = snapshot.sideThreads.find((th) => th.id === chat.id);
    expect(thread?.title).toBe("发版检查");
    for (const key of ["kind", "groupId", "color", "instructions"]) expect(Object.keys(thread ?? {})).not.toContain(key);
    expect(Object.keys(snapshot)).not.toContain("sideGroups");
    expect(await systemPromptFor(chat.sessionId)).not.toContain("每次先核对版本号");
  });
});

const chat = (title: string, updatedAt: number, extra: Partial<BotSideThreadInfo> = {}): BotSideThreadInfo => ({
  id: `side-${title}`, sessionId: `sess-${title}`, sessionFile: `bot-harness:sess-${title}`, title, updatedAt, ...extra,
});
const titles = (list: readonly { readonly title: string }[]) => list.map((th) => th.title);

describe("Roster rows", () => {
  it("carry a Bot's pinned chats, then its newest, and leave quiet scheduled runs and archived chats out", () => {
    const rows = rosterSessions([
      chat("旧", 10),
      chat("新", 300),
      chat("置顶", 5, { pinned: true }),
      chat("定时", 400, { source: "scheduled" }),
      chat("定时运行中", 1, { source: "scheduled", status: "running" }),
      chat("中", 200),
    ]);
    expect(rows).toHaveLength(ROSTER_SESSION_LIMIT);
    expect(titles(rows)).toEqual(["置顶", "新", "中"]);
    expect(rows[0]).toEqual({ id: "side-置顶", sessionId: "sess-置顶", title: "置顶", updatedAt: 5, pinned: true });
    expect(titles(rosterSessions([chat("定时运行中", 1, { source: "scheduled", status: "running" })]))).toEqual(["定时运行中"]);
  });
});

describe("Bot session list model", () => {
  const view: BotSessionView = { seen: {}, since: 100 };

  it("tracks unread state per session", () => {
    const fresh = chat("新消息", 500);
    expect(isSessionUnread(fresh, view)).toBe(true);
    const seen = markSessionSeen(view, fresh);
    expect(isSessionUnread(fresh, seen)).toBe(false);
    expect(isSessionUnread({ ...fresh, updatedAt: 501 }, seen)).toBe(true);
  });

  it("lists active chats, pinned first, and everything else behind show all", () => {
    const DAY = 86_400_000;
    const now = 100 * DAY;
    const old = now - 50 * DAY;
    // Unread is keyed by session id: every old chat below counts as read.
    const readOld = Object.fromEntries(["旧但已读", "旧置顶", "旧运行", "旧等待", "定时"].map((t) => [`sess-${t}`, old]));
    const read = { since: 0, seen: readOld };
    const threads = [
      chat("三天前", now - 3 * DAY),
      chat("今天", now - 1000),
      chat("旧但已读", old),
      chat("旧置顶", old, { pinned: true }),
      chat("旧运行", old, { status: "running" }),
      chat("旧等待", old, { status: "awaiting-approval" }),
      chat("定时", now - 1000, { source: "scheduled" }),
      chat("归档", now - 1000, { archived: true }),
    ];
    const short = buildSessionList(threads, read, { showAll: false, now });
    expect(titles(short.shown)).toEqual(["旧置顶", "今天", "三天前", "旧运行", "旧等待"]);
    // Left out: the quiet old chat, the scheduled run and the archived chat.
    expect(short.hidden).toBe(3);

    const all = buildSessionList(threads, read, { showAll: true, now });
    expect(titles(all.shown)).toEqual(["旧置顶", "今天", "定时", "三天前", "旧但已读", "旧运行", "旧等待", "归档"]);
    expect(all.hidden).toBe(0);

    // An old chat that arrived while away is unread, so it is listed; an unread scheduled run is not.
    const unread = buildSessionList([chat("旧未读", old), chat("定时未读", old, { source: "scheduled" })], { ...view, since: 0 }, { showAll: false, now });
    expect(titles(unread.shown)).toEqual(["旧未读"]);
  });

  it("keeps the short list short", () => {
    const many = Array.from({ length: SESSION_LIST_LIMIT + 3 }, (_, i) => chat(`s${i}`, 1000 + i));
    const list = buildSessionList(many, { ...view, since: 0 }, { showAll: false, now: 2000 });
    expect(list.shown).toHaveLength(SESSION_LIST_LIMIT);
    expect(list.hidden).toBe(3);
    expect(list.shown[0]?.title).toBe(`s${SESSION_LIST_LIMIT + 2}`);
    expect(buildSessionList(many, { ...view, since: 0 }, { showAll: false, limit: 3, now: 2000 }).shown).toHaveLength(3);
  });

  it("labels a row with the clock today, then a day name, then the date", () => {
    const now = new Date(2026, 11, 16, 15, 0).getTime(); // Wednesday
    const at = (days: number, h = 9, m = 5) => new Date(2026, 11, 16 - days, h, m).getTime();
    expect(sidebarTimeLabel(at(0), now)).toBe("09:05");
    expect(sidebarTimeLabel(at(1), now)).toBe("昨天");
    expect(sidebarTimeLabel(at(3), now)).toBe("周日");
    expect(sidebarTimeLabel(at(10), now)).toBe("12-6");
  });
});
