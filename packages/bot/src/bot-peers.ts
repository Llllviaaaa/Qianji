/**
 * One Bot asks another a question, or hands it a task. The other Bot answers in a chat of its
 * own, opened for the request and marked with who sent it, so the user can read both sides.
 * A question waits for the answer; a hand-off returns at once, and its result is sent back to
 * the chat that asked once the other Bot is done. Requests made from a request's chat count
 * one deeper, and stop at `PEER_DEPTH_LIMIT`, so two Bots cannot keep passing work around.
 */
import type { BotPeerOrigin, BotSideThreadInfo } from "@qianji/protocol";
import { errorMessage } from "@qianji/protocol";
import type { Session, Sessions } from "@qianji/session";
import type { ToolSchema } from "@qianji/llm";
import { runAsBot } from "./bot-scope.ts";
import type { BotStateStore } from "./store.ts";

export const PEER_DEPTH_LIMIT = 2;
export const PEER_ASK_TIMEOUT_MS = 10 * 60_000;
const PEER_ANSWER_LIMIT = 8_000;

export const BOT_PEER_TOOL_NAMES = new Set(["bot_ask", "bot_handoff"]);

export interface BotPeer {
  id: string;
  store: BotStateStore;
  name: string;
  soul: string;
}

/** What the peers need from the harness that runs every Bot's chats. */
export interface PeerHarness {
  prompt(session: Session, content: Array<{ type: "text"; text: string }>): unknown;
  idle(sessionId: string): Promise<void>;
  abort(sessionId: string): Promise<void>;
  status(sessionId: string): { running: boolean };
  kickoff(session: Session, note: string, reason?: string): boolean;
}

export interface BotPeersDeps {
  sessions: Sessions;
  harness: () => PeerHarness;
  /** Every Bot in use, the asking one included. */
  inUse(): Promise<BotPeer[]>;
  /** The Bot that owns a session. */
  ownerOf(sessionId: string): BotStateStore;
  notify(reason: string, extra?: Record<string, unknown>): void;
  /** A chat a group keeps for one of its Bots: a hand-off's result would come back there, unseen. */
  isGroupChat?(sessionId: string): boolean;
}

/** A line of the Bot's persona, to tell other Bots what it is for. */
export function personaLine(soul: string): string {
  const line = soul.split("\n").map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("#") && !l.startsWith("-"));
  return (line ?? "").slice(0, 80);
}

/** What the Bot said in its latest turn in a chat: its answer to the request. */
export function lastAnswer(session: Session | undefined): string {
  const messages = session?.state().messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    // Only the latest turn: an empty one has no answer, not the one before it
    if (m?.role === "user") break;
    if (m?.role !== "assistant") continue;
    const text = m.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n").trim();
    if (text !== "") return text.length > PEER_ANSWER_LIMIT ? `${text.slice(0, PEER_ANSWER_LIMIT)}…（后略）` : text;
  }
  return "";
}

function originOf(store: BotStateStore, sessionId: string): BotPeerOrigin | undefined {
  return store.loadedState?.sideThreads.find((t) => t.sessionId === sessionId)?.from;
}

export class BotPeers {
  constructor(private readonly deps: BotPeersDeps) {}

  /** How deep a request from this chat would be: past the limit, it may not ask anyone. */
  depthFrom(sessionId: string): number {
    return (originOf(this.deps.ownerOf(sessionId), sessionId)?.depth ?? 0) + 1;
  }

  /** The Bots this chat may reach, or none when it is too deep in a chain of requests. */
  async reachable(sessionId: string): Promise<BotPeer[]> {
    if (this.depthFrom(sessionId) > PEER_DEPTH_LIMIT) return [];
    const self = this.deps.ownerOf(sessionId).botId;
    return (await this.deps.inUse()).filter((bot) => bot.id !== self);
  }

