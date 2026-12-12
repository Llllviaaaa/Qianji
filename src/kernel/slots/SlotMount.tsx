import { useLayoutEffect, type ReactNode } from "react";
import { slotActivity, type ActivityKind } from "./activity";
import type { SlotRegistry } from "./registry";

/** Only successful React commits count. Render attempts and pending Suspense fallbacks do not. */
export function SlotMount({ registry, seq, kind, scopeKey, routeKey, hidden, children }: {
  registry: SlotRegistry;
  seq: number;
  kind: ActivityKind;
  scopeKey: string;
  routeKey?: string;
  hidden?: boolean;
  children: ReactNode;
}) {
  useLayoutEffect(() => slotActivity(registry).mount(seq, { kind, scopeKey, routeKey, hidden }),
    [registry, seq, kind, scopeKey, routeKey, hidden]);
  return children;
}
