import { asObject, reqString, type RpcCall } from "@qianji/rpc";
import { untilUnmount } from "../bot-features.ts";
import type { BotStateStore } from "../store.ts";

export const requestedAccount = (params: unknown) => reqString(asObject(params), "connectorId");
// A native account and its MCP preset update the same policy. Scope coordination
// to the store so another Bot host or profile can still use the same provider.
const active = new WeakMap<BotStateStore, Map<string, AbortController>>();

/**
 * Bind an RPC to its registration and caller. Connect and disconnect operations on
 * the same account share a guard so a slower response cannot undo a newer choice.
 */
export function accountHandler(store: BotStateStore, lifetime?: AbortSignal, account?: (params: unknown) => string) {
  const changes = active.get(store) ?? new Map<string, AbortController>();
  active.set(store, changes);
  return <T>(handle: (params: unknown, call: RpcCall) => Promise<T>) => async (raw: unknown, call: RpcCall) => {
    lifetime?.throwIfAborted();
    call.signal.throwIfAborted();
    const key = account?.(raw);
    const current = key ? new AbortController() : undefined;
    if (key && current) {
      const previous = changes.get(key);
      changes.set(key, current);
      previous?.abort(new Error("连接请求已被新的操作替代"));
    }
    const signal = AbortSignal.any([call.signal, ...(lifetime ? [lifetime] : []), ...(current ? [current.signal] : [])]);
    try {
      signal.throwIfAborted();
      const result = await untilUnmount(signal, handle(raw, { ...call, signal }));
      signal.throwIfAborted();
      return result;
    } finally {
      if (key && current === changes.get(key)) changes.delete(key);
    }
  };
}
