/**
 * Which Bot the running code works for.
 *
 * Every Bot has its own `BotStateStore`. The RPC handlers, tools and feature
 * plugins were written for one store and keep taking one: they get the roster's
 * router, which forwards to the Bot of the current scope, or to the first Bot
 * outside any scope. A scope is entered per RPC call, turn and scheduled run.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { PRIMARY_BOT_ID } from "@qianji/protocol";
import type { BotStateStore } from "./store.ts";

const scope = new AsyncLocalStorage<BotStateStore | undefined>();

export function currentBot(): BotStateStore | undefined {
  return scope.getStore();
}

export function runAsBot<T>(store: BotStateStore, fn: () => T): T {
  return scope.run(store, fn);
}

/** For work that outlives the call, such as a plugin reload: its timers must not keep serving this Bot. */
export function outsideBotScope<T>(fn: () => T): T {
  return scope.run(undefined, fn);
}

/** What a `bot/updated` notification says about its Bot: nothing for the first one. */
export function scopeDetail(): { botId?: string } {
  const id = currentBot()?.botId;
  return id === undefined || id === PRIMARY_BOT_ID ? {} : { botId: id };
}
