/**
 * How the assistant messages of one agent turn become the single message a
 * transcript shows: one final answer, with everything before it as work steps.
 */
import { extractInlineThinking, foldThinking } from "./message-formats.ts";

/** One row inside a turn's folded process view. */
export type TurnWorkStep<Call> =
  | { kind: "thinking"; text: string }
  | { kind: "note"; text: string }
  | { kind: "tool"; call: Call };

/** The fields of a conversation message that merging reads or rewrites. */
export interface TurnMessage {
  id: string;
  role: string;
  content: string;
  timestamp: number;
  thinking?: string;
  toolCalls?: readonly { id: string }[];
  workSteps?: readonly TurnWorkStep<unknown>[];
  isStreaming?: boolean;
  isError?: boolean;
  error?: { message: string };
  isAborted?: boolean;
  stopReason?: string;
  durationMs?: number;
}

const RICH_ANSWER_FENCE = /```(?:qianji-rich|pidesktop-rich)/;

function splitThinking<M extends TurnMessage>(message: M): M {
  if (message.role !== "assistant") return message;
  const split = extractInlineThinking(message.content, message.thinking);
  if (split.content === message.content && split.thinking === message.thinking) return message;
  return { ...message, content: split.content, thinking: split.thinking };
}

/** Index of the message holding the final answer, or -1 while the turn has none. */
function finalAnswerIndex(messages: readonly TurnMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (RICH_ANSWER_FENCE.test(messages[index]?.content ?? "")) return index;
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    // Any text on or before a tool-calling message is narration that preceded those tool calls.
    if ((messages[index]?.toolCalls?.length ?? 0) > 0) return -1;
    if (messages[index]?.content.trim()) return index;
  }
  return -1;
}

function turnDurationMs(messages: readonly TurnMessage[]): number | undefined {
  const explicit = messages[messages.length - 1]?.durationMs;
  if (typeof explicit === "number" && explicit > 0) return explicit;
  const timestamps = messages.map((message) => message.timestamp).filter((value) => value > 0);
  const [start] = timestamps;
  const end = timestamps[timestamps.length - 1];
  if (timestamps.length < 2 || start === undefined || end === undefined) {
    return messages.find((message) => (message.durationMs ?? 0) > 0)?.durationMs;
  }
  return Math.max(0, end - start);
}

/** Calls in the order first seen, each carrying its latest state. */
function mergeToolCalls(messages: readonly TurnMessage[]): { id: string }[] | undefined {
  const byId = new Map<string, { id: string }>();
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) byId.set(call.id, { ...byId.get(call.id), ...call });
  }
  return byId.size === 0 ? undefined : [...byId.values()];
}

function workSteps(messages: readonly TurnMessage[], answer: string, answerIndex: number): TurnWorkStep<{ id: string }>[] {
  const steps: TurnWorkStep<{ id: string }>[] = [];
  messages.forEach((message, index) => {
    const thinking = foldThinking(message.thinking, answer);
    if (thinking) steps.push({ kind: "thinking", text: thinking });
    const note = message.content.trim();
    if (note && index !== answerIndex) steps.push({ kind: "note", text: note });
    for (const call of message.toolCalls ?? []) steps.push({ kind: "tool", call });
  });
  return steps;
}

/** Merge the consecutive assistant messages of one turn. `messages` must not be empty. */
export function mergeAssistantTurn<M extends TurnMessage>(messages: readonly M[]): M {
  const normalized = messages.map(splitThinking);
  const first = normalized[0];
  const last = normalized[normalized.length - 1];
  if (first === undefined || last === undefined) throw new Error("An assistant turn needs at least one message");
  const failed = [...normalized].reverse().find((message) => message.isError === true || message.error !== undefined);
  const error = failed?.error;
  let answerIndex = finalAnswerIndex(normalized);
  // A turn that died mid-way shows its last words as the answer.
  if (answerIndex < 0 && last.isError === true && last.content.trim() !== "") answerIndex = normalized.length - 1;
  const content = normalized[answerIndex]?.content
    || (last.isError === true ? (error?.message ?? failed?.content ?? "") : "");
  const steps = workSteps(normalized, content, answerIndex);
  const thinking = steps.flatMap((step) => (step.kind === "thinking" ? [step.text] : [])).join("\n\n") || undefined;
  return {
    ...last,
    id: first.id,
    content,
    thinking,
    workSteps: steps,
    toolCalls: mergeToolCalls(normalized),
    isStreaming: normalized.some((message) => message.isStreaming === true),
    isError: normalized.some((message) => message.isError === true),
    ...(error === undefined ? {} : { error }),
    isAborted: normalized.some((message) => message.isAborted === true),
    stopReason: last.stopReason,
    durationMs: turnDurationMs(normalized),
    timestamp: last.timestamp || first.timestamp,
  };
}
