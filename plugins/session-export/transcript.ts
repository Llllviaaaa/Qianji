import {
  isRecord, mergeAssistantTurn, redactSensitiveText, splitAttachedFiles, splitMessageHeaders,
  type TurnMessage,
} from "@qianji/protocol";

export interface Passage { role: "user" | "assistant"; text: string; timestamp: number; truncated?: true }
export interface Turn { number: number; passages: Passage[] }
export interface Transcript { title: string; turns: Turn[]; replyOnly?: true }

const DEFAULT_TITLE = "千机会话";
const MASK = "[已隐藏]";

// A stack keeps embedded tags and unfinished private blocks out of the document.
// Unknown markup is displayed as text. It is never interpreted as HTML.
function stripPrivateBlocks(text: string): string {
  const tags = /<(\/?)(think(?:ing)?|thought|analysis|reasoning|tool[-_]?(?:call|response|result)|attachment|system-reminder)\b[^>]*>/gi;
  const stack: string[] = [];
  let from = 0;
  let visible = "";
  for (const tag of text.matchAll(tags)) {
    const name = tag[2]?.toLowerCase();
    if (!name) continue;
    if (stack.length === 0) visible += text.slice(from, tag.index);
    if (tag[1] === "/") {
      if (stack.at(-1) === name) stack.pop();
    } else if (!tag[0].endsWith("/>")) {
      stack.push(name);
    }
    from = (tag.index ?? 0) + tag[0].length;
  }
  return visible + (stack.length === 0 ? text.slice(from) : "");
}

export function protectText(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n").replace(/[\p{Cc}\p{Cf}]/gu, ch =>
    ch === "\n" || ch === "\t" || ch === "\u200d" ? ch : "");
  const body = splitMessageHeaders(splitAttachedFiles(normalized).text).text;
  const text = stripPrivateBlocks(body)
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi, MASK)
    .replace(/!\[[^\r\n\]]*\]\([^\r\n)]*\)|<img\b[^>]*>|data:[\w+./-]+(?:;[\w=.-]+)*,[^\s"'<>)]*/gi, MASK)
    .replace(/\b((?:https?|ssh|ftp|mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/)[^/\s@]+@/gi, "$1" + MASK + "@")
    .replace(/\b(?:authorization|proxy-authorization|x-api-key|set-cookie|cookie)\s*[:=][^\r\n]*/gi, MASK)
    .replace(/(?:\b[\w-]{0,96}(?:api[-_]?key|secret|token|password|passwd|private[-_]?key|credential|access[-_]?key|auth)\b|密码|密钥|口令|令牌|验证码)["']?[ \t]*(?:[:=：]|是)[ \t]*[^\r\n]*/gi, MASK)
    .replace(/\b(?:bearer|basic)\s+[a-z0-9._~+/=-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi, MASK)
    .replace(/[\w.+-]{1,128}@[\w.-]{1,253}\.[a-z]{2,}\b|(?<!\d)(?:\+?86[ -]?)?1[3-9]\d{9}(?!\d)/gi, MASK)
    .replace(/\b[A-Z]:[\\/]Users[\\/][^\\/\s]+|\/(?:Users|home)\/[^/\s]+/gi, MASK)
    .trim();
  return redactSensitiveText(text).replaceAll("[REDACTED]", MASK);
}

function safeTime(value: unknown): number {
  return typeof value === "number" && value > 0 && Number.isFinite(new Date(value).getTime()) ? value : 0;
}

/** Only public prose crosses into preview state. Never carry raw messages, ids, tools, attachments or metadata. */
export function collectTranscript(name: string, rows: readonly unknown[]): Transcript {
  const turns: Turn[] = [];
  let passages: Passage[] = [];
  let answers: TurnMessage[] = [];
  const finish = () => {
    if (answers.length) {
      const final = mergeAssistantTurn(answers);
      const text = protectText(final.content);
      if (text) passages.push({
        role: "assistant", timestamp: final.timestamp, text,
        ...(final.stopReason === "length" ? { truncated: true } : {}),
      });
    }
    if (passages.length) turns.push({ number: turns.length + 1, passages });
    passages = [];
    answers = [];
  };
  for (const row of rows) {
    if (!isRecord(row) || row.isMeta || row.isCompactSummary || row.toolUseResult) continue;
    const content = typeof row.content === "string" ? row.content : "";
    const timestamp = safeTime(row.timestamp);
    if (row.role === "user") {
      finish();
      const text = protectText(content);
      if (text) passages.push({ role: "user", timestamp, text });
    } else if (row.role === "assistant") {
      // Text before a tool request is interim narration, even when it contains a rich fence.
      if (row.isStreaming || row.isError || row.isAborted || row.error || row.stopReason === "toolUse"
        || row.stopReason === "error" || row.stopReason === "aborted"
        || (Array.isArray(row.toolCalls) && row.toolCalls.length > 0)) {
        answers = [];
      } else {
        // Strip nested reasoning before the transcript merger splits a leading <think> at its first closing tag.
        answers.push({
          id: "", role: "assistant", timestamp, content: stripPrivateBlocks(content),
          stopReason: typeof row.stopReason === "string" ? row.stopReason : undefined,
        });
      }
    }
  }
  finish();
  return { title: protectText(name) || DEFAULT_TITLE, turns };
}

export function selectTranscript(source: Transcript, omitted: ReadonlySet<number>, masks: readonly string[]): Transcript {
  const hide = (text: string) => masks.reduce((value, secret) => secret ? value.replaceAll(secret, MASK) : value, text);
  // Auto-generated titles often repeat the first question, even when that turn has been removed.
  return {
    ...(source.replyOnly ? { replyOnly: true } : {}),
    title: omitted.size ? DEFAULT_TITLE : hide(source.title),
    turns: source.turns.filter(turn => !omitted.has(turn.number)).map(turn => ({
      number: turn.number,
      passages: turn.passages.map(part => ({ ...part, text: hide(part.text) })),
    })),
  };
}

// Work from the already filtered, masked preview. Never re-read an excluded turn or a raw title.
export function lastCompleteReply(source: Transcript): Transcript {
  const reply: Transcript = { title: "千机回复", replyOnly: true, turns: [] };
  for (let i = source.turns.length - 1; i >= 0; i--) {
    const part = source.turns[i]?.passages.at(-1);
    if (part?.role !== "assistant" || part.truncated) continue;
    reply.turns.push({ number: 1, passages: [part] });
    break;
  }
  return reply;
}

export function sameTranscript(a: Transcript, b: Transcript): boolean {
  if (a === b) return true;
  if (a.title !== b.title || a.replyOnly !== b.replyOnly || a.turns.length !== b.turns.length) return false;
  return a.turns.every((turn, i) => {
    const match = b.turns[i];
    return match !== undefined && turn.passages.length === match.passages.length && turn.passages.every((part, j) => {
      const next = match.passages[j];
      return part.role === next?.role && part.text === next.text
        && part.timestamp === next.timestamp && part.truncated === next.truncated;
    });
  });
}
