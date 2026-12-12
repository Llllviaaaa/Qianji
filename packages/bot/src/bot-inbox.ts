import type { Context } from "@deepseek-ai/cordis";
import type { BotInboxItem } from "@qianji/protocol";
import type { PersistedBotState } from "./defaults.ts";
import type { BotStateStore } from "./store.ts";

/** A connector may deliver a delta without retaining any messages in the local inbox. */
export function mergeInboxItems(st: PersistedBotState, items: BotInboxItem[]): void {
  if (items.length === 0) return;
  st.inboxEnabled = true;
  const existing = new Set(st.inboxItems.map((item) => item.id));
  const fresh = items.filter((item) => {
    if (existing.has(item.id)) return false;
    existing.add(item.id);
    return true;
  });
  if (fresh.length > 0) st.inboxItems = [...fresh, ...st.inboxItems].slice(0, 40);
}

export function registerBotInbox(ctx: Context, store: BotStateStore, notifyUpdated: (reason: string) => void, signal?: AbortSignal) {
  ctx.rpc.method("bot.inbox.enable", async () => {
    signal?.throwIfAborted();
    const result = await store.enableInbox();
    signal?.throwIfAborted();
    notifyUpdated("inbox-enabled");
    return result;
  });
  if (!signal) return;
  const sink = (st: PersistedBotState, items: BotInboxItem[]) => {
    if (!signal.aborted) mergeInboxItems(st, items);
  };
  store.connectorsHub.inbox = sink;
  ctx.effect(() => () => {
    if (store.connectorsHub.inbox === sink) store.connectorsHub.inbox = undefined;
  });
}
