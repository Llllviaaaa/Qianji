/** Group chats: who answers, @mentions, Bots calling on each other, and the pause that stops them. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LlmRequest, StreamChunk } from "@qianji/llm";
import { BOT_GROUP_HOP_LIMIT, mentionedNames, type BotReplyNotice, type BotGroupInfo, type BotGroupSearchHit, type BotGroupView, type BotRosterEntry, type BotSnapshotResult } from "@qianji/protocol";
import { ScriptedProvider, textReply } from "@qianji/testkit";
import { E2E_MODEL, startE2eHost, type E2eHost } from "../packages/host/test/e2e-host.ts";
import { connectHarness, type HarnessConnection } from "../src/lib/harnessClient";

const token = "example-bot-groups-token";
type Responder = (request: LlmRequest) => Iterable<StreamChunk> | AsyncIterable<StreamChunk>;

let dataDir: string;
let provider: ScriptedProvider;
let respond: Responder;
let e2e: E2eHost;
let rpc: HarnessConnection;
let replies: BotReplyNotice[];

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "qianji-bot-groups-"));
  respond = () => textReply("好的");
  provider = new ScriptedProvider(Array.from({ length: 300 }, () => (request: LlmRequest) => respond(request)));
  e2e = await startE2eHost({ dataDir, pageOrigin: "http://127.0.0.1:5173", token, provider });
  rpc = await connectHarness({ baseUrl: e2e.baseUrl, token }, { name: "test", version: "1" }, { rpcPath: "bot-rpc" });
  replies = [];
  rpc.onNotification((method, params) => {
    if (method === "bot/replied") replies.push(params as BotReplyNotice);
  });
});

afterEach(async () => {
  rpc.close();
  await e2e.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

const call = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => rpc.call(method, params) as Promise<T>;
const isRunning = async (sessionId: string) => (await call<{ status: { running: boolean } }>("session.get", { sessionId })).status.running;

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

async function create(displayName: string): Promise<BotRosterEntry> {
  const { bot } = await call<{ bot: BotRosterEntry }>("bot.roster.create", { displayName, purpose: `${displayName}负责的事。` });
  await until(async () => !(await isRunning(bot.mainSessionId)));
  return bot;
}

const whose = (request: LlmRequest) => /你是「([^」]+)」/.exec(request.system ?? "")?.[1];
const isChat = (request: LlmRequest) => (request.system ?? "").includes("<companion_identity>");
const lastText = (request: LlmRequest) => JSON.stringify(request.messages.at(-1));

async function group(id: string): Promise<BotGroupView> {
  return (await call<{ group: BotGroupView }>("bot.group.get", { id })).group;
}

async function quiet(id: string): Promise<BotGroupView> {
  await until(async () => {
    const g = await group(id);
    return g.speaking === undefined && (g.queued ?? []).length === 0;
  });
  return group(id);
}

async function send(id: string, text: string): Promise<BotGroupView> {
  await call("bot.group.send", { id, text });
  return quiet(id);
}

/** Who spoke, in order, after the user's messages. */
const speakers = (g: BotGroupView) => g.messages.filter((m) => m.from !== "user").map((m) => m.name);

let primaryId: string;
let reviewer: BotRosterEntry;
let writer: BotRosterEntry;

async function setUp(reply?: Record<string, unknown>): Promise<string> {
  primaryId = (await call<BotSnapshotResult>("bot.getSnapshot")).botId ?? "main";
  const { bots } = await call<{ bots: BotRosterEntry[] }>("bot.roster.list");
  primaryId = bots.find((b) => b.isPrimary)?.id ?? primaryId;
  reviewer = await create("代码审查");
  writer = await create("写作搭档");
  provider.requests.length = 0;
  respond = (request) => (isChat(request) ? textReply(`${whose(request) ?? ""}收到`) : textReply("{}"));
  const { group: made } = await call<{ group: BotGroupInfo }>("bot.group.create", {
    name: "周报小组", memberIds: [reviewer.id, writer.id, primaryId], ...(reply ? { reply } : {}),
  });
  return made.id;
}

