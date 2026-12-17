import type { BotAvatarPresetId, BotRosterEntry, BotSideThreadStatus } from "@qianji/protocol";
import { DEFAULT_HALFBEAT_COAT, presetOfLook, resolveHalfbeatLook } from "./halfbeatCoat.ts";
import { HALFBEAT_COAT_IDS, type HalfbeatState } from "./halfbeatData.ts";

export interface AvatarStatusInput {
  readonly mainSessionId: string;
  readonly sideThreads: readonly { readonly sessionId: string; readonly status?: BotSideThreadStatus }[];
  readonly pendingApprovals: readonly unknown[];
}

/**
 * What the Bot's avatar shows, read from the same data as the sidebar rows.
 * The order is the order of urgency: someone is waiting on you, then work in
 * progress, then a failure of the main chat. Everything else is rest.
 * ("thinking" has no signal of its own yet; previews and the stage use it.)
 */
export function botAvatarState(input: AvatarStatusInput): HalfbeatState {
  if (input.pendingApprovals.length > 0 || input.sideThreads.some((t) => t.status === "awaiting-approval")) {
    return "waiting";
  }
  if (input.sideThreads.some((t) => t.status === "running")) return "working";
  const main = input.sideThreads.find((t) => t.sessionId === input.mainSessionId);
  if (main?.status === "error") return "blocked";
  return "idle";
}

/** The same order of urgency for a Bot that is not on screen, read from its row in the list. */
export function rosterAvatarState(bot: BotRosterEntry): HalfbeatState {
  if (bot.loadError !== undefined) return "blocked";
  if (bot.pendingApprovals > 0) return "waiting";
  return bot.status === "running" ? "working" : "idle";
}

/** A coat no other Bot wears, so the rows can be told apart at a glance. */
export function freshPreset(bots: readonly BotRosterEntry[]): BotAvatarPresetId {
  const worn = new Set(bots.map((bot) => resolveHalfbeatLook(bot.avatarPreset).coat));
  const coat = HALFBEAT_COAT_IDS.find((id) => !worn.has(id)) ?? HALFBEAT_COAT_IDS[bots.length % HALFBEAT_COAT_IDS.length];
  return presetOfLook({ shape: "comet", coat: coat ?? DEFAULT_HALFBEAT_COAT });
}
