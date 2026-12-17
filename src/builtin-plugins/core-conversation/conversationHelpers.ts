/**
 * Pure transcript, turn grouping, live plan, code-fence splitting, and
 * approval dialog helpers for the built-in `core-conversation` plugin (ADR 0023).
 */
import { mergeAssistantTurn, parseSlashCommandText, splitAttachedFiles, splitMessageHeaders } from "@qianji/protocol";
import type { UiMessage } from "@qianji/client";

export interface ConversationTurnGroup {
  readonly key: string;
  readonly turnIndex: number;
  readonly userMessage?: UiMessage;
  readonly assistantMessages: readonly UiMessage[];
  readonly isLastTurn: boolean;
}

/** Collapse consecutive assistant messages from one agent turn into a single display message. */
export function collapseConsecutiveAssistantMessages(messages: readonly UiMessage[]): UiMessage[] {
  const out: UiMessage[] = [];
  let bucket: UiMessage[] = [];
  const flush = () => {
    if (bucket.length === 0) return;
    out.push(mergeAssistantTurn(bucket));
    bucket = [];
  };
  for (const message of messages) {
    if (message.role === "assistant") {
      bucket.push(message);
      continue;
    }
    flush();
    out.push(message);
  }
  flush();
  return out;
}

// The store replaces individual messages on a delta or edit. Only reuse a turn
// when every input reference and its position still match, including on rewind.
const turnCache = new WeakMap<UiMessage, {
  readonly inputs: readonly UiMessage[];
  readonly turn: ConversationTurnGroup;
}>();

export function groupMessagesIntoTurns(
  messages: readonly UiMessage[],
  limit = Infinity,
): readonly ConversationTurnGroup[] {
  const starts: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (i === 0 || messages[i].role === "user") starts.push(i);
  }

  // Count older turns but don't normalize their answers, tools and reasoning
  // until that page is actually opened.
  const turns: ConversationTurnGroup[] = [];
  for (let turnIndex = Math.max(0, starts.length - limit); turnIndex < starts.length; turnIndex++) {
    const start = starts[turnIndex];
    const end = starts[turnIndex + 1] ?? messages.length;
    const first = messages[start];
    const isLastTurn = end === messages.length;
    const cached = turnCache.get(first);
    if (cached !== undefined &&
        cached.turn.turnIndex === turnIndex &&
        cached.turn.isLastTurn === isLastTurn &&
        cached.inputs.length === end - start &&
        cached.inputs.every((message, offset) => message === messages[start + offset])) {
      turns.push(cached.turn);
      continue;
    }
    const inputs = messages.slice(start, end);
    const user = first.role === "user";
    const turn = {
      key: user ? `turn-${first.id}` : `turn-leading-${first.id}`,
      turnIndex,
      ...(user ? { userMessage: first } : {}),
      assistantMessages: collapseConsecutiveAssistantMessages(user ? inputs.slice(1) : inputs),
      isLastTurn,
    };
    turnCache.set(first, { inputs, turn });
    turns.push(turn);
  }
  return turns;
}

export function singleLineExcerpt(text: string, maxLen = 46): string {
  let clean = splitMessageHeaders(splitAttachedFiles(text).text).text.trim();
  const slash = parseSlashCommandText(clean);
  if (slash !== null) {
    const label = slash.skillName !== undefined ? `✦ ${slash.skillName}` : `/${slash.command}`;
    clean = slash.args !== "" ? `${label} ${slash.args}` : label;
  }
  clean = clean.replace(/\s+/g, " ").trim();
  if (clean === "") return "（图片或附件）";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function formatMessageClock(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const date = new Date(timestamp);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function formatRunDuration(durationMs: number): string {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
}

export function diffLineClass(line: string): string {
  if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("@@")) {
    return "diff-line diff-meta";
  }
  if (line.startsWith("+")) return "diff-line diff-add";
  if (line.startsWith("-")) return "diff-line diff-del";
  return "diff-line";
}

/** Submit an approval text field on its submit key: Ctrl/Cmd+Enter in the editor, Enter elsewhere. */
export function submitOnFieldKey(
  method: string,
  event: {
    readonly key: string;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    readonly nativeEvent: { readonly isComposing: boolean };
    preventDefault(): void;
  },
  submit: () => void,
): void {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  if (method === "editor" ? !(event.ctrlKey || event.metaKey) : event.shiftKey) return;
  event.preventDefault();
  submit();
}

/** Escape cancels an approval dialog; in a choice list the digits 1-9 pick an option. */
export function handleDialogShortcut(
  request: { readonly method: string; readonly options?: readonly string[] },
  event: {
    readonly key: string;
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    preventDefault(): void;
  },
  cancel: () => void,
  select: (option: string) => void,
): void {
  if (event.key === "Escape") {
    event.preventDefault();
    cancel();
    return;
  }
  if (request.method !== "select" || event.altKey || event.ctrlKey || event.metaKey) return;
  const index = Number(event.key) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= 9) return;
  const picked = request.options?.[index];
  if (picked === undefined) return;
  event.preventDefault();
  select(picked);
}
