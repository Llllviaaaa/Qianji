/**
 * Parsers for structured text inside messages: the diff fence in a confirmation
 * request, inline `<think>` reasoning, and `::code-comment{}` review findings.
 * The host UI and plugins render the same messages, so they share one reading.
 */

export interface ConfirmDiffMessage {
  readonly before: string;
  /** Lines of the first ```diff fence, or null when the message has none. */
  readonly diffLines: readonly string[] | null;
  readonly after: string;
}

export function parseConfirmDiffMessage(message: string): ConfirmDiffMessage {
  const lfStart = message.indexOf("```diff\n");
  const crlfStart = lfStart < 0 ? message.indexOf("```diff\r\n") : -1;
  const start = lfStart >= 0 ? lfStart : crlfStart;
  if (start < 0) return { before: message, diffLines: null, after: "" };
  const bodyStart = start + (lfStart >= 0 ? "```diff\n".length : "```diff\r\n".length);
  const fenceEnd = message.indexOf("\n```", bodyStart);
  if (fenceEnd < 0) return { before: message, diffLines: null, after: "" };
  return {
    before: message.slice(0, start).trim(),
    diffLines: message.slice(bodyStart, fenceEnd).replace(/\r\n/g, "\n").split("\n"),
    after: message.slice(fenceEnd + "\n```".length).trim(),
  };
}

const LEADING_THINK_OPEN = /^\s*<(think(?:ing)?)>(?:\r?\n)?/i;
const THINK_CLOSE = /<\/think>\s*/i;
const THINKING_CLOSE = /<\/thinking>\s*/i;
const DRAFT_OPENER = /(?:^|\n)(?:好的[，, ]*)?(?:我来(?:给你)?(?:整理|总结|说明|回答)|下面是|以下是)/;
const INCOMPLETE_TAIL = /\n+(?:#{1,6}\s*)?(?:\d+\.|[-*])\s*$/;

/**
 * Extract leading `<think>...</think>` and `<thinking>...</thinking>` (including unclosed
 * trailing blocks while streaming) emitted inside `content` by OpenAI-compatible relays,
 * Grok, Ollama, vLLM, Qwen3, or DeepSeek proxies so `showThinking` consistently governs
 * both native `thinking` deltas and inline reasoning tags.
 */
export function extractInlineThinking(
  content: string | undefined,
  existingThinking?: string,
): { content: string; thinking: string | undefined } {
  let remaining = content ?? "";
  const extracted: string[] = [];

  for (;;) {
    const openMatch = LEADING_THINK_OPEN.exec(remaining);
    if (openMatch === null) break;
    const closeRe = (openMatch[1] ?? "").toLowerCase() === "thinking" ? THINKING_CLOSE : THINK_CLOSE;
    remaining = remaining.slice(openMatch[0].length);
    const closeMatch = closeRe.exec(remaining);
    if (closeMatch === null) {
      const partial = remaining.trim();
      if (partial !== "") extracted.push(partial);
      remaining = "";
      break;
    }
    const block = remaining.slice(0, closeMatch.index).trim();
    if (block !== "") extracted.push(block);
    remaining = remaining.slice(closeMatch.index + closeMatch[0].length);
  }

  const base = (existingThinking ?? "").trim();
  const inlineText = extracted.join("\n\n").trim();
  const merged =
    base !== "" && inlineText !== ""
      ? base.includes(inlineText) ? base : `${base}\n\n${inlineText}`
      : base || inlineText;

  return { content: remaining, thinking: merged || undefined };
}

const CLOSED_THINK_BLOCK = /<(think(?:ing)?|thought)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi;
const UNCLOSED_THINK_BLOCK = /<(?:think(?:ing)?|thought)(?:\s[^>]*)?>[\s\S]*$/i;

/** Remove reasoning blocks anywhere in `text`, including one still open at the end. */
export function stripThinkBlocks(text: string): string {
  return text.replace(CLOSED_THINK_BLOCK, "").replace(UNCLOSED_THINK_BLOCK, "");
}

function isAnswerDraft(text: string, content?: string): boolean {
  const heading = text.match(/^#{1,6}\s+(.+)$/m)?.[1]?.trim();
  if (heading && content?.includes(heading)) return true;
  if (/^(?:好的[，,]?)?我来(?:给你)?(?:整理|总结|说明|回答)/.test(text)) return true;
  if (/^(?:下面是|以下是)/.test(text) && (content ?? "").trim().length > 40) return true;
  return false;
}

/** Work-log thinking: keep the plan, drop the unfinished answer draft Codex/Claude would never show. */
export function foldThinking(thinking: string | undefined, content?: string): string {
  let text = (thinking ?? "").replace(/\r\n/g, "\n").trim();
  if (text === "") return "";

  const headingAt = text.search(/\n#{1,6}\s+\S/);
  if (headingAt > 0) text = text.slice(0, headingAt).trim();

  const draft = text.match(DRAFT_OPENER);
  if (draft?.index !== undefined && draft.index > 24) {
    text = text.slice(0, draft.index).trim();
  }

  text = text.replace(INCOMPLETE_TAIL, "").trim();
  if (text === "" || isAnswerDraft(text, content)) return "";
  return text;
}

const DIRECTIVE_RE = /::code-comment\{([^}\n]*)\}/g;
const ATTRIBUTE_RE = /([A-Za-z][\w-]*)=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))/g;

