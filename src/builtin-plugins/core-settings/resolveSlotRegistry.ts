import type { Context } from "@deepseek-ai/cordis";
import { ClientSlotsService, clientSlotsRegistry, type SlotRegistry } from "@qianji/client-slots";

/** The slot registry of `ctx`'s `slots` service, else the app-wide registry. */
export function resolveSlotRegistry(ctx: Context | undefined): SlotRegistry {
  const svc = (ctx as { get?(name: string): unknown } | undefined)?.get?.("slots");
  if (svc instanceof ClientSlotsService) return svc.registry;
  if (typeof svc === "object" && svc !== null && "registry" in svc) {
    return (svc as { registry: SlotRegistry }).registry;
  }
  return clientSlotsRegistry;
}
