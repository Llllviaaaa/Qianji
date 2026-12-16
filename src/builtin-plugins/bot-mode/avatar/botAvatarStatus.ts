import type { BotSideThreadStatus } from "@qianji/protocol";
import type { HalfbeatState } from "./halfbeatData.ts";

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
