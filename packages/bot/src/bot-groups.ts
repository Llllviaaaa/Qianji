/**
 * Group chats (`<dataDir>/bot/groups.json`). The room is the group's own list of messages;
 * each member answers in a chat of its own that the group keeps for it, out of the Bot's
 * chat list, and reads there what was said since it last spoke. Members answer one after
 * another, so each sees the replies before it. A Bot calls on another with `@name`; after
 * `BOT_GROUP_HOP_LIMIT` such calls without the user, the group pauses until the user speaks.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "@qianji/kernel";
import {
  BOT_GROUP_EVERYONE, BOT_GROUP_HOP_LIMIT, BOT_GROUP_MIN_MEMBERS, errorMessage, isRecord, mentionedNames,
  type BotGroupInfo, type BotGroupMessage, type BotGroupSearchHit, type BotGroupReply, type BotGroupView, type BotReplyNotice,
} from "@qianji/protocol";
import type { Sessions } from "@qianji/session";
import { checkUploads, GroupFiles } from "./bot-group-files.ts";
import { lastAnswer, type BotPeer, type PeerHarness } from "./bot-peers.ts";
import { runAsBot } from "./bot-scope.ts";
import { ensureBotFullAccessPermission } from "./store-actions.ts";

const MAX_GROUPS = 50;
const MAX_NAME = 40;
const MAX_TEXT = 20_000;
const KEPT_MESSAGES = 1_000;
/** Images a Bot is shown in one turn, the newest first. */
const SHOWN_IMAGES = 4;
/** A member that has missed more than this reads the latest ones and is told how many it skipped. */
const READ_AT_MOST = 30;

interface GroupRecord {
  id: string;
  name: string;
  memberIds: string[];
  reply: BotGroupReply;
  createdAt: number;
  updatedAt: number;
  messages: BotGroupMessage[];
  /** Each member's chat for this group. */
  backing: Record<string, string>;
  /** How many of the group's messages each member has read. */
  seen: Record<string, number>;
  /** Where each member's last turn started reading, to read it again on a retry. */
  readFrom?: Record<string, number>;
  /** Calls between Bots since the user last spoke. */
  hops: number;
  paused?: boolean;
}

interface Turns {
  queue: string[];
  /** Set by 停止 for the turn under way. */
  stopped?: boolean;
  /** Bots asked again for a reply that failed. */
  retrying: Set<string>;
  speaking?: string;
  draining?: Promise<void>;
}

export interface BotGroupsDeps {
  dir: string;
  sessions: Sessions;
  harness: () => PeerHarness;
  inUse(): Promise<BotPeer[]>;
  defaultModel: () => { provider: string; model: string } | undefined;
  /** Whether this model may be sent images; without it, none are sent. */
  seesImages?(model: { provider: string; model: string }): Promise<boolean>;
  notify(reason: string, extra?: Record<string, unknown>): void;
  replied?(notice: BotReplyNotice): void; // a member's reply, posted in full
}

function readGroups(file: string): GroupRecord[] {
  if (!existsSync(file)) return [];
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.groups)) throw new Error("无法识别 groups.json 的版本");
  return raw.groups.filter((g): g is GroupRecord =>
    isRecord(g) && typeof g.id === "string" && typeof g.name === "string" && Array.isArray(g.memberIds) && Array.isArray(g.messages));
}

/** Whom a message calls on: the members it names, or else the group's reply setting. */
export function respondersFor(text: string, members: readonly BotPeer[], reply: BotGroupReply, except?: string): string[] {
  const named = mentionedNames(text, members.map((m) => m.name));
  const ids = named.includes(BOT_GROUP_EVERYONE)
    ? members.map((m) => m.id)
    : members.filter((m) => named.includes(m.name)).map((m) => m.id);
  if (ids.length > 0 || except !== undefined) return ids.filter((id) => id !== except);
  if (reply.mode === "all") return members.map((m) => m.id);
  if (reply.mode === "bot" && members.some((m) => m.id === reply.botId)) return [reply.botId];
  return [];
}

