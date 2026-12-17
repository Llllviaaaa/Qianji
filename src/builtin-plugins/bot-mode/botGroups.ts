/**
 * Group chats in the sidebar and on the stage: the list, the open group and its messages,
 * kept current from the Host's `bot/updated` notices.
 */
import type { BotRpcClient } from "@qianji/client";
import type { BotGroupInfo, BotGroupReply, BotGroupView } from "@qianji/protocol";
import { createReactiveStore, useStoreValue } from "@qianji/client-store";
import { markSessionSeen } from "./botSessionsModel";
import { botUiStore, patchBotUi } from "./botUiAtoms";

/** Undefined until the Host has answered, or when it is too old to have groups. */
export const botGroupsStore = createReactiveStore<readonly BotGroupInfo[] | undefined>(undefined);
/** The open group with its messages; null until read. */
export const botGroupViewStore = createReactiveStore<BotGroupView | null>(null);

export function useBotGroups(): readonly BotGroupInfo[] | undefined {
  return useStoreValue(botGroupsStore);
}

export function useBotGroupView(): BotGroupView | null {
  return useStoreValue(botGroupViewStore);
}

/** A message to scroll to once the open group shows it (from search). */
export const botGroupFocusStore = createReactiveStore<string | null>(null);

export function openGroup(id: string, messageId?: string): void {
  if (botGroupViewStore.get()?.id !== id) botGroupViewStore.set(null);
  botGroupFocusStore.set(messageId ?? null);
  patchBotUi({ activeGroupId: id, activeView: "chat", modal: null });
}

/** Groups share the chats' read marks under this key. */
export function groupSeenKey(id: string): string {
  return `group:${id}`;
}

const GROUPS_TRACKED_KEY = "qianji.bot.groupsTracked";

/** Groups made before unread dots existed count as read, once, so they do not all light up. */
function readOlderGroups(groups: readonly BotGroupInfo[]): void {
  try {
    if (window.localStorage.getItem(GROUPS_TRACKED_KEY) !== null) return;
    window.localStorage.setItem(GROUPS_TRACKED_KEY, "1");
  } catch {
    return;
  }
  let view = botUiStore.get().sessionView;
  for (const g of groups) view = markSessionSeen(view, { sessionId: groupSeenKey(g.id), updatedAt: g.updatedAt });
  patchBotUi({ sessionView: view });
}

let reading = 0;
export async function refreshGroups(rpc: BotRpcClient): Promise<void> {
  const read = ++reading;
  const result = await rpc.call("bot.group.list", {}).catch(() => null);
  if (read !== reading || !Array.isArray(result?.groups)) return;
  botGroupsStore.set(result.groups);
  readOlderGroups(result.groups);
  const open = botUiStore.get().activeGroupId;
  if (open !== null && !result.groups.some((g) => g.id === open)) patchBotUi({ activeGroupId: null, activeView: "chat" });
}

let viewing = 0;
export async function refreshGroupView(rpc: BotRpcClient, id: string): Promise<void> {
  const read = ++viewing;
  const result = await rpc.call("bot.group.get", { id }).catch(() => null);
  if (read !== viewing || result?.group === undefined || botUiStore.get().activeGroupId !== id) return;
  botGroupViewStore.set(result.group);
}

/** Keep the list and the open group current. */
export function subscribeBotGroups(rpc: BotRpcClient): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void refreshGroups(rpc);
      const open = botUiStore.get().activeGroupId;
      if (open !== null) void refreshGroupView(rpc, open);
    }, 80);
  };
  schedule();
  // A group opened is read afresh: what came while it was closed is not in the last view.
  let opened = botUiStore.get().activeGroupId;
  const off = [
    botUiStore.subscribe(() => {
      const open = botUiStore.get().activeGroupId;
      if (open === opened) return;
      opened = open;
      if (open !== null) void refreshGroupView(rpc, open);
    }),
    rpc.onNotification("bot/updated", schedule),
    rpc.subscribe?.(() => { if (rpc.getSnapshot().connected) schedule(); }) ?? (() => {}),
  ];
  return () => {
    clearTimeout(timer);
    for (const stop of off) stop();
  };
}

/** The reply setting as one value, for a select. */
export function replyKey(reply: BotGroupReply): string {
  return reply.mode === "bot" ? `bot:${reply.botId}` : reply.mode;
}

export function replyOfKey(key: string): BotGroupReply {
  if (key.startsWith("bot:")) return { mode: "bot", botId: key.slice(4) };
  return key === "all" ? { mode: "all" } : { mode: "mentions" };
}

/** The reply choices of a group with these members: each Bot, all of them, or only when named. */
export function replyOptions(members: ReadonlyArray<{ id: string; displayName: string }>): Array<{ value: string; label: string }> {
  return [
    ...members.map((m) => ({ value: `bot:${m.id}`, label: m.displayName })),
    { value: "all", label: "所有 Bot" },
    { value: "mentions", label: "仅在被提及时" },
  ];
}

/** The `@` being typed at the caret, if any: what follows it so far and where it starts. */
export function mentionAt(text: string, caret: number): { query: string; start: number } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query) || query.length > 20) return null;
  return { query, start: at };
}
