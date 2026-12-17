/**
 * The Bots of this computer. The first one lives where the only Bot always did
 * (`<dataDir>/bot/`), so nothing is migrated; `bot/roster.json` lists the ones
 * added later, each a folder under `<dataDir>/bots/`.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { writeFileAtomic, writeJsonAtomic } from "@qianji/kernel";
import {
  errorMessage, ErrorCode, isRecord, PRIMARY_BOT_ID,
  type BotAvatarPresetId, type BotCreateParams, type BotRosterEntry, type BotRosterSession, type BotSideThreadInfo,
} from "@qianji/protocol";
import { asObject, reqString, RpcError } from "@qianji/rpc";
import type { Schedule } from "@qianji/schedule";
import { currentBranch, type Session, type Sessions } from "@qianji/session";
import { currentBot, runAsBot } from "./bot-scope.ts";
import { ChildBotStore } from "./child-store.ts";
import { normalizeAvatarPreset, type PersistedBotState } from "./defaults.ts";
import type { BotCompanionHarness } from "./harness/bot-harness.ts";
import { stripMarkdownFormatting } from "./store-activity-helpers.ts";
import { truncateCodepoints } from "./store-text.ts";
import { stripThinkAndConnectorNoise } from "./store-turn-namer.ts";
import type { BotStateStore } from "./store.ts";
import { normalizeBotPath } from "./store-threads.ts";
import type { BotStoreConfig } from "./workspace-scanner.ts";

interface BotRecord {
  id: string;
  createdAt: number;
  archived: boolean;
}

/** Far above what one person keeps apart; it stops a runaway caller. */
const MAX_BOTS = 50;
const MAX_NAME = 40;
const MAX_PURPOSE = 20_000;

export interface BotRosterDeps {
  sessions: Sessions;
  config: BotStoreConfig;
  primary: BotStateStore;
  harness: () => Pick<BotCompanionHarness, "status" | "abort" | "kickoff">;
  schedule: () => Schedule | undefined;
}

function readRecords(file: string): BotRecord[] {
  if (!existsSync(file)) return [];
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.bots)) throw new Error("无法识别 roster.json 的版本");
  return raw.bots.flatMap((bot: unknown) =>
    isRecord(bot) && typeof bot.id === "string" && /^[\w-]{1,64}$/.test(bot.id) && bot.id !== PRIMARY_BOT_ID
      ? [{ id: bot.id, createdAt: Number(bot.createdAt) || 0, archived: bot.archived === true }]
      : []);
}

/** The SOUL.md of a new Bot. The rules about writes and silence hold for every Bot. */
export function initialSoul(name: string, purpose: string): string {
  return [
    `# SOUL — ${name}`,
    "",
    purpose.trim() || "还没有写明职责。先问清用户希望你负责什么，再开始做事。",
    "",
    "- 直奔重点，没有需要用户知道的事就不打扰。",
    "- 对外发送、推送分支或删除重要文件之前，先放进「批准」等用户确认。",
    "",
  ].join("\n");
}

/** The last thing said in a chat, by either side, on one line. */
function lastWords(session: Session): string {
  for (const event of [...currentBranch(session.events)].reverse()) {
    if (event.type !== "user" && event.type !== "assistant") continue;
    const text = event.data.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    const clean = stripMarkdownFormatting(stripThinkAndConnectorNoise(text, event.type === "user")).replace(/\s+/g, " ").trim();
    if (clean !== "") return truncateCodepoints(clean, 84);
  }
  return "";
}

/** How many of a Bot's chats its roster row carries; the Bot on screen lists all of its own. */
export const ROSTER_SESSION_LIMIT = 3;

/**
 * Pinned chats first, then the most recent. Runs of scheduled tasks come often, so they are
 * carried only while pinned, running or waiting for approval (as the sidebar's short list does).
 */
export function rosterSessions(threads: readonly BotSideThreadInfo[]): BotRosterSession[] {
  const listed = (t: BotSideThreadInfo) =>
    t.source !== "scheduled" || t.pinned === true || t.status === "running" || t.status === "awaiting-approval";
  return threads
    .filter(listed)
    .sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true) || b.updatedAt - a.updatedAt)
    .slice(0, ROSTER_SESSION_LIMIT)
    .map((t) => ({
      id: t.id, sessionId: t.sessionId, title: t.title, updatedAt: t.updatedAt,
      ...(t.pinned === true ? { pinned: true } : {}),
      ...(t.status ? { status: t.status } : {}),
      ...(t.from ? { from: { name: t.from.name, kind: t.from.kind } } : {}),
    }));
}

const MAX_FIRST_CHAT = 2_000;