export class BotGroups {
  private readonly file: string;
  private records: GroupRecord[] = [];
  private damaged: string | undefined;
  private readonly turns = new Map<string, Turns>();

  private readonly files: GroupFiles;

  constructor(private readonly deps: BotGroupsDeps) {
    this.file = join(deps.dir, "groups.json");
    this.files = new GroupFiles(deps.dir);
    try {
      this.records = readGroups(this.file);
    } catch (error) {
      this.damaged = errorMessage(error);
    }
  }

  private save(): void {
    if (this.damaged === undefined) writeJsonAtomic(this.file, { version: 1, groups: this.records });
  }

  private find(id: string): GroupRecord {
    const rec = this.records.find((g) => g.id === id);
    if (!rec) throw new Error("这个群组已不存在");
    return rec;
  }

  private turnsOf(id: string): Turns {
    let turns = this.turns.get(id);
    if (!turns) {
      turns = { queue: [], retrying: new Set() };
      this.turns.set(id, turns);
    }
    return turns;
  }

  private info(rec: GroupRecord): BotGroupInfo {
    const { messages, backing: _backing, seen: _seen, readFrom: _readFrom, hops: _hops, ...rest } = rec;
    const turns = this.turns.get(rec.id);
    const last = messages.at(-1);
    return {
      ...rest,
      ...(last ? { snippet: `${last.from === "user" ? "你" : last.name}：${last.text.split("\n")[0]?.slice(0, 80) || (last.images?.length ? "[图片]" : "")}` } : {}),
      ...(turns?.speaking ? { speaking: turns.speaking } : {}),
      ...(turns?.speaking && rec.backing[turns.speaking] ? { speakingSessionId: rec.backing[turns.speaking] } : {}),
      ...(turns && turns.queue.length > 0 ? { queued: [...turns.queue] } : {}),
    };
  }

  /** Whether a session is one a group keeps for one of its Bots. */
  isGroupChat(sessionId: string): boolean {
    return this.records.some((g) => Object.values(g.backing).includes(sessionId));
  }

  /** An image of a message in a group, as base64. */
  image(id: string, imageId: string): { mimeType: string; data: string } {
    const rec = this.find(id);
    const image = rec.messages.flatMap((m) => m.images ?? []).find((i) => i.id === imageId);
    const data = image ? this.files.read(rec.id, image) : undefined;
    if (!image || data === undefined) throw new Error("这张图片已不存在");
    return { mimeType: image.mimeType, data };
  }

  /** Every chat the groups keep for their Bots. */
  groupChats(): string[] {
    return this.records.flatMap((g) => Object.values(g.backing));
  }

  /** Messages that contain `query` (any case), newest first. A group whose name matches and
   * none of whose messages do is found by its latest message. */
  search(query: string, limit = 20): BotGroupSearchHit[] {
    const q = query.trim().toLowerCase();
    if (q === "") return [];
    const hits: BotGroupSearchHit[] = [];
    for (const rec of this.records) {
      const said = rec.messages.filter((m) => m.from !== "system").map((m) => ({ m, text: m.text.replace(/\s+/g, " ") }));
      let found = said.filter(({ text }) => text.toLowerCase().includes(q));
      if (found.length === 0 && rec.name.toLowerCase().includes(q)) found = said.slice(-1);
      for (const { m, text } of found) {
        const at = text.toLowerCase().indexOf(q);
        const start = Math.max(0, at - 30);
        hits.push({
          groupId: rec.id,
          groupName: rec.name,
          messageId: m.id,
          name: m.from === "user" ? "你" : m.name,
          snippet: at < 0 ? text.slice(0, 120) : `${start > 0 ? "…" : ""}${text.slice(start, start + 120)}`,
          at: m.at,
        });
      }
    }
    return hits.sort((a, b) => b.at - a.at).slice(0, Math.max(1, Math.min(limit, 100)));
  }

