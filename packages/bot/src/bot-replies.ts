/**
 * Tells the window when a Bot has finished a reply the user will want to read, so it can show a
 * desktop notification while the window is in the background. Whether to show one is the
 * window's call: it knows what is on screen and the user's notification settings.
 */
import type { BotReplyNotice } from "@qianji/protocol";
import type { Sessions } from "@qianji/session";
import { lastAnswer } from "./bot-peers.ts";
import { turnFinished } from "./bot-groups.ts";
import type { BotStateStore } from "./store.ts";

const SHOWN_CHARS = 140;

export interface BotRepliesDeps {
  sessions: Sessions;
  /** The Bot that owns a session. */
  ownerOf(sessionId: string): BotStateStore;
  /** A chat a group keeps for a member: the group says when a reply is posted. */
  isGroupChat(sessionId: string): boolean;
  send(notice: BotReplyNotice): void;
}

export const replyText = (text: string): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > SHOWN_CHARS ? `${flat.slice(0, SHOWN_CHARS)}…` : flat;
};

export class BotReplies {
  constructor(private readonly deps: BotRepliesDeps) {}

  /** A turn in a Bot's chat has settled: tell of it if it ended in an answer. */
  async settled(sessionId: string): Promise<void> {
    const { deps } = this;
    if (deps.isGroupChat(sessionId)) return;
    const owner = deps.ownerOf(sessionId);
    const state = owner.loadedState;
    if (!state || !owner.isBotSession(sessionId)) return;
    const thread = state.sideThreads.find((t) => t.sessionId === sessionId);
    // Asked or handed work by another Bot: the asking Bot answers the user, and that is told of
    if (thread?.from) return;
    const session = await deps.sessions.get(sessionId).catch(() => undefined);
    if (!session || !turnFinished(session)) return;
    const text = lastAnswer(session);
    if (text === "") return;
    deps.send({
      botId: owner.botId,
      botName: state.profile.displayName,
      sessionId,
      where: sessionId === state.mainSessionId ? "主聊天" : thread?.title || "会话",
      text: replyText(text),
      at: Date.now(),
    });
  }
}