/**
 * What the model reads as the first turn of a new Bot's main chat. The user has not said
 * anything yet; the chat shows only the Bot's answer.
 */
export function firstChatNote(firstChat?: string): string {
  const task = firstChat?.trim();
  return [
    "（这不是用户发来的消息。）用户刚刚创建了你，这是你们的第一次聊天，用户还没有说话。请你先开口。",
    task ? `你的第一件事：${task}` : "用一两句话介绍你是谁、能帮用户做什么，再问用户想先让你做什么。",
    "保持简短。不要假装已经做过任何事；缺什么信息就直接问用户。",
  ].join("\n");
}

export class BotRoster {
  /** Stands for whichever Bot the current scope names. */
  readonly store: BotStateStore;
  private readonly file: string;
  private readonly children = new Map<string, ChildBotStore>();
  private records: BotRecord[] = [];
  /** Set when roster.json cannot be read: it is then left alone, and no Bot can be added. */
  private damaged: string | undefined;

  constructor(private readonly deps: BotRosterDeps) {
    this.file = join(deps.primary.botDir, "roster.json");
    try {
      this.records = readRecords(this.file);
    } catch (error) {
      this.damaged = errorMessage(error);
    }
    for (const { id } of this.records) this.open(id);
    this.store = this.router();
  }

  private open(id: string): ChildBotStore {
    const store = new ChildBotStore(this.deps.sessions, this.deps.config, id, this.deps.primary);
    this.children.set(id, store);
    return store;
  }

  private save(): void {
    writeJsonAtomic(this.file, { version: 1, bots: this.records });
  }

  /** Why roster.json could not be read, if it could not. */
  get damage(): string | undefined {
    return this.damaged;
  }

  get(id: string | undefined): BotStateStore | undefined {
    return id === undefined || id === PRIMARY_BOT_ID ? this.deps.primary : this.children.get(id);
  }

  /** Every Bot that is in use and can be read: who another Bot may ask or hand work to. */
  async inUse(): Promise<Array<{ id: string; store: BotStateStore; name: string; soul: string }>> {
    const stores = [this.deps.primary, ...this.records.filter((r) => !r.archived).flatMap((r) => {
      const store = this.children.get(r.id);
      return store ? [store] : [];
    })];
    const read = await Promise.all(stores.map(async (store) => {
      try {
        const st = await runAsBot(store, () => store.ensureLoaded());
        return [{ id: store.botId, store, name: st.profile.displayName, soul: runAsBot(store, () => store.readSoul()) }];
      } catch {
        return [];
      }
    }));
    return read.flat();
  }

  /**
   * A session of an added Bot is known by id, or by its folder once its chat has left the list.
   * The first Bot's own chats are its own whatever their folder: an added Bot may share it.
   */
  forSession(sessionId: string, cwd?: string): BotStateStore {
    const children = [...this.children.values()];
    const owner = children.find((store) => store.isBotSession(sessionId));
    if (owner) return owner;
    if (this.deps.primary.isBotSession(sessionId)) return this.deps.primary;
    const byFolder = cwd ? children.find((store) => normalizeBotPath(store.botWorkspaceDir) === normalizeBotPath(cwd)) : undefined;
    return byFolder ?? this.deps.primary;
  }

