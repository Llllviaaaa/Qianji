import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LlmRequest, StreamChunk } from "@qianji/llm";
import { PRIMARY_BOT_ID, type BotRosterEntry, type BotSnapshotResult, type ScheduleListResult, type SessionListResult } from "@qianji/protocol";
import { ScriptedProvider, textReply, toolReply } from "@qianji/testkit";
import { resolveBotHarnessDataDir } from "../packages/host/src/bot-migration.ts";
import { E2E_MODEL, startE2eHost, type E2eHost } from "../packages/host/test/e2e-host.ts";
import { connectHarness, type HarnessConnection } from "../src/lib/harnessClient";

const token = "example-multi-bot-token";
type Responder = (request: LlmRequest) => Iterable<StreamChunk> | AsyncIterable<StreamChunk>;

let dataDir: string;
let provider: ScriptedProvider;
let respond: Responder;
let e2e: E2eHost;
let rpc: HarnessConnection;
let updates: Array<{ reason: string; botId?: string; sessionId?: string }>;

async function start(): Promise<void> {
  provider = new ScriptedProvider(Array.from({ length: 200 }, () => (request: LlmRequest) => respond(request)));
  e2e = await startE2eHost({ dataDir, pageOrigin: "http://127.0.0.1:5173", token, provider });
  rpc = await connectHarness({ baseUrl: e2e.baseUrl, token }, { name: "test", version: "1" }, { rpcPath: "bot-rpc" });
  updates = [];
  rpc.onNotification((method, params) => {
    if (method === "bot/updated") updates.push(params as { reason: string });
  });
}

async function stop(): Promise<void> {
  rpc.close();
  await e2e.stop();
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "qianji-multi-bot-"));
  respond = () => textReply("好的");
  await start();
});

afterEach(async () => {
  await stop();
  rmSync(dataDir, { recursive: true, force: true });
});

const call = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> =>
  rpc.call(method, params) as Promise<T>;
const roster = async () => (await call<{ bots: BotRosterEntry[] }>("bot.roster.list")).bots;
const snapshot = (botId?: string) => call<BotSnapshotResult>("bot.getSnapshot", botId ? { botId } : {});
const isRunning = async (sessionId: string) => (await call<{ status: { running: boolean } }>("session.get", { sessionId })).status.running;
/** A new Bot speaks first; this waits for that opening, and forgets its requests. */
const create = async (displayName: string, extra: Record<string, unknown> = {}) => {
  const { bot } = await call<{ bot: BotRosterEntry }>("bot.roster.create", { displayName, ...extra });
  await until(async () => !(await isRunning(bot.mainSessionId)));
  provider.requests.length = 0;
  return bot;
};

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

async function say(sessionId: string, text: string): Promise<void> {
  await call("session.prompt", { sessionId, content: [{ type: "text", text }] });
  await until(async () => !(await isRunning(sessionId)));
}

/** The turn's own requests; reflection asks without the companion prompt. */
const systems = () => provider.requests.map((r) => r.system ?? "").filter((s) => s.includes("<companion_identity>"));

