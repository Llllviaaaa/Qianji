/** Address Bot calls to the Bot on screen, and drop the answers of one the user has left. */
import type { RpcParamsOf } from "@qianji/protocol";
import { botDataStore } from "./botUiAtoms";

/** Thrown when the answer is for a Bot that is no longer on screen. The work itself was done. */
export class BotSwitchedError extends Error {
  constructor() {
    super("已切换到另一个 Bot");
    this.name = "BotSwitchedError";
  }
}

/** Uploads finish into the draft they belong to, and the rest act on what all Bots share. */
const OUTLIVES_SWITCH = ["bot.files.", "bot.roster.", "bot.server.", "bot.computer.", "bot.connector", "bot.mcp."];

/** Name the Bot on screen, unless the call names one itself. The first Bot goes unnamed, as it always did. */
export function botParams<M extends string>(method: M, params: RpcParamsOf<M> | undefined): RpcParamsOf<M> | undefined {
  const { botId } = botDataStore.get();
  if (botId === undefined || !method.startsWith("bot.")) return params;
  const addressed: object = { botId, ...params };
  return addressed as RpcParamsOf<M>;
}

/** Undefined when it makes no difference whether the user switches Bots meanwhile. */
export function watchBotSwitch(method: string): (() => boolean) | undefined {
  if (!method.startsWith("bot.") || OUTLIVES_SWITCH.some((prefix) => method.startsWith(prefix))) return undefined;
  const { botId } = botDataStore.get();
  return () => botDataStore.get().botId !== botId;
}