describe("mentions", () => {
  it("finds the members named with @, longest name first, and @所有人", () => {
    expect(mentionedNames("@代码审查 和 @写作搭档 看看", ["写作", "写作搭档", "代码审查"])).toEqual(["代码审查", "写作搭档"]);
    expect(mentionedNames("@所有人 早", ["A"])).toEqual(["所有人"]);
    expect(mentionedNames("@everyone hi", ["A"])).toEqual(["所有人"]);
    expect(mentionedNames("邮件 a@b.com", ["A"])).toEqual([]);
  });
});

describe("group chats", () => {
  it("lets the first Bot answer by default, and only the Bots named when a message names some", async () => {
    const id = await setUp();
    expect((await group(id)).reply).toEqual({ mode: "bot", botId: reviewer.id });

    expect(speakers(await send(id, "大家好"))).toEqual(["代码审查"]);
    expect(speakers(await send(id, "@写作搭档 写个开头"))).toEqual(["代码审查", "写作搭档"]);

    const all = await send(id, "@所有人 各说一句");
    expect(speakers(all).slice(2)).toEqual(["代码审查", "写作搭档", "千机"]);
    // Each reads what was said since it last spoke, the replies before it included
    const qianji = provider.requests.filter((r) => isChat(r) && whose(r) === "千机").at(-1);
    expect(lastText(qianji as LlmRequest)).toContain("写作搭档：写作搭档收到");
    expect(lastText(qianji as LlmRequest)).toContain("群聊「周报小组」");

    const listed = await call<{ groups: BotGroupInfo[] }>("bot.group.list");
    expect(listed.groups[0]?.snippet).toBe("千机：千机收到");
    // The group's chats stay out of each Bot's own list
    const own = await call<BotSnapshotResult>("bot.getSnapshot", { botId: reviewer.id });
    expect(own.sideThreads).toHaveLength(0);
  });

  it("finds group messages newest first, and names the chats groups keep so other searches leave them out", async () => {
    const id = await setUp();
    await send(id, "周五前交周报");
    await send(id, "@写作搭档 周报写个开头");
    const { hits, chats } = await call<{ hits: BotGroupSearchHit[]; chats: string[] }>("bot.group.search", { query: "周报" });
    expect(hits.map((h) => `${h.name}：${h.snippet}`)).toEqual(["你：@写作搭档 周报写个开头", "你：周五前交周报"]);
    expect(hits[0]).toMatchObject({ groupId: id, groupName: "周报小组" });
    // The group's name finds its latest message
    const named = await call<{ hits: BotGroupSearchHit[] }>("bot.group.search", { query: "周报小组" });
    expect(named.hits.map((h) => h.snippet)).toEqual(["写作搭档收到"]);
    expect((await call<{ hits: BotGroupSearchHit[] }>("bot.group.search", { query: "没有这句" })).hits).toEqual([]);
    expect(chats).toHaveLength(2);
    expect(new Set(chats).size).toBe(2);
  });

  it("says why no one answers when the Bot that replies by default is archived, once in a row", async () => {
    const id = await setUp();
    await call("bot.roster.setArchived", { id: reviewer.id, archived: true });
    const note = "默认回复的 Bot 已归档，这条消息没有人回复。用 @名称 叫其他成员，或在「回复」里换一个。";
    await send(id, "有人吗");
    const g = await send(id, "还在吗");
    expect(g.messages.map((m) => m.text)).toEqual(["有人吗", note, "还在吗"]);
    expect(g.reply).toEqual({ mode: "bot", botId: reviewer.id });
    // Naming a member still works
    expect(speakers(await send(id, "@写作搭档 你来"))).toEqual(["群组", "写作搭档"]);
  });

  it("asks a Bot again for a failed reply, which it answers rereading what it missed", async () => {
    const id = await setUp();
    await send(id, "大家好");
    respond = (request) => (isChat(request) ? textReply(whose(request) === "代码审查" ? "" : "好") : textReply("{}"));
    const failed = await send(id, "周五前交周报");
    const bad = failed.messages.at(-1);
    // An empty turn fails; it does not repeat what the Bot said before
    expect(bad).toMatchObject({ from: reviewer.id, failed: true, text: "（没有回答。）" });
    await expect(call("bot.group.retry", { id, messageId: failed.messages[0]?.id })).rejects.toThrow("只有没答上的回复");

    respond = (request) => (isChat(request) ? textReply(`${whose(request) ?? ""}收到`) : textReply("{}"));
    await call("bot.group.retry", { id, messageId: bad?.id });
    const g = await quiet(id);
    expect(g.messages.map((m) => m.text)).toEqual(["大家好", "代码审查收到", "周五前交周报", "代码审查收到"]);
    const again = provider.requests.filter((r) => isChat(r) && whose(r) === "代码审查").at(-1);
    expect(lastText(again as LlmRequest)).toContain("重新回复");
    expect(lastText(again as LlmRequest)).toContain("用户：周五前交周报");
    await expect(call("bot.group.retry", { id, messageId: bad?.id })).rejects.toThrow("已不存在");
  });

  it("calls the Bot that is answering again for a message sent meanwhile", async () => {
    const id = await setUp();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let first = true;
    respond = (request) => {
      if (!isChat(request)) return textReply("{}");
      if (whose(request) === "代码审查" && first) {
        first = false;
        return (async function* () {
          yield { type: "text-delta" as const, index: 0, text: "先看第一条" };
          await held;
          yield { type: "finish" as const, reason: "stop" as const };
        })();
      }
      return textReply(`${whose(request) ?? ""}收到`);
    };
    await call("bot.group.send", { id, text: "第一条" });
    await until(async () => (await group(id)).speaking === reviewer.id);
    await call("bot.group.send", { id, text: "第二条" });
    release();
    const g = await quiet(id);
    expect(speakers(g)).toEqual(["代码审查", "代码审查"]);
    const again = provider.requests.filter((r) => isChat(r) && whose(r) === "代码审查").at(-1);
    expect(lastText(again as LlmRequest)).toContain("用户：第二条");
  });

  it("stops a reply cut short without passing the turn on, and marks it failed", async () => {
    const id = await setUp();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    respond = (request) => {
      if (!isChat(request)) return textReply("{}");
      if (whose(request) !== "代码审查") return textReply("不该轮到我");
      return (async function* () {
        yield { type: "text-delta" as const, index: 0, text: "@写作搭档 请看第" };
        await held;
        yield { type: "text-delta" as const, index: 0, text: "二段" };
        yield { type: "finish" as const, reason: "stop" as const };
      })();
    };
    await call("bot.group.send", { id, text: "开始" });
    await until(() => provider.requests.some((r) => isChat(r) && whose(r) === "代码审查"));
    await new Promise((resolve) => setTimeout(resolve, 150));
    // 停止 waits for the turn to end, which waits for the held reply
    const stopping = call("bot.group.stop", { id });
    await until(async () => (await group(id)).speaking === reviewer.id);
    release();
    await stopping;
    const g = await quiet(id);
    expect(g.messages.at(-1)).toMatchObject({ from: reviewer.id, failed: true });
    expect(g.messages.at(-1)?.text).toContain("（已停止）");
    expect(provider.requests.some((r) => isChat(r) && whose(r) === "写作搭档")).toBe(false);
  });

  it("leaves a group as it was when an update is refused", async () => {
    const id = await setUp();
    await expect(call("bot.group.update", { id, name: "新名字", memberIds: [reviewer.id] })).rejects.toThrow("至少要有 2 个");
    expect((await group(id)).name).toBe("周报小组");
  });

  it("takes images with a message, shows them to the Bot that answers, and deletes them with the group", async () => {
    // The model the Bots run on is listed as reading images
    Object.assign(provider, {
      listModels: async () => [{ id: E2E_MODEL.model, input: ["text", "image"] }],
    });
    const id = await setUp();
    const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
    await expect(call("bot.group.send", { id, text: "看", images: [{ mimeType: "text/plain", data: png }] })).rejects.toThrow("只支持");
    const five = Array.from({ length: 5 }, () => ({ mimeType: "image/png", data: png }));
    await expect(call("bot.group.send", { id, text: "看", images: five })).rejects.toThrow("最多 4 张");

    await call("bot.group.send", { id, text: "", images: [{ mimeType: "image/png", data: png, name: "截图.png" }] });
    const g = await quiet(id);
    const sent = g.messages[0];
    // Before anyone answers, the sidebar shows the image as [图片]; afterwards the reply
    expect(g.snippet).not.toBe("你：");
    expect(sent).toMatchObject({ from: "user", text: "", images: [{ mimeType: "image/png", name: "截图.png" }] });
    const asked = provider.requests.filter((r) => isChat(r) && whose(r) === "代码审查").at(-1);
    const content = JSON.stringify(asked?.messages.at(-1));
    expect(content).toContain("（附图 1 张）");
    expect(content).toContain(`"type":"image"`);
    const image = sent?.images?.[0];
    expect(await call("bot.group.image", { id, imageId: image?.id })).toEqual({ mimeType: "image/png", data: png });

    const folder = join(dataDir, "bot-harness", "bot", "group-files", id);
    expect(existsSync(folder)).toBe(true);
    await call("bot.group.delete", { id });
    expect(existsSync(folder)).toBe(false);
  });

  it("tells the window of each reply posted in the group, and not of the chats kept for it", async () => {
    const id = await setUp();
    await call("bot.group.send", { id, text: "大家好" });
    await quiet(id);
    await until(() => replies.some((r) => r.groupId === id));
    expect(replies.filter((r) => r.groupId === id)).toEqual([
      expect.objectContaining({ where: "周报小组", botName: "代码审查", text: "代码审查收到" }),
    ]);
    // Each new Bot's greeting in its own chat is told of too; nothing from the chats the group keeps
    const own = [reviewer.mainSessionId, writer.mainSessionId, (await call<BotSnapshotResult>("bot.getSnapshot")).mainSessionId];
    expect(replies.filter((r) => r.sessionId !== undefined && !own.includes(r.sessionId))).toEqual([]);
  });

  it("tells a Bot whose model cannot read images that one was sent, without sending it", async () => {
    const id = await setUp();
    const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
    await call("bot.group.send", { id, text: "看图", images: [{ mimeType: "image/png", data: png }] });
    await quiet(id);
    const asked = provider.requests.filter((r) => isChat(r) && whose(r) === "代码审查").at(-1);
    const content = JSON.stringify(asked?.messages.at(-1));
    expect(content).toContain("（附图 1 张）");
    expect(content).toContain("不能看图");
    expect(content).not.toContain(`"type":"image"`);
  });

  it("does not post for a Bot taken out of the group while it answers", async () => {
    const id = await setUp();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    respond = (request) => {
      if (!isChat(request)) return textReply("{}");
      return (async function* () {
        await held;
        yield { type: "text-delta" as const, index: 0, text: "说完了" };
        yield { type: "finish" as const, reason: "stop" as const };
      })();
    };
    await call("bot.group.send", { id, text: "问一下" });
    await until(() => provider.requests.some((r) => isChat(r) && whose(r) === "代码审查"));
    const info = (await call<{ groups: BotGroupInfo[] }>("bot.group.list")).groups.find((g) => g.id === id);
    const others = info?.memberIds.filter((m) => m !== info.memberIds[0]) ?? [];
    const removing = call("bot.group.update", { id, memberIds: others });
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await removing;
    const g = await quiet(id);
    expect(g.messages.filter((m) => m.from === info?.memberIds[0])).toEqual([]);
  });

  it("offers a Bot in a group bot_ask but not bot_handoff, whose result could not come back to the group", async () => {
    const id = await setUp();
    await send(id, "大家好");
    const turn = provider.requests.find((r) => isChat(r) && lastText(r).includes("群聊「周报小组」"));
    const names = turn?.tools?.map((t) => t.name) ?? [];
    expect(names).toContain("bot_ask");
    expect(names).not.toContain("bot_handoff");
  });

  it("passes the turn when a Bot names another, and pauses after too many in a row", async () => {
    const id = await setUp({ mode: "all" });
    // Each Bot hands to the next one round the table
    respond = (request) => {
      if (!isChat(request)) return textReply("{}");
      const next = { 代码审查: "写作搭档", 写作搭档: "千机", 千机: "代码审查" }[whose(request) ?? "千机"] ?? "千机";
      return textReply(`交给 @${next}`);
    };
    const g = await send(id, "@代码审查 开始");
    expect(speakers(g)).toHaveLength(BOT_GROUP_HOP_LIMIT + 2);
    expect(g.messages.at(-1)).toMatchObject({ from: "system", text: `已在 ${BOT_GROUP_HOP_LIMIT} 次移交后暂停。回复即可继续。` });
    expect(g.paused).toBe(true);

    respond = (request) => (isChat(request) ? textReply("好") : textReply("{}"));
    const resumed = await send(id, "@千机 继续");
    expect(resumed.paused).toBe(false);
    expect(resumed.messages.at(-1)).toMatchObject({ name: "千机", text: "好" });
  });

  it("answers only when named in a mentions-only group, and falls back to it when the default Bot leaves", async () => {
    const id = await setUp();
    await call("bot.group.update", { id, memberIds: [writer.id, primaryId] });
    expect((await group(id)).reply).toEqual({ mode: "mentions" });
    const g = await send(id, "有人吗");
    expect(g.messages.at(-1)).toMatchObject({ from: "system" });
    expect(speakers(g)).toEqual(["群组"]);
    await expect(call("bot.group.update", { id, memberIds: [writer.id] })).rejects.toThrow("至少要有 2 个");
    await expect(call("bot.group.create", { name: "x", memberIds: [writer.id, "nope"] })).rejects.toThrow("已不存在");
    await call("bot.group.delete", { id });
    expect((await call<{ groups: BotGroupInfo[] }>("bot.group.list")).groups).toHaveLength(0);
  });
});