describe("several Bots", () => {
  it("lets a new Bot speak first, without a message from the user", async () => {
    respond = () => textReply("你好，我是代码审查。先告诉我要看哪个仓库？");
    const { bot } = await call<{ bot: BotRosterEntry }>("bot.roster.create", {
      displayName: "代码审查",
      firstChat: "先问用户要覆盖哪些仓库。",
    });
    await until(async () => !(await isRunning(bot.mainSessionId)));
    const opening = provider.requests.find((r) => (r.system ?? "").includes("<companion_identity>"));
    expect(JSON.stringify(opening?.messages)).toContain("先问用户要覆盖哪些仓库。");
    const { events } = await call<{ events: Array<{ type: string; data: unknown }> }>("session.subscribe", { sessionId: bot.mainSessionId });
    expect(events.filter((e) => e.type === "user")).toEqual([]);
    expect(JSON.stringify(events.filter((e) => e.type === "assistant"))).toContain("先告诉我要看哪个仓库？");

    // Without a first task it introduces itself and asks
    provider.requests.length = 0;
    const blank = (await call<{ bot: BotRosterEntry }>("bot.roster.create", { displayName: "空白" })).bot;
    await until(async () => !(await isRunning(blank.mainSessionId)));
    const intro = provider.requests.find((r) => (r.system ?? "").includes("<companion_identity>"));
    expect(JSON.stringify(intro?.messages)).toContain("介绍你是谁");
  });

  it("starts with the Bot that always existed and adds others beside it", async () => {
    const [primary, ...none] = await roster();
    expect(none).toEqual([]);
    expect(primary).toMatchObject({ id: PRIMARY_BOT_ID, isPrimary: true, archived: false, status: "idle" });
    expect((await snapshot()).botId).toBeUndefined();

    const bot = await create("代码审查", { purpose: "只看代码，不改代码。", avatarPreset: "kite-tide" });
    expect(bot).toMatchObject({ displayName: "代码审查", avatarPreset: "kite-tide", isPrimary: false, archived: false });
    expect(bot.mainSessionId).not.toBe(primary?.mainSessionId);
    expect(bot.botCwd).not.toBe(primary?.botCwd);

    const own = await snapshot(bot.id);
    expect(own).toMatchObject({ botId: bot.id, mainSessionId: bot.mainSessionId, profile: { displayName: "代码审查" } });
    expect(own.soulContent).toContain("只看代码，不改代码。");
    expect((await snapshot()).profile.displayName).toBe(primary?.displayName);
    expect((await roster()).map((b) => b.id)).toEqual([PRIMARY_BOT_ID, bot.id]);
  });

  it("gives each Bot its own persona, memory, chats and activity", async () => {
    const bot = await create("代码审查", { purpose: "只看代码，不改代码。" });
    const primary = await snapshot();
    const calls = [
      { id: "c1", name: "bot_remember_preference", args: { preference: "先说结论" } },
      { id: "c2", name: "desktop_memory", args: { action: "read" } },
    ];
    respond = (request) => {
      const next = (request.system ?? "").includes("<companion_identity>") ? calls.shift() : undefined;
      return next ? toolReply([next]) : textReply("好的");
    };
    await say(bot.mainSessionId, "记住我喜欢先听结论");
    expect(JSON.stringify(provider.requests[2]?.messages.at(-1))).toContain("先说结论");
    expect(systems()[0]).toContain("代码审查");
    expect(systems()[0]).toContain("只看代码，不改代码。");
    expect(systems()[0]).not.toContain("id=heartbeat");
    expect((await call<{ content: string }>("bot.memory.get", { botId: bot.id })).content).toContain("先说结论");
    expect((await call<{ content: string }>("bot.memory.get")).content).not.toContain("先说结论");

    await call("bot.sideChat.create", { botId: bot.id, title: "发布检查" });
    const own = await snapshot(bot.id);
    const other = await snapshot();
    expect(own.sideThreads.map((t) => t.title)).toEqual(["发布检查"]);
    expect(own.activityGroups.flatMap((g) => g.items).length).toBeGreaterThan(0);
    expect(other.sideThreads).toEqual([]);
    expect(other.activityGroups).toEqual(primary.activityGroups);

    provider.requests.length = 0;
    await say(primary.mainSessionId, "你好");
    // Its own persona is not the other Bot's; it only sees that Bot listed among the others
    expect(/<bot_soul>[\s\S]*<\/bot_soul>/.exec(systems()[0] ?? "")?.[0]).not.toContain("只看代码，不改代码。");
    expect(systems()[0]).toContain("<other_bots>");
    expect(systems()[0]).not.toContain("先说结论");
    expect(systems()[0]).toContain("id=heartbeat");
  });

  it("keeps the first Bot's chats its own when another Bot works in the same folder", async () => {
    const bot = await create("代码审查", { purpose: "只看代码，不改代码。" });
    const primary = await snapshot();
    await call("bot.configure", { botId: bot.id, workspaceDir: primary.botCwd });
    provider.requests.length = 0;
    await say(primary.mainSessionId, "你好");
    const soul = /<bot_soul>[\s\S]*<\/bot_soul>/.exec(systems()[0] ?? "")?.[0];
    expect(soul).toBeDefined();
    expect(soul).not.toContain("只看代码，不改代码。");
  });

  it("knows each added Bot's chats by what it recorded, not by a folder they share", async () => {
    const first = await create("代码审查", { purpose: "只看代码，不改代码。" });
    const second = await create("资讯助理", { purpose: "每天整理资讯。" });
    await call("bot.configure", { botId: second.id, workspaceDir: first.botCwd });
    const sideChat = await call<{ thread: { sessionId: string } }>("bot.sideChat.create", { botId: second.id });
    // Moving a Bot's folder moves its main chat to a new session.
    const { mainSessionId } = await snapshot(second.id);
    for (const sessionId of [mainSessionId, sideChat.thread.sessionId]) {
      provider.requests.length = 0;
      await say(sessionId, "你好");
      const soul = /<bot_soul>[\s\S]*<\/bot_soul>/.exec(systems()[0] ?? "")?.[0] ?? "";
      expect(soul).toContain("每天整理资讯。");
      expect(soul).not.toContain("只看代码，不改代码。");
    }
  });

  it("runs two Bots at once and says which one changed", async () => {
    const bot = await create("资讯助理");
    const primary = await snapshot();
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    respond = async function* () { await gate; yield* textReply("好的"); };
    updates.length = 0;
    for (const sessionId of [primary.mainSessionId, bot.mainSessionId]) {
      await call("session.prompt", { sessionId, content: [{ type: "text", text: "开始" }] });
    }
    await until(() => systems().length === 2);
    expect((await roster()).map((b) => b.status)).toEqual(["running", "running"]);
    release();
    await until(async () => (await roster()).every((b) => b.status === "idle"));
    await until(() => updates.filter((u) => u.reason === "turn-settled").length === 2);
    const settled = updates.filter((u) => u.reason === "turn-settled");
    expect(settled.find((u) => u.sessionId === bot.mainSessionId)?.botId).toBe(bot.id);
    expect(settled.find((u) => u.sessionId === primary.mainSessionId)?.botId).toBeUndefined();
  });

  it("queues an outward action with the Bot that asked for it", async () => {
    const bot = await create("代码审查");
    let asked = false;
    respond = (request) => {
      if (asked || !(request.system ?? "").includes("<companion_identity>")) return textReply("好的");
      asked = true;
      return toolReply([{ id: "c1", name: "bash", args: { command: "git push origin main" } }]);
    };
    await say(bot.mainSessionId, "推送");
    const own = (await snapshot(bot.id)).pendingApprovals;
    expect(own).toHaveLength(1);
    expect((await snapshot()).pendingApprovals).toEqual([]);
    expect((await roster()).map((b) => b.pendingApprovals)).toEqual([0, 1]);

    await expect(call("bot.approvals.resolve", { id: own[0]?.id, decision: "denied" })).rejects.toThrow();
    await call("bot.approvals.resolve", { botId: bot.id, id: own[0]?.id, decision: "denied" });
    expect((await snapshot(bot.id)).pendingApprovals).toEqual([]);
  });

  it("keeps a Bot's scheduled tasks, and their runs, with it", async () => {
    const bot = await create("资讯助理");
    let step = 0;
    respond = (request) => {
      if (!(request.system ?? "").includes("<companion_identity>")) return textReply("{}");
      step += 1;
      return step === 1
        ? toolReply([{ id: "c1", name: "bot_manage_schedule", args: { action: "create", name: "晨间简报", prompt: "整理简报", frequency: "daily" } }])
        : textReply("好的");
    };
    await say(bot.mainSessionId, "每天早上给我简报");
    const [task] = (await call<ScheduleListResult>("schedule.list")).tasks;
    expect(task).toMatchObject({ name: "晨间简报", scope: "bot", botId: bot.id, cwd: bot.botCwd, enabled: true });

    provider.requests.length = 0;
    await call("schedule.run", { id: task?.id });
    expect(systems()[0]).toContain("资讯助理");
    await until(async () => (await snapshot(bot.id)).sideThreads.some((t) => t.source === "scheduled"));
    expect((await snapshot()).sideThreads).toEqual([]);

    // Editing it from a form that does not know about Bots must not move it.
    await call("schedule.save", { task: { ...task, botId: undefined, name: "简报" } });
    expect((await call<ScheduleListResult>("schedule.list")).tasks[0]).toMatchObject({ name: "简报", botId: bot.id });

    await call("bot.roster.setArchived", { id: bot.id, archived: true });
    expect((await call<ScheduleListResult>("schedule.list")).tasks[0]?.enabled).toBe(false);
    await call("bot.roster.delete", { id: bot.id });
    expect((await call<ScheduleListResult>("schedule.list")).tasks).toEqual([]);
  });

  it("shares connectors and the computer, and leaves the patrol to the first Bot", async () => {
    const bot = await create("资讯助理");
    await call("bot.configure", { botId: bot.id, calendar: { leadMinutes: 42 } });
    expect((await snapshot()).connectorConfigs.calendar.leadMinutes).toBe(42);
    expect((await snapshot(bot.id)).connectorConfigs.calendar.leadMinutes).toBe(42);
    const state = JSON.parse(readFileSync(join(resolveBotHarnessDataDir(dataDir), "bots", bot.id, "state.json"), "utf8")) as Record<string, unknown>;
    expect(state).not.toHaveProperty("connectorConfigs");
    expect(state).not.toHaveProperty("virtualServer");

    expect((await snapshot()).features?.patrol).toBe(true);
    expect((await snapshot(bot.id)).features?.patrol).toBe(false);
    await expect(call("bot.patrol.runNow", { botId: bot.id })).rejects.toThrow("主动巡检");
    await expect(call("bot.configure", { botId: bot.id, pacing: { heartbeatEnabled: false } })).rejects.toThrow();
  });

  it("survives a restart", async () => {
    const bot = await create("代码审查", { purpose: "只看代码", model: E2E_MODEL });
    await say(bot.mainSessionId, "你好");
    await call("bot.roster.setArchived", { id: bot.id, archived: true });
    await stop();
    await start();
    expect((await roster()).at(1)).toMatchObject({ id: bot.id, displayName: "代码审查", archived: true, mainSessionId: bot.mainSessionId });
    await call("bot.roster.setArchived", { id: bot.id, archived: false });
    expect((await snapshot(bot.id)).modelConfig.primary).toEqual(E2E_MODEL);
    provider.requests.length = 0;
    await say(bot.mainSessionId, "还记得我吗");
    expect(systems()[0]).toContain("只看代码");
  });

  it("deletes a Bot with its chats, and keeps the files it made", async () => {
    const empty = await create("空的");
    const bot = await create("写作");
    const dir = join(resolveBotHarnessDataDir(dataDir), "bots");
    writeFileSync(join(bot.botCwd, "draft.md"), "草稿", "utf8");
    await call("bot.sideChat.create", { botId: bot.id, title: "临时" });

    expect(await call("bot.roster.delete", { id: empty.id })).not.toHaveProperty("keptWorkspace");
    expect(existsSync(join(dir, empty.id))).toBe(false);
    const res = await call<{ bots: BotRosterEntry[]; keptWorkspace?: string }>("bot.roster.delete", { id: bot.id });
    expect(res.bots.map((b) => b.id)).toEqual([PRIMARY_BOT_ID]);
    expect(res.keptWorkspace).toBe(bot.botCwd);
    expect(existsSync(join(bot.botCwd, "draft.md"))).toBe(true);
    expect(existsSync(join(dir, bot.id, "state.json"))).toBe(false);
    const { sessions } = await call<SessionListResult>("session.list", { includeArchived: true });
    expect(sessions.some((s) => s.id === bot.mainSessionId)).toBe(false);
    await expect(snapshot(bot.id)).rejects.toThrow("已不存在");
  });

  it("stops a turn in progress before deleting its Bot", async () => {
    const bot = await create("写作");
    respond = async function* () { await new Promise((resolve) => setTimeout(resolve, 400)); yield* textReply("好的"); };
    await call("session.prompt", { sessionId: bot.mainSessionId, content: [{ type: "text", text: "开始" }] });
    await until(() => systems().length === 1);
    await call("bot.roster.delete", { id: bot.id });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(existsSync(join(resolveBotHarnessDataDir(dataDir), "bots", bot.id))).toBe(false);
  });

  it("refuses what would harm the first Bot or name nothing", async () => {
    await expect(call("bot.roster.delete", { id: PRIMARY_BOT_ID })).rejects.toThrow("不能归档或删除");
    await expect(call("bot.roster.setArchived", { id: PRIMARY_BOT_ID, archived: true })).rejects.toThrow("不能归档或删除");
    await expect(create("   ")).rejects.toThrow();
    await expect(create("长".repeat(41))).rejects.toThrow("40");
  });

  it("leaves an unreadable roster alone instead of writing over it", async () => {
    await stop();
    const file = join(resolveBotHarnessDataDir(dataDir), "bot", "roster.json");
    writeFileSync(file, "{ broken", "utf8");
    await start();
    expect(await roster()).toHaveLength(1);
    // The list says why the added Bots are missing
    expect((await call<{ damaged?: string }>("bot.roster.list")).damaged).toEqual(expect.any(String));
    await expect(create("新的")).rejects.toThrow("roster.json");
    expect(readFileSync(file, "utf8")).toBe("{ broken");
  });
});