  tools(peers: readonly BotPeer[], sessionId?: string): ToolSchema[] {
    if (peers.length === 0) return [];
    const bot = { type: "string", enum: peers.map((p) => p.name), description: "对方 Bot 的名称" };
    const inGroup = sessionId !== undefined && this.deps.isGroupChat?.(sessionId) === true;
    return [
      {
        name: "bot_ask",
        description: "向另一个 Bot 提一个问题，等它答完再继续。它会在自己那边新开一个会话回答，你拿到的是它的回答。",
        parameters: { type: "object", properties: { bot, question: { type: "string", description: "要问的问题，写清背景，让对方不用回头问你" } }, required: ["bot", "question"] },
      },
      {
        name: "bot_handoff",
        description: "把一件事整个交给另一个 Bot 去做，不等它做完。它做完后，结果会送回这个聊天，你再据此向用户汇报。",
        parameters: { type: "object", properties: { bot, task: { type: "string", description: "要它做的事，写清目标和交付物" } }, required: ["bot", "task"] },
      },
    ].filter((tool) => !(inGroup && tool.name === "bot_handoff"));
  }

  async run(name: string, args: Record<string, unknown>, sessionId: string, signal: AbortSignal): Promise<{ text: string; isError?: boolean }> {
    const kind = name === "bot_ask" ? "ask" : "handoff";
    const text = String((kind === "ask" ? args.question : args.task) ?? "").trim();
    if (text === "") return { text: kind === "ask" ? "问题是空的，没有发出。" : "任务是空的，没有发出。", isError: true };
    if (kind === "handoff" && this.deps.isGroupChat?.(sessionId) === true) {
      return { text: "群聊里不能移交：结果回不到群里。要群里的成员接手，就在回复里写 @名称。", isError: true };
    }
    try {
      return { text: await this.send(kind, String(args.bot ?? ""), text, sessionId, signal) };
    } catch (error) {
      return { text: errorMessage(error), isError: true };
    }
  }

  private async send(kind: "ask" | "handoff", botName: string, text: string, fromSessionId: string, signal: AbortSignal): Promise<string> {
    const depth = this.depthFrom(fromSessionId);
    if (depth > PEER_DEPTH_LIMIT) throw new Error("这个会话本身就是别的 Bot 转来的请求，不能再往下转了，请自己完成。");
    const all = await this.deps.inUse();
    const self = this.deps.ownerOf(fromSessionId);
    const me = all.find((b) => b.id === self.botId);
    const target = all.find((b) => b.name === botName.trim() || b.id === botName.trim());
    if (!target) throw new Error(`没有名为「${botName}」的 Bot，或它已归档。`);
    if (target.id === self.botId) throw new Error("不能向自己提问或移交。");

    const from: BotPeerOrigin = { botId: self.botId, name: me?.name ?? "另一个 Bot", kind, depth, fromSessionId };
    const title = `${kind === "ask" ? "来自" : "转自"} ${from.name}：${text.split("\n")[0]?.slice(0, 24) ?? ""}`;
    const thread: BotSideThreadInfo = await runAsBot(target.store, async () => {
      const info = await target.store.createSideChat(title);
      await target.store.editState((st) => {
        const record = st.sideThreads.find((t) => t.id === info.id);
        if (record) record.from = from;
      });
      return { ...info, from };
    });
    this.deps.notify("side-chat-created", { botId: target.id, sessionId: thread.sessionId });
    const session = await this.deps.sessions.get(thread.sessionId);
    if (!session) throw new Error(`没能为 ${target.name} 打开会话。`);
    const harness = this.deps.harness();
    const opening = kind === "ask"
      ? `【${from.name} 向你提问】\n${text}\n\n（你的回答会交给 ${from.name}。答完整，不要反问；缺信息就说明缺什么。）`
      : `【${from.name} 把这件事交给你】\n${text}\n\n（做完后，你最后的回复会作为结果交回给 ${from.name}，请在最后写清结果。）`;
    try {
      harness.prompt(session, [{ type: "text", text: opening }]);
    } catch (error) {
      // Never started: there is no result to send back after a restart
      if (kind === "handoff") await this.markReturned(target, thread.sessionId);
      throw error;
    }

    if (kind === "handoff") {
      void this.returnResult(target, text, thread.sessionId, fromSessionId);
      return `已交给 ${target.name}，它在自己的会话「${title}」里做。做完后结果会送回这里。`;
    }

    const done = harness.idle(thread.sessionId);
    const stop = new Promise<"stopped" | "late">((resolve) => {
      const timer = setTimeout(() => resolve("late"), PEER_ASK_TIMEOUT_MS);
      signal.addEventListener("abort", () => { clearTimeout(timer); resolve("stopped"); }, { once: true });
      void done.finally(() => clearTimeout(timer));
    });
    const outcome = await Promise.race([done.then(() => "done" as const), stop]);
    if (outcome === "stopped") {
      await harness.abort(thread.sessionId);
      throw new Error(`已停止，${target.name} 没有答完。`);
    }
    if (outcome === "late") return `${target.name} 还没答完，它会继续在会话「${title}」里回答。先别等它。`;
    const answer = lastAnswer(await this.deps.sessions.get(thread.sessionId));
    return answer === "" ? `${target.name} 没有给出回答。` : `${target.name} 的回答：\n${answer}`;
  }