export interface CodeCommentDirective {
  /** Character offset of the directive in the message, for stable ids. */
  readonly offset: number;
  readonly title: string;
  readonly body: string;
  readonly file: string;
  readonly start: number | null;
  readonly end: number | null;
  readonly priority: number | null;
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const [, key, double, single, bare] of source.matchAll(ATTRIBUTE_RE)) {
    if (key === undefined) continue;
    attributes[key] = (double ?? single ?? bare ?? "").replace(/\\([\\"'])/g, "$1").replace(/\\n/g, "\n");
  }
  return attributes;
}

function positiveLine(value: string | undefined): number | null {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Review findings in a message; directives missing a title, body or file are skipped. */
export function parseCodeCommentDirectives(content: string): CodeCommentDirective[] {
  return [...content.matchAll(DIRECTIVE_RE)].flatMap((match) => {
    const { title, body, file, start, end, priority } = parseAttributes(match[1] ?? "");
    if (!title || !body || !file) return [];
    const first = positiveLine(start);
    const rank = Number.parseInt(priority ?? "", 10);
    return [{
      offset: match.index,
      title,
      body,
      file,
      start: first,
      end: positiveLine(end) ?? first,
      priority: Number.isFinite(rank) ? rank : null,
    }];
  });
}

export function stripCodeReviewDirectives(content: string): string {
  return content
    .replace(DIRECTIVE_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Comparison key for a file named by a review comment or a diff. */
export function normalizeReviewPath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
}

/** Whether two names refer to one file; either may be relative to a deeper directory. */
export function matchesReviewPath(left: string, right: string): boolean {
  const a = normalizeReviewPath(left);
  const b = normalizeReviewPath(right);
  if (a === "" || b === "") return false;
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

/** A review finding, tied to the message that made it. */
export interface CodeReviewComment extends Omit<CodeCommentDirective, "offset"> {
  id: string;
  messageId: string;
}

export function reviewCommentsOfMessage(message: { id: string; content: string }): CodeReviewComment[] {
  return parseCodeCommentDirectives(message.content).map(({ offset, ...comment }) => ({
    id: `${message.id}:${offset}`,
    ...comment,
    messageId: message.id,
  }));
}

/** The findings in a transcript. Only the assistant makes them; a user quoting one does not. */
export function reviewCommentsOfMessages(
  messages: readonly { id: string; role: string; content: string }[],
): CodeReviewComment[] {
  return messages.filter((message) => message.role === "assistant").flatMap(reviewCommentsOfMessage);
}

/** A line comment the user wrote on a diff, not yet sent to the agent. */
export interface DraftReviewComment {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly side: "new" | "old";
  readonly lineText: string;
  readonly body: string;
}

/** The message that asks the agent to act on those comments. */
export function formatDraftCommentsPrompt(comments: readonly DraftReviewComment[]): string {
  if (comments.length === 0) return "";
  const lines: string[] = [`请根据以下 ${comments.length} 条代码审查行内批注进行修改：`, ""];
  comments.forEach((item, index) => {
    const loc = item.side === "old" ? `${item.file} (旧行 ${item.line})` : `${item.file}:${item.line}`;
    lines.push(`${index + 1}. **${loc}**`);
    const snippet = item.lineText.trim();
    if (snippet !== "") lines.push(`   > \`${snippet.slice(0, 140)}\``);
    lines.push(`   - 修改意见：${item.body.trim()}`);
  });
  lines.push("", "请逐项应用上述修改，并简要说明改动内容。");
  return lines.join("\n");
}