describe("the chats a group keeps for its Bots", () => {
  it("lets a Bot that missed a lot read only the latest messages, and says how many it skipped", async () => {
    const id = await setUp({ mode: "mentions" });
    for (let i = 1; i <= 35; i += 1) await call("bot.group.send", { id, text: `第 ${i} 条` });
    const g = await send(id, "@代码审查 总结一下");
    expect(g.messages.filter((m) => m.from === "system")).toHaveLength(1);
    const read = lastText(provider.requests.filter((r) => isChat(r) && whose(r) === "代码审查").at(-1) as LlmRequest);
    expect(read).toContain("更早的 6 条略去");
    expect(read).toContain("第 35 条");
    expect(read).not.toContain("第 6 条");
  });

  it("deletes a Bot's chat for the group when it leaves, and all of them with the group", async () => {
    const id = await setUp({ mode: "all" });
    await send(id, "大家好");
    const backing = () => {
      const file = JSON.parse(readFileSync(join(dataDir, "bot-harness", "bot", "groups.json"), "utf8")) as { groups: Array<{ backing: Record<string, string> }> };
      return file.groups[0]?.backing ?? {};
    };
    const chats = backing();
    expect(Object.keys(chats)).toHaveLength(3);
    const exists = (sessionId: string | undefined) =>
      call("session.get", { sessionId }).then(() => true, () => false);

    await call("bot.group.update", { id, memberIds: [writer.id, primaryId] });
    expect(Object.keys(backing())).toEqual(expect.not.arrayContaining([reviewer.id]));
    expect(await exists(chats[reviewer.id])).toBe(false);
    expect(await exists(chats[writer.id])).toBe(true);

    await call("bot.group.delete", { id });
    expect(await exists(chats[writer.id])).toBe(false);
    expect(await exists(chats[primaryId])).toBe(false);
  });
});

