/** The client keeps Bots apart: calls, answers, drafts, schedules and snapshots belong to the one they were made for. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BotRpcClient } from "@qianji/client";
import type { BotRosterEntry, BotSnapshotResult, ScheduledTaskInfo } from "@qianji/protocol";
import { FALLBACK_BOT_SNAPSHOT } from "../src/builtin-plugins/bot-mode/botFallbackData";
import { guardedBotRpc, refreshBotSnapshot } from "../src/builtin-plugins/bot-mode/botFeatureRpc";
import { activeBotId, applyRoster, botRosterStore, isOpening, refreshRoster, switchBot } from "../src/builtin-plugins/bot-mode/botRoster";
import { BotSwitchedError } from "../src/builtin-plugins/bot-mode/botScope";
import { applyScheduleTaskNotification, syncBotScheduledTasks } from "../src/builtin-plugins/bot-mode/botScheduleStore";
import { BOT_TEMPLATES } from "../src/builtin-plugins/bot-mode/botTemplates";
import {
  applyBotActionSnapshot, botDataStore, botUiStore, mainChatDraft, patchBotUi, updateBotDraft,
} from "../src/builtin-plugins/bot-mode/botUiAtoms";

const features = {
  memory: true, soul: true, schedule: true, patrol: true, files: true, liveView: true, feed: true, ideas: true,
  goals: true, spaces: true, reflection: true, inbox: true,
} as NonNullable<BotSnapshotResult["features"]>;

const entry = (id: string, over: Partial<BotRosterEntry> = {}): BotRosterEntry => ({
  id, isPrimary: id === "main", archived: false, createdAt: 1, updatedAt: 1, status: "idle", pendingApprovals: 0,
  displayName: id, avatarPreset: "comet", mainSessionId: `${id}-chat`, botCwd: `/bots/${id}`, ...over,
});
const main = entry("main");
const review = entry("bot-review");
const news = entry("bot-news");

const snapshotOf = (bot: BotRosterEntry): BotSnapshotResult => ({
  ...FALLBACK_BOT_SNAPSHOT, ...(bot.isPrimary ? {} : { botId: bot.id }),
  features: { ...features, patrol: bot.isPrimary },
  mainSessionId: bot.mainSessionId, botCwd: bot.botCwd, profile: { displayName: bot.displayName, avatarPreset: "comet" },
});

function client(answer: (method: string, params: Record<string, unknown>) => unknown) {
  const call = vi.fn(async (method: string, params: Record<string, unknown> = {}) => answer(method, params));
  const rpc = {
    call, onNotification: () => () => undefined, subscribe: () => () => undefined, getSnapshot: () => ({ connected: true }),
  } as unknown as BotRpcClient;
  return { call, rpc };
}

beforeEach(() => {
  applyRoster([main]);
  botDataStore.set(snapshotOf(main));
  patchBotUi({ activeSessionId: null, composerDraft: "", savedDrafts: new Map(), scheduledTasks: [] });
});

describe("switching Bots", () => {
  it("names the Bot on screen in its calls, and leaves the first one unnamed", async () => {
    const { call, rpc } = client(() => ({ ok: true }));
    const guarded = guardedBotRpc(rpc);
    await guarded.call("bot.goals.list" as never, { a: 1 } as never);
    switchBot(review);
    await guarded.call("bot.goals.list" as never, { a: 1 } as never);
    await guarded.call("bot.updateProfile", { botId: "bot-news", displayName: "x" } as never);
    await guarded.call("schedule.list", {});
    expect(call.mock.calls.map(([, params]) => params)).toEqual([
      { a: 1 }, { botId: "bot-review", a: 1 }, { botId: "bot-news", displayName: "x" }, {},
    ]);
  });

  it("rejects the answer of a Bot the user has left", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { rpc } = client(() => new Promise((resolve) => { finish = resolve; }));
    const pending = guardedBotRpc(rpc).call("bot.updateProfile", { displayName: "x" });
    const outcome = expect(pending).rejects.toBeInstanceOf(BotSwitchedError);
    switchBot(review);
    finish({ profile: {} });
    await outcome;
  });

  it("drops snapshots of another Bot, whether read or answered by an action", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { rpc } = client(() => new Promise((resolve) => { finish = resolve; }));
    const reading = refreshBotSnapshot(rpc);
    switchBot(review);
    finish(snapshotOf(main));
    await reading;
    applyBotActionSnapshot({ ...snapshotOf(main), soulContent: "other" });
    expect(activeBotId()).toBe("bot-review");
    expect(botDataStore.get().mainSessionId).toBe("bot-review-chat");
    expect(botDataStore.get().soulContent).not.toBe("other");
  });

  it("keeps each main chat's draft, also when an upload ends after the switch", () => {
    patchBotUi({ composerDraft: "for main" });
    switchBot(review);
    expect(botUiStore.get()).toMatchObject({ composerDraft: "", activeSessionId: "bot-review-chat" });
    patchBotUi({ composerDraft: "for review" });
    updateBotDraft(null, () => ({ composerDraft: "for main, done" }));
    expect(botUiStore.get().composerDraft).toBe("for review");
    switchBot(news);
    expect(botUiStore.get().composerDraft).toBe("");
    switchBot(review);
    patchBotUi({ activeSessionId: "some-channel" });
    expect(mainChatDraft(botUiStore.get())?.composerDraft).toBe("for review");
    switchBot(main);
    expect(botUiStore.get()).toMatchObject({ composerDraft: "for main, done", activeSessionId: null });
  });

  it("does not carry one Bot's work or the first Bot's patrol over to the next", () => {
    botDataStore.set({
      ...snapshotOf(main), soulContent: "main soul", goals: [{ id: "g" }] as never, pendingApprovals: [{ id: "a" }] as never,
    });
    switchBot(review);
    expect(botDataStore.get()).toMatchObject({ soulContent: "", goals: [], pendingApprovals: [], botCwd: "/bots/bot-review" });
    expect(botDataStore.get().features?.patrol).toBe(false);
    expect(botDataStore.get().features?.schedule).toBe(true);
  });

  it("follows the main chat of an added Bot when its id changes, without losing the draft", () => {
    switchBot(review);
    patchBotUi({ composerDraft: "keep" });
    botDataStore.set((prev) => ({ ...prev, mainSessionId: "renewed" }));
    expect(botUiStore.get()).toMatchObject({ activeSessionId: "renewed", composerDraft: "keep" });
  });

  it("goes back to the first Bot when the one on screen is archived or deleted", () => {
    switchBot(review);
    expect(applyRoster([main, review])).toBe(false);
    expect(applyRoster([main, { ...review, archived: true }])).toBe(true);
    expect(activeBotId()).toBe("main");
    switchBot(news);
    expect(applyRoster([main])).toBe(true);
    expect(activeBotId()).toBe("main");
  });
});

describe("the roster", () => {
  it("drops a list read before a newer one was taken, so a deleted Bot does not come back", async () => {
    let answer = (_bots: BotRosterEntry[]) => {};
    const pending = new Promise<{ bots: BotRosterEntry[] }>((resolve) => { answer = (bots) => resolve({ bots }); });
    const { rpc } = client((method) => (method === "bot.roster.list" ? pending : snapshotOf(main)));
    applyRoster([main, review]);
    const reading = refreshRoster(rpc);
    // The delete answers first, with the list without the Bot
    applyRoster([main]);
    answer([main, review]);
    await reading;
    expect(botRosterStore.get()?.map((b) => b.id)).toEqual(["main"]);
  });

  it("knows a Bot's stand-in snapshot from its own, so its settings are read from the Host", () => {
    switchBot(news);
    expect(isOpening(botDataStore.get())).toBe(true);
    botDataStore.set(snapshotOf(news));
    expect(isOpening(botDataStore.get())).toBe(false);
  });
});

describe("schedules", () => {
  it("lists only the tasks of the Bot on screen", () => {
    const task = (id: string, botId?: string) =>
      ({ id, name: id, scope: "bot", enabled: true, ...(botId ? { botId } : {}) }) as ScheduledTaskInfo;
    const ids = () => botUiStore.get().scheduledTasks.map((item) => item.id);
    const all = [task("m"), task("r", "bot-review"), { ...task("agent"), scope: "agent" as const }];
    syncBotScheduledTasks(all);
    expect(ids()).toEqual(["heartbeat", "m"]);
    switchBot(review);
    expect(ids()).toEqual([]);
    syncBotScheduledTasks(all);
    expect(ids()).toEqual(["r"]);
    applyScheduleTaskNotification({ id: "m2", task: task("m2") } as never);
    applyScheduleTaskNotification({ id: "r2", task: task("r2", "bot-review") } as never);
    expect(ids()).toEqual(["r", "r2"]);
  });
});

it("gives every template a name that fits and a purpose", () => {
  for (const template of BOT_TEMPLATES) {
    expect(template.name.length).toBeLessThanOrEqual(40);
    expect(template.purpose.trim()).not.toBe("");
  }
});