  private router(): BotStateStore {
    const { primary } = this.deps;
    const own: Partial<BotStateStore> = {
      isBotSession: (id) => primary.isBotSession(id) || [...this.children.values()].some((store) => store.isBotSession(id)),
      enterSession: (id, cwd, fn) => runAsBot(this.forSession(id, cwd), fn),
      enterBot: (id, fn) => {
        const store = this.get(id);
        return store && runAsBot(store, fn);
      },
      clearLiveView: () => runAsBot(primary, () => primary.clearLiveView()),
    };
    return new Proxy(primary, {
      get(_, key) {
        if (Object.hasOwn(own, key)) return Reflect.get(own, key) as unknown;
        // There is one live view, the first Bot's.
        const target = key === "liveView" ? primary : currentBot() ?? primary;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
      set: (_, key, value) => Reflect.set(primary, key, value, primary),
    });
  }

  private async entry(store: BotStateStore, record?: BotRecord): Promise<BotRosterEntry> {
    const base = {
      id: store.botId,
      isPrimary: record === undefined,
      archived: record?.archived ?? false,
      createdAt: record?.createdAt ?? 0,
      botCwd: store.botWorkspaceDir,
    };
    let st: PersistedBotState;
    try {
      st = await runAsBot(store, () => store.ensureLoaded());
    } catch (error) {
      return {
        ...base, displayName: "无法读取的 Bot", avatarPreset: "flare", mainSessionId: "", updatedAt: base.createdAt,
        status: "idle", pendingApprovals: 0, loadError: errorMessage(error),
      };
    }
    const harness = this.deps.harness();
    const main = await this.deps.sessions.get(st.mainSessionId).catch(() => undefined);
    const latest = st.activityGroups.flatMap((group) => group.items).reduce<{ createdAt: number; title: string } | undefined>(
      (best, item) => (best === undefined || item.createdAt > best.createdAt ? item : best), undefined);
    // Opening a session writes to it, so its own date says nothing until it has messages.
    const mainSummary = main?.summary();
    const mainAt = mainSummary && mainSummary.messageCount > 0 ? Date.parse(mainSummary.updatedAt) || 0 : 0;
    const snippet = (main && mainAt >= (latest?.createdAt ?? 0) && lastWords(main)) || latest?.title.trim();
    const sideChats = st.sideThreads.filter((t) => t.archived !== true);
    return {
      ...base, ...st.profile,
      mainSessionId: st.mainSessionId,
      updatedAt: Math.max(base.createdAt, latest?.createdAt ?? 0, mainAt, ...st.sideThreads.map((t) => t.updatedAt)),
      status: [st.mainSessionId, ...st.sideThreads.map((t) => t.sessionId)].some((id) => harness.status(id).running) ? "running" : "idle",
      pendingApprovals: store.features.view(st).pendingApprovals.length,
      ...(snippet ? { snippet } : {}),
      mainUpdatedAt: mainAt,
      sessions: rosterSessions(sideChats),
      sessionCount: sideChats.length,
    };
  }

  async list(): Promise<BotRosterEntry[]> {
    const added = this.records.flatMap((record) => {
      const store = this.children.get(record.id);
      return store ? [this.entry(store, record)] : [];
    });
    return Promise.all([this.entry(this.deps.primary), ...added]);
  }

  async create(params: BotCreateParams): Promise<BotRosterEntry> {
    if (this.damaged !== undefined) throw new Error(`roster.json 已损坏，无法新建：${this.damaged}`);
    const name = params.displayName.trim();
    if (name === "") throw new Error("请填写名称");
    if ([...name].length > MAX_NAME) throw new Error(`名称不能超过 ${MAX_NAME} 个字`);
    if ((params.purpose ?? "").length > MAX_PURPOSE) throw new Error("职责说明过长");
    if ((params.firstChat ?? "").length > MAX_FIRST_CHAT) throw new Error("首次任务说明过长");
    if (this.records.length >= MAX_BOTS) throw new Error(`最多可以有 ${MAX_BOTS} 个 Bot`);
    const record: BotRecord = { id: `bot-${randomUUID().slice(0, 8)}`, createdAt: Date.now(), archived: false };
    const store = this.open(record.id);
    try {
      await runAsBot(store, async () => {
        writeFileAtomic(store.soulFile, initialSoul(name, params.purpose ?? ""), { mode: 0o600 });
        await store.ensureLoaded();
        await store.updateProfile({
          displayName: name,
          avatarPreset: normalizeAvatarPreset(params.avatarPreset),
          ...(params.customAvatarDataUrl ? { customAvatarDataUrl: params.customAvatarDataUrl } : {}),
        });
        if (params.model) await store.configureProactive({ modelConfig: { primary: params.model } });
      });
      this.records = [...this.records, record];
      this.save();
    } catch (error) {
      this.records = this.records.filter((item) => item !== record);
      await this.remove(store);
      throw error;
    }
    await this.speakFirst(store, params.firstChat).catch(() => false);
    return this.entry(store, record);
  }

  /** The new Bot opens its main chat itself; nothing happens when it has no model to speak with. */
  private async speakFirst(store: ChildBotStore, firstChat: string | undefined): Promise<boolean> {
    const state = await runAsBot(store, () => store.ensureLoaded());
    const session = await this.deps.sessions.get(state.mainSessionId);
    return session !== undefined && this.deps.harness().kickoff(session, firstChatNote(firstChat));
  }

  private added(id: string): { record: BotRecord; store: ChildBotStore } {
    if (id === PRIMARY_BOT_ID) throw new Error("最初的 Bot 不能归档或删除");
    const record = this.records.find((item) => item.id === id);
    const store = this.children.get(id);
    if (!record || !store) throw new Error("这个 Bot 已不存在");
    return { record, store };
  }

  private async stopWork(store: BotStateStore): Promise<void> {
    const harness = this.deps.harness();
    // A turn that will not stop must not leave the Bot half archived or half deleted
    for (const id of store.sessionIds()) if (harness.status(id).running) await harness.abort(id).catch(() => undefined);
  }

  async setArchived(id: string, archived: boolean): Promise<void> {
    const { record, store } = this.added(id);
    record.archived = archived;
    this.save();
    if (!archived) return;
    const schedule = this.deps.schedule();
    for (const task of schedule?.list() ?? []) {
      if (task.botId !== id) continue;
      if (task.enabled) schedule?.save({ ...task, enabled: false });
      schedule?.cancel(task.id);
    }
    await this.stopWork(store);
  }

  /** Answers with the workspace folder when it was left because it has files. */
  async delete(id: string): Promise<string | undefined> {
    const { store } = this.added(id);
    const schedule = this.deps.schedule();
    for (const task of schedule?.list() ?? []) if (task.botId === id) schedule?.delete(task.id);
    await this.stopWork(store);
    this.records = this.records.filter((item) => item.id !== id);
    this.save();
    return this.remove(store);
  }

  private async remove(store: ChildBotStore): Promise<string | undefined> {
    const sessionIds = store.sessionIds();
    const workspace = store.botWorkspaceDir;
    this.children.delete(store.botId);
    store.family.delete(store);
    store.close();
    for (const id of sessionIds) await this.deps.sessions.delete(id).catch(() => false);
    const kept = existsSync(workspace) && readdirSync(workspace).length > 0;
    const inside = normalizeBotPath(workspace) === normalizeBotPath(join(store.botDir, "workspace"));
    if (!kept || !inside) rmSync(store.botDir, { recursive: true, force: true });
    else for (const name of readdirSync(store.botDir)) {
      if (name !== "workspace") rmSync(join(store.botDir, name), { recursive: true, force: true });
    }
    return kept ? workspace : undefined;
  }
}

/** The first Bot alone owns these: they act on state all Bots share. */
const PRIMARY_ONLY = ["bot.patrol."];

/** Runs a request; what it refuses reaches the user as invalid params, in its own words. */
export async function refused<T>(work: () => Promise<T> | T): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new RpcError(ErrorCode.InvalidParams, errorMessage(error));
  }
}