  list(): BotGroupInfo[] {
    return this.records.map((rec) => this.info(rec)).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  view(id: string): BotGroupView {
    const rec = this.find(id);
    return { ...this.info(rec), messages: rec.messages };
  }

  /** The members still in use, in the group's order. */
  private async members(rec: GroupRecord): Promise<BotPeer[]> {
    const bots = await this.deps.inUse();
    return rec.memberIds.flatMap((id) => bots.filter((b) => b.id === id));
  }

  private async checkMembers(memberIds: unknown): Promise<string[]> {
    if (!Array.isArray(memberIds)) throw new Error("请选择成员");
    const bots = await this.deps.inUse();
    const ids = [...new Set(memberIds.filter((id): id is string => typeof id === "string"))];
    if (ids.some((id) => !bots.some((b) => b.id === id))) throw new Error("有成员已不存在或已归档");
    if (ids.length < BOT_GROUP_MIN_MEMBERS) throw new Error(`群组至少要有 ${BOT_GROUP_MIN_MEMBERS} 个 Bot`);
    return ids;
  }

  private static checkName(name: string): string {
    const trimmed = name.trim();
    if (trimmed === "") throw new Error("请填写群组名称");
    if (trimmed.length > MAX_NAME) throw new Error(`名称不能超过 ${MAX_NAME} 个字`);
    return trimmed;
  }

  /** A reply setting that still fits the members: losing its Bot falls back to mentions only, as Orca does. */
  private static fitReply(reply: BotGroupReply | undefined, memberIds: readonly string[]): BotGroupReply {
    if (reply === undefined) return { mode: "bot", botId: memberIds[0] ?? "" };
    if (reply.mode === "bot" && !memberIds.includes(reply.botId)) return { mode: "mentions" };
    return reply;
  }

  async create(params: { name: string; memberIds: unknown; reply?: BotGroupReply }): Promise<BotGroupInfo> {
    if (this.damaged !== undefined) throw new Error(`groups.json 无法读取，先修复它：${this.damaged}`);
    if (this.records.length >= MAX_GROUPS) throw new Error(`最多 ${MAX_GROUPS} 个群组`);
    const memberIds = await this.checkMembers(params.memberIds);
    const now = Date.now();
    const rec: GroupRecord = {
      id: `group-${randomUUID().slice(0, 8)}`, name: BotGroups.checkName(params.name), memberIds,
      reply: BotGroups.fitReply(params.reply, memberIds), createdAt: now, updatedAt: now,
      messages: [], backing: {}, seen: {}, hops: 0,
    };
    this.records.push(rec);
    this.save();
    return this.info(rec);
  }

  async update(id: string, patch: { name?: string; memberIds?: unknown; reply?: BotGroupReply }): Promise<void> {
    const rec = this.find(id);
    // Check everything before changing anything: a refused update leaves the group as it was
    const name = patch.name === undefined ? undefined : BotGroups.checkName(patch.name);
    const memberIds = patch.memberIds === undefined ? undefined : await this.checkMembers(patch.memberIds);
    if (name !== undefined) rec.name = name;
    if (memberIds !== undefined) {
      rec.memberIds = memberIds;
      // A Bot that leaves takes its chat for the group with it; it starts afresh if it comes back.
      await this.dropChats(rec, Object.keys(rec.backing).filter((id) => !rec.memberIds.includes(id)));
    }
    rec.reply = BotGroups.fitReply(patch.reply ?? rec.reply, rec.memberIds);
    if (rec.reply.mode === "bot" && rec.reply.botId === "") rec.reply = { mode: "mentions" };
    this.save();
  }

  async delete(id: string): Promise<void> {
    this.find(id);
    await this.stop(id);
    this.turns.delete(id);
    const rec = this.find(id);
    this.records = this.records.filter((g) => g.id !== id);
    this.save();
    await this.dropChats(rec, Object.keys(rec.backing));
    this.files.dropGroup(id);
  }

  private async dropChats(rec: GroupRecord, botIds: readonly string[]): Promise<void> {
    for (const botId of botIds) {
      const sessionId = rec.backing[botId];
      delete rec.backing[botId];
      delete rec.seen[botId];
      if (rec.readFrom) delete rec.readFrom[botId];
      if (!sessionId) continue;
      if (this.turns.get(rec.id)?.speaking === botId) await this.deps.harness().abort(sessionId).catch(() => undefined);
      await this.deps.sessions.delete(sessionId).catch(() => false);
    }
  }

  private post(rec: GroupRecord, message: Omit<BotGroupMessage, "id" | "at">): void {
    rec.messages.push({ ...message, id: `m-${randomUUID().slice(0, 8)}`, at: Date.now() });
    if (rec.messages.length > KEPT_MESSAGES) {
      const cut = rec.messages.length - KEPT_MESSAGES;
      for (const old of rec.messages.splice(0, cut)) this.files.drop(rec.id, old.images ?? []);
      for (const marks of [rec.seen, rec.readFrom ?? {}]) {
        for (const key of Object.keys(marks)) marks[key] = Math.max(0, (marks[key] ?? 0) - cut);
      }
    }
    rec.updatedAt = Date.now();
  }

  private enqueue(rec: GroupRecord, ids: readonly string[], retrying: readonly string[] = []): void {
    const turns = this.turnsOf(rec.id);
    for (const id of retrying) turns.retrying.add(id);
    // The Bot speaking now goes again: it read the group before this message came
    for (const id of ids) if (!turns.queue.includes(id)) turns.queue.push(id);
    if (turns.draining || turns.queue.length === 0) return;
    const draining = this.drain(rec).finally(() => {
      if (turns.draining === draining) turns.draining = undefined;
    });
    turns.draining = draining;
  }

  async send(id: string, raw: string, rawImages?: unknown): Promise<BotGroupView> {
    const rec = this.find(id);
    const text = raw.trim();
    const uploads = checkUploads(rawImages);
    if (text === "" && uploads.length === 0) throw new Error("消息是空的");
    if (text.length > MAX_TEXT) throw new Error(`消息不能超过 ${MAX_TEXT} 个字`);
    const images = this.files.save(rec.id, uploads);
    this.post(rec, { from: "user", name: "你", text, ...(images.length > 0 ? { images } : {}) });
    rec.hops = 0;
    rec.paused = false;
    const members = await this.members(rec);
    const responders = respondersFor(text, members, rec.reply);
    const hint = "这个群组只在被 @ 时回复。用 @名称 叫一个 Bot，或 @所有人。";
    const archived = "默认回复的 Bot 已归档，这条消息没有人回复。用 @名称 叫其他成员，或在「回复」里换一个。";
    if (responders.length === 0 && rec.reply.mode === "mentions" && !rec.messages.some((m) => m.text === hint)) {
      this.post(rec, { from: "system", name: "群组", text: hint });
    } else if (responders.length === 0 && rec.reply.mode === "bot" && rec.messages.at(-2)?.text !== archived) {
      // Its Bot is archived: it may come back, so the setting stays, but say why no one answers
      this.post(rec, { from: "system", name: "群组", text: archived });
    }
    this.save();
    this.enqueue(rec, responders);
    return this.view(id);
  }

  async stop(id: string): Promise<BotGroupView> {
    const rec = this.find(id);
    const turns = this.turnsOf(id);
    turns.queue = [];
    if (turns.speaking !== undefined) turns.stopped = true;
    const speaking = turns.speaking;
    const sessionId = speaking ? rec.backing[speaking] : undefined;
    if (sessionId) await this.deps.harness().abort(sessionId).catch(() => undefined);
    return this.view(id);
  }

  /** A Bot's failed reply, asked again: the message goes and the Bot rereads what it was answering. */
  async retry(id: string, messageId: string): Promise<BotGroupView> {
    const rec = this.find(id);
    const at = rec.messages.findIndex((m) => m.id === messageId);
    const message = rec.messages[at];
    if (!message) throw new Error("这条消息已不存在");
    if (message.failed !== true) throw new Error("只有没答上的回复可以重试");
    const bot = (await this.members(rec)).find((m) => m.id === message.from);
    if (!bot) throw new Error(`「${message.name}」已不在群里或已归档`);
    if (rec.messages.slice(at + 1).some((m) => m.from === bot.id)) throw new Error("只能重试它最近的一条回复");
    const turns = this.turnsOf(id);
    if (turns.speaking === bot.id || turns.queue.includes(bot.id)) throw new Error(`「${bot.name}」正在回复`);
    rec.messages.splice(at, 1);
    for (const marks of [rec.seen, rec.readFrom ?? {}]) {
      for (const key of Object.keys(marks)) if ((marks[key] ?? 0) > at) marks[key] = (marks[key] ?? 0) - 1;
    }
    rec.seen[bot.id] = Math.min(rec.seen[bot.id] ?? 0, rec.readFrom?.[bot.id] ?? 0);
    // Asking again is the user's doing, like a message
    rec.hops = 0;
    rec.paused = false;
    rec.updatedAt = Date.now();
    this.save();
    this.enqueue(rec, [bot.id], [bot.id]);
    return this.view(id);
  }

  private async drain(rec: GroupRecord): Promise<void> {
    const turns = this.turnsOf(rec.id);
    for (;;) {
      const next = turns.queue.shift();
      if (next === undefined) {
        // Cleared here, not after: a message sent in between must start a new drain
        turns.draining = undefined;
        return;
      }
      turns.stopped = false;
      // Speaking from here on, so 停止 reaches it while its turn is being set up
      turns.speaking = next;
      const members = await this.members(rec);
      const bot = members.find((m) => m.id === next);
      const again = turns.retrying.has(next);
      // Queued again for a message it has read meanwhile: nothing new, no turn
      const unread = rec.messages.slice(rec.seen[next] ?? 0).some((m) => m.from !== next && m.from !== "system");
      if (!bot || !this.records.includes(rec) || turns.stopped || (!unread && !again)) {
        turns.speaking = undefined;
        continue;
      }
      this.deps.notify("group-changed", { groupId: rec.id });
      let answer = "";
      let finished = false;
      try {
        turns.retrying.delete(bot.id);
        ({ answer, finished } = await this.speak(rec, bot, members, again));
        if (turns.stopped) finished = false;
        const cut = turns.stopped ? "（已停止）" : "（没有答完）";
        // A group deleted, or a Bot that left, mid-turn has nothing to post to
        if (!this.records.includes(rec) || !rec.memberIds.includes(bot.id)) throw new Error("已离开群组");
        this.post(rec, answer === ""
          ? { from: bot.id, name: bot.name, text: turns.stopped ? "（已停止。）" : "（没有回答。）", failed: true }
          : finished
            ? { from: bot.id, name: bot.name, text: answer }
            : { from: bot.id, name: bot.name, text: `${answer}\n\n${cut}`, failed: true });
      } catch (error) {
        // A group deleted, or a Bot that left, mid-turn has nothing to post to
        if (this.records.includes(rec) && rec.memberIds.includes(bot.id)) {
          this.post(rec, { from: bot.id, name: bot.name, text: turns.stopped ? "（已停止。）" : `没能回答：${errorMessage(error)}`, failed: true });
        }
      }
      turns.speaking = undefined;
      if (finished && answer !== "") this.deps.replied?.({ botId: bot.id, botName: bot.name, groupId: rec.id, where: rec.name, text: answer, at: Date.now() });
      // Only a finished reply calls on others: one cut short, or stopped, does not
      const called = finished && answer !== "" ? respondersFor(answer, members, rec.reply, bot.id) : [];
      if (called.length > 0) {
        if (rec.hops + 1 > BOT_GROUP_HOP_LIMIT) {
          rec.paused = true;
          turns.queue = [];
          this.post(rec, { from: "system", name: "群组", text: `已在 ${BOT_GROUP_HOP_LIMIT} 次移交后暂停。回复即可继续。` });
        } else {
          rec.hops += 1;
          for (const id of called) if (!turns.queue.includes(id)) turns.queue.push(id);
        }
      }
      this.save();
      this.deps.notify("group-changed", { groupId: rec.id });
    }
  }

  /** One member's turn: it reads what is new since it last spoke and answers in its own chat. */
  private async speak(
    rec: GroupRecord, bot: BotPeer, members: readonly BotPeer[], again = false,
  ): Promise<{ answer: string; finished: boolean }> {
    const harness = this.deps.harness();
    // Where this turn starts reading, for a retry, whether or not the turn gets far
    (rec.readFrom ??= {})[bot.id] = rec.seen[bot.id] ?? 0;
    const known = rec.backing[bot.id];
    let session = known ? await this.deps.sessions.get(known).catch(() => undefined) : undefined;
    if (!session) {
      session = await runAsBot(bot.store, async () => {
        const st = await bot.store.ensureLoaded();
        const created = this.deps.sessions.create({ cwd: bot.store.botWorkspaceDir, side: true });
        ensureBotFullAccessPermission(created);
        const model = st.modelConfig?.primary ?? this.deps.defaultModel();
        if (model) created.setModel({ provider: model.provider, model: model.model });
        created.append("label", { title: `群聊：${rec.name}` });
        return created;
      });
      if (!this.records.includes(rec) || !rec.memberIds.includes(bot.id)) {
        // Deleted, or the Bot left, while its chat was being made
        await this.deps.sessions.delete(session.id).catch(() => false);
        throw new Error("群组已变更");
      }
      rec.backing[bot.id] = session.id;
      rec.seen[bot.id] = 0;
      rec.readFrom[bot.id] = 0;
      // The UI follows the reply in this chat; it was not there when the turn was announced.
      this.deps.notify("group-changed", { groupId: rec.id });
    }
    if (this.turns.get(rec.id)?.stopped) throw new Error("已停止");
    bot.store.registerBotSession(session.id);
    const missed = rec.messages.slice(rec.seen[bot.id] ?? 0).filter((m) => m.from !== bot.id && m.from !== "system");
    const fresh = missed.slice(-READ_AT_MOST);
    const skipped = missed.length - fresh.length;
    rec.seen[bot.id] = rec.messages.length;
    const others = members.filter((m) => m.id !== bot.id).map((m) => m.name);
    const input = [
      `【群聊「${rec.name}」】成员：你（${bot.name}）、${others.join("、")}，还有用户。`,
      ...(again ? ["你上一次在群里的回复没有完成，用户让你重新回复。"] : []),
      skipped > 0 ? `新消息（更早的 ${skipped} 条略去）：` : "新消息：",
      ...fresh.map((m) => `${m.from === "user" ? "用户" : m.name}：${m.text}${m.images?.length ? `（附图 ${m.images.length} 张）` : ""}`),
      "",
      "轮到你在群里回复。直接写要说的话，简短，不要复述别人说过的。需要某个成员接着做时，在回复里写 @名称；没有就不要 @ 任何人。",
    ].join("\n");
    // The newest images it has not seen, after the text that names them, if its model reads images
    const sent = fresh.flatMap((m) => m.images ?? []);
    const model = session.state().model;
    const sees = sent.length > 0 && model !== undefined && (await this.deps.seesImages?.(model).catch(() => false)) === true;
    const pictures = (sees ? sent.slice(-SHOWN_IMAGES) : []).flatMap((image) => {
      const data = this.files.read(rec.id, image);
      return data === undefined ? [] : [{ type: "image" as const, data, mimeType: image.mimeType }];
    });
    const blind = sent.length > 0 && !sees ? "\n（你的模型不能看图，只知道发了图；需要图里的内容时请用户用文字说明。）" : "";
    harness.prompt(session, [{ type: "text", text: input + blind }, ...pictures]);
    await harness.idle(session.id);
    const after = await this.deps.sessions.get(session.id);
    return { answer: lastAnswer(after), finished: turnFinished(after) };
  }
}

/** Whether the latest turn in a chat ended on its own: not stopped, not an error. */
export function turnFinished(session: { readonly events: readonly { type: string; data: unknown }[] } | undefined): boolean {
  const events = session?.events ?? [];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event?.type === "user") return true;
    if (event?.type === "assistant") {
      // Anything else was cut: aborted, an error, the length limit, or a stop between tool calls
      const stop = isRecord(event.data) ? event.data.stop : undefined;
      return stop === "stop" || stop === "refusal";
    }
  }
  return true;
}
