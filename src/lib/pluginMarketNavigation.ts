import { useSyncExternalStore } from "react";
import type { PluginMarketItem } from "@qianji/protocol";
import { requestOpenHubPage } from "./shellBridge";

type MarketDetail = Pick<PluginMarketItem, "id" | "sourceId" | "version" | "revision">;
export type MarketDetailRequest = MarketDetail & { nonce: number };

let pending: MarketDetailRequest | null = null;
let nextNonce = 0;
const listeners = new Set<() => void>();
const snapshot = () => pending;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(request: MarketDetailRequest | null) {
  pending = request;
  for (const listener of listeners) listener();
}

/** Only a lookup key crosses the navigation boundary. The market owns validation and installation. */
export function requestMarketDetail({ id, sourceId, version, revision }: MarketDetail): boolean {
  const nonce = ++nextNonce;
  publish({ id, sourceId, version, revision, nonce });
  if (requestOpenHubPage("plugins")) return true;
  clearMarketDetailRequest(nonce);
  return false;
}

export function useMarketDetailRequest(): MarketDetailRequest | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function clearMarketDetailRequest(nonce: number): void {
  if (pending?.nonce === nonce) publish(null);
}
