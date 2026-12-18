/**
 * Desktop notifications for Bot replies. A reply finished while the window is in the background
 * is shown, unless the user muted that Bot or group; a click brings the window forward and opens
 * the chat it came from.
 */
import { useEffect } from "react";
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import type { BotReplyNotice } from "@qianji/protocol";
import { openGroup } from "./botGroups";
import { activeBotId, botRosterStore, rememberBot, switchBot } from "./botRoster";
import { patchBotUi } from "./botStore";
import { revealCurrentBotChats } from "./botUiAtoms";

const MUTED_KEY = "qianji.bot.mutedReplies";

function readMuted(): ReadonlySet<string> {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(MUTED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

const mutedStore = createReactiveStore<ReadonlySet<string>>(readMuted());

export const botMuteKey = (botId: string) => `bot:${botId}`;
export const groupMuteKey = (groupId: string) => `group:${groupId}`;

export function useReplyMuted(key: string): boolean {
  return useStoreValue(mutedStore).has(key);
}

export function setReplyMuted(key: string, muted: boolean): void {
  const next = new Set(mutedStore.get());
  if (muted) next.add(key);
  else next.delete(key);
  mutedStore.set(next);
  try {
    globalThis.localStorage?.setItem(MUTED_KEY, JSON.stringify([...next]));
  } catch {
    // Kept for this run only
  }
}

/** A chat a notification was clicked for, opened once the Bot stage is on screen. */
const pendingOpen = createReactiveStore<BotReplyNotice | null>(null);

interface NoticeNavigation {
  setShellMode(mode: "agent" | "bot"): void;
  notifyDesktop(notice: { id: string; title: string; body: string; onClick?: () => void }): Promise<boolean>;
}

interface NoticeRpc {
  onNotification(method: "bot/replied", handler: (notice: BotReplyNotice) => void): () => void;
}

/** Listens for replies for as long as the Bot plugin is loaded, whichever mode is on screen. */
export function listenForBotReplies(rpc: NoticeRpc, navigation: NoticeNavigation): () => void {
  return rpc.onNotification("bot/replied", (notice) => {
    const muted = mutedStore.get();
    if (muted.has(botMuteKey(notice.botId)) || (notice.groupId !== undefined && muted.has(groupMuteKey(notice.groupId)))) return;
    void navigation.notifyDesktop({
      id: `bot-reply:${notice.groupId ?? notice.sessionId ?? notice.botId}`,
      title: notice.groupId !== undefined ? `${notice.botName} · ${notice.where}` : notice.where === "主聊天" ? notice.botName : `${notice.botName} · ${notice.where}`,
      body: notice.text,
      onClick: () => {
        navigation.setShellMode("bot");
        pendingOpen.set(notice);
      },
    });
  });
}

/** On the Bot stage: opens the chat of a clicked notification. */
export function useOpenClickedReply(open: (botId: string) => boolean): void {
  const notice = useStoreValue(pendingOpen);
  useEffect(() => {
    if (notice === null) return;
    pendingOpen.set(null);
    if (notice.groupId !== undefined) {
      openGroup(notice.groupId);
      return;
    }
    if (!open(notice.botId)) return;
    if (notice.sessionId !== undefined) revealCurrentBotChats();
    patchBotUi({ activeGroupId: null, activeView: "chat", modal: null, activeSessionId: notice.where === "主聊天" ? null : notice.sessionId ?? null });
  }, [notice, open]);
}

/** Switches to the Bot a reply came from; false when it is gone. */
export function switchToBot(botId: string, refresh: () => void): boolean {
  if (botId === activeBotId()) return true;
  const entry = botRosterStore.get()?.find((b) => b.id === botId && !b.archived);
  if (!entry) return false;
  switchBot(entry);
  rememberBot(entry.id);
  refresh();
  return true;
}
