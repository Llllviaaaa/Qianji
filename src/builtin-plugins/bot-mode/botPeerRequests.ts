/** The requests a Bot's turn sent to other Bots, read from its tool calls, for the chips under its reply. */

export interface BotPeerRequestChip {
  readonly kind: "ask" | "handoff";
  readonly bot: string;
}

export function extractPeerRequests(
  group: ReadonlyArray<{ readonly toolCalls?: readonly unknown[] }>,
): readonly BotPeerRequestChip[] | undefined {
  const chips: BotPeerRequestChip[] = [];
  for (const msg of group) {
    for (const raw of msg.toolCalls ?? []) {
      if (typeof raw !== "object" || raw === null) continue;
      const call = raw as { name?: unknown; args?: { bot?: unknown } };
      if (call.name !== "bot_ask" && call.name !== "bot_handoff") continue;
      const bot = typeof call.args?.bot === "string" ? call.args.bot.trim() : "";
      if (bot === "") continue;
      const kind = call.name === "bot_ask" ? "ask" : "handoff";
      if (!chips.some((chip) => chip.kind === kind && chip.bot === bot)) chips.push({ kind, bot });
    }
  }
  return chips.length > 0 ? chips : undefined;
}