describe("the group form and composer", () => {
  it("defaults the reply to the first Bot picked, and falls back to mentions when the picked Bot leaves", async () => {
    const { effectiveReply } = await import("../src/builtin-plugins/bot-mode/BotGroupDialog");
    expect(effectiveReply(null, ["b", "a"])).toBe("bot:b");
    expect(effectiveReply(null, [])).toBe("mentions");
    expect(effectiveReply("bot:a", ["b", "a"])).toBe("bot:a");
    expect(effectiveReply("bot:a", ["b"])).toBe("mentions");
    expect(effectiveReply("all", ["b"])).toBe("all");
  });

  it("shows only what the Bot has written since the group's last message to it", async () => {
    const { liveText } = await import("../src/builtin-plugins/bot-mode/BotGroupChat");
    expect(liveText([
      { role: "user", content: "上一条" },
      { role: "assistant", content: "上一条的回答" },
      { role: "user", content: "新消息" },
      { role: "assistant", content: "<think>想想</think>写到" },
      { role: "assistant", content: "" },
    ])).toBe("写到");
    expect(liveText([{ role: "assistant", content: "旧回答" }, { role: "user", content: "新消息" }])).toBe("");
  });

  it("finds the @ being typed at the caret", async () => {
    const { mentionAt } = await import("../src/builtin-plugins/bot-mode/botGroups");
    expect(mentionAt("你好 @代码", 7)).toEqual({ query: "代码", start: 3 });
    expect(mentionAt("@代码审查 看看", 9)).toBeNull();
    expect(mentionAt("没有", 2)).toBeNull();
  });
});
