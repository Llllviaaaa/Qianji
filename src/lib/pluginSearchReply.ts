import { isRecord, type MarketSearchReply } from "@qianji/protocol";
import type { UiMessage, UiToolCall } from "../types";

function validCard(card: unknown): card is MarketSearchReply["matches"][number] {
  return isRecord(card) && [card.id, card.name, card.version, card.reason].every(value => typeof value === "string") &&
    [card.sourceId, card.revision, card.sourceName].every(value => value === undefined || typeof value === "string") &&
    typeof card.status === "string" && ["available", "installed", "update", "blocked", "builtin"].includes(card.status);
}

export function readPluginSearchResult(call: UiToolCall): MarketSearchReply | null {
  if (call.name !== "find_plugin" || call.running || call.isError || !call.result || call.result.length > 32_768) return null;
  try {
    const reply: unknown = JSON.parse(call.result);
    if (isRecord(reply) && reply.type === "qianji-plugin-search" && Array.isArray(reply.matches) &&
        reply.matches.length <= 4 && reply.matches.every(validCard)) {
      return { type: reply.type, matches: reply.matches };
    }
  } catch {
    // Truncated or legacy tool output falls back to the ordinary tool card.
  }
  return null;
}

/** Local slash commands use the same overridable conversation.toolCall slot as live Agent results. */
export function slashReply(name: string, output: string, nonce: string): Pick<UiMessage, "content" | "toolCalls"> {
  if (name === "find-plugin") {
    const call: UiToolCall = { id: "find-plugin-" + nonce, name: "find_plugin", args: {}, running: false, result: output };
    if (readPluginSearchResult(call)) return { content: "", toolCalls: [call] };
  }
  return { content: output };
}