export function registerBotRosterRpc(ctx: Context, roster: BotRoster, notify: (reason: string) => void): void {
  ctx.rpc.around("bot.", (method, raw, next) => {
    const botId = isRecord(raw) ? raw.botId : undefined;
    if (botId !== undefined && typeof botId !== "string") throw new RpcError(ErrorCode.InvalidParams, "botId must be a string");
    const store = roster.get(botId);
    if (store === undefined) throw new RpcError(ErrorCode.InvalidParams, "这个 Bot 已不存在");
    if (store.botId !== PRIMARY_BOT_ID && PRIMARY_ONLY.some((prefix) => method.startsWith(prefix))) {
      throw new RpcError(ErrorCode.InvalidParams, "主动巡检由主 Bot 负责");
    }
    return runAsBot(store, next);
  });

  ctx.rpc.method("bot.roster.list", async () => ({
    bots: await roster.list(),
    ...(roster.damage !== undefined ? { damaged: roster.damage } : {}),
  }));
  ctx.rpc.method("bot.roster.create", async (raw) => {
    const p = asObject(raw);
    const model = isRecord(p.model) && typeof p.model.provider === "string" && typeof p.model.model === "string"
      ? { provider: p.model.provider, model: p.model.model }
      : undefined;
    const bot = await refused(() => roster.create({
      displayName: reqString(p, "displayName"),
      ...(typeof p.avatarPreset === "string" ? { avatarPreset: p.avatarPreset as BotAvatarPresetId } : {}),
      ...(typeof p.customAvatarDataUrl === "string" ? { customAvatarDataUrl: p.customAvatarDataUrl } : {}),
      ...(typeof p.purpose === "string" ? { purpose: p.purpose } : {}),
      ...(typeof p.firstChat === "string" ? { firstChat: p.firstChat } : {}),
      ...(model ? { model } : {}),
    }));
    notify("roster-changed");
    return { bot, bots: await roster.list() };
  });
  ctx.rpc.method("bot.roster.setArchived", async (raw) => {
    const p = asObject(raw);
    await refused(() => roster.setArchived(reqString(p, "id"), p.archived === true));
    notify("roster-changed");
    return { bots: await roster.list() };
  });
  ctx.rpc.method("bot.roster.delete", async (raw) => {
    const keptWorkspace = await refused(() => roster.delete(reqString(asObject(raw), "id")));
    notify("roster-changed");
    return { bots: await roster.list(), ...(keptWorkspace ? { keptWorkspace } : {}) };
  });
}
