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

export function groupMessagesIntoTurns(messages: readonly UiMessage[]): readonly ConversationTurnGroup[] {
  const displayMessages = collapseConsecutiveAssistantMessages(messages);
  const rawTurns: Array<{
    key: string;
    userMessage?: UiMessage;
    assistantMessages: UiMessage[];
  }> = [];

  for (const message of displayMessages) {
    if (message.role === "user") {
      rawTurns.push({
        key: `turn-${message.id}`,
        userMessage: message,
        assistantMessages: [],
      });
      continue;
    }
    const current = rawTurns[rawTurns.length - 1];
    if (current === undefined) {
      rawTurns.push({
        key: `turn-leading-${message.id}`,
        assistantMessages: [message],
      });
    } else {
      current.assistantMessages.push(message);
    }
  }

  return rawTurns.map((turn, index) => ({
    key: turn.key,
    turnIndex: index,
    ...(turn.userMessage === undefined ? {} : { userMessage: turn.userMessage }),
    assistantMessages: turn.assistantMessages,
    isLastTurn: index === rawTurns.length - 1,
  }));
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

export function summarizeToolArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  if (entries.length === 0) return "";
  const primaryKeys = ["path", "file", "filePath", "command", "cmd", "query", "pattern", "url"];
  for (const key of primaryKeys) {
    const val = args[key];
    if (typeof val === "string" && val.trim() !== "") {
      return singleLineExcerpt(val, 72);
    }
  }
  try {
    return singleLineExcerpt(JSON.stringify(args), 72);
  } catch {
    return "";
  }
}

export function fileBaseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function fileFolderOf(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.includes("/") ? normalized.slice(0, normalized.lastIndexOf("/")) : "";
}