  /**
   * Hand-offs whose result had not gone back when Qianji last quit. The other Bot's turn ended
   * with the app, so what it left is sent back, said to be possibly unfinished.
   */
  async resumeHandoffs(): Promise<number> {
    let resumed = 0;
    for (const bot of await this.deps.inUse()) {
      const st = await runAsBot(bot.store, () => bot.store.ensureLoaded()).catch(() => undefined);
      for (const thread of st?.sideThreads ?? []) {
        const from = thread.from;
        if (from?.kind !== "handoff" || from.returned === true) continue;
        resumed += 1;
        void this.returnResult(bot, thread.title, thread.sessionId, from.fromSessionId, true);
      }
    }
    return resumed;
  }

  /** Once the other Bot is done, the asking chat reads its result and carries on. */
  private async returnResult(target: BotPeer, task: string, targetSessionId: string, fromSessionId: string, cutShort = false): Promise<void> {
    const harness = this.deps.harness();
    await harness.idle(targetSessionId);
    const answer = lastAnswer(await this.deps.sessions.get(targetSessionId)) || "（它没有留下结果。）";
    const note = [
      cutShort
        ? `（这不是用户发来的消息。）你之前交给 ${target.name} 的事，Qianji 重启时它可能还没做完；下面是它留下的最后回复。请据此判断是否完成，并向用户简短汇报。`
        : `（这不是用户发来的消息。）你之前交给 ${target.name} 的事做完了，下面是它交回的结果。请据此继续，并向用户简短汇报。`,
      `交出去的事：${task}`,
      `${target.name} 的结果：\n${answer}`,
    ].join("\n\n");
    const returned = () => this.markReturned(target, targetSessionId);
    // The asking chat may be busy; the result waits for it, a few times over.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const origin = await this.deps.sessions.get(fromSessionId).catch(() => undefined);
      if (!origin) return void (await returned());
      if (harness.status(fromSessionId).running) {
        await harness.idle(fromSessionId);
        continue;
      }
      // Delivered, or the asking chat cannot run (no model): either way, not again on the next start
      if (!harness.kickoff(origin, note, "bot-peer-result") && harness.status(fromSessionId).running) continue;
      await returned();
      return;
    }
  }

  /** The hand-off is settled: a restart does not send its result again. */
  private async markReturned(target: BotPeer, targetSessionId: string): Promise<void> {
    await runAsBot(target.store, () => target.store.editState((st) => {
      const record = st.sideThreads.find((t) => t.sessionId === targetSessionId);
      if (record?.from) record.from.returned = true;
    })).catch(() => undefined);
  }
}
