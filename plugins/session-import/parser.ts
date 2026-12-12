import { isRecord, redactSensitiveText } from "@qianji/protocol";

type Source = "Claude Code" | "Codex" | "Pi / OMP";
type Role = "user" | "assistant";
export interface TranscriptLine { role: Role; text: string }
export interface Transcript {
  id: string;
  source: Source;
  messages: TranscriptLine[];
}
export interface Preview extends Transcript { unreadable: number; masked: number }
interface Candidate {
  source: Source;
  role: Role;
  content: unknown;
  event?: boolean;
  key?: unknown;
}

export class ImportIssue extends Error {}
const MIB = 1024 * 1024;
export const FILE_LIMIT_MB = 128;
const MAX_LINE = 8 * MIB;
const MASK = "[已隐藏]";

// Import only visible dialogue. Never deserialize upstream tool calls into Qianji messages.
// https://github.com/anthropics/claude-agent-sdk-python/blob/main/tests/test_sessions.py
// https://github.com/openai/codex/blob/main/codex-rs/app-server/tests/common/rollout.rs
// https://github.com/can1357/oh-my-pi/blob/main/docs/session.md
function dialogue(row: Record<string, unknown>): Candidate | undefined {
  const { type, message, payload } = row;
  if (row.isMeta || row.isSidechain || row.isCompactSummary || row.toolUseResult) return;
  if (isRecord(message)) {
    const { content, role } = message;
    if ((type === "user" || type === "assistant") && (role === undefined || role === type)) {
      return { source: "Claude Code", role: type, content, key: row.uuid };
    }
    if (type === "message" && (role === "user" || role === "assistant")) {
      return { source: "Pi / OMP", role, content, key: row.id };
    }
  }
  if (!isRecord(payload)) return;
  const { role, content } = payload;
  if (type === "response_item" && payload.type === "message" && (role === "user" || role === "assistant")) {
    return { source: "Codex", role, content, key: payload.id };
  }
  if (type === "event_msg" && (payload.type === "user_message" || payload.type === "agent_message")) {
    return {
      source: "Codex", role: payload.type === "user_message" ? "user" : "assistant",
      content: payload.message, event: true,
    };
  }
}

function visibleText({ role, content }: Candidate): string {
  const allowed = role === "user" ? "input_text" : "output_text";
  const fragments = typeof content === "string" ? [content] : Array.isArray(content)
    ? content.flatMap(part => isRecord(part) && (part.type === "text" || part.type === allowed) &&
      typeof part.text === "string" ? [part.text] : []) : [];
  return fragments.filter(part => role !== "user" || !/^\s*(?:# AGENTS\.md instructions for |<(?:environment_context|permissions instructions|local-command-|command-|system-reminder|task-notification|turn_aborted|user_instructions|skills_instructions)\b)/i.test(part))
    .join("\n").replace(/\r\n?/g, "\n").trim();
}

function protectText(text: string): string {
  // Cover common environment variables and multi-word values in addition to the shared credential rules.
  const clean = text
    .replace(/[\p{Cc}\p{Cf}]/gu, ch => ch === "\n" || ch === "\t" ? ch : "")
    .replace(/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|$)/g, MASK)
    .replace(/\b(?:authorization|proxy-authorization|set-cookie|cookie)\s*:[^\n]*/gi, MASK)
    .replace(/\b(?:[\w-]{1,64}[_-])?(?:api[_-]?key|token|password|passwd|secret|credential|private[_-]?key)["']?\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;&]+)/gi, MASK)
    .replace(/(:\/\/)[^/\s@]+@/g, "$1" + MASK + "@")
    .replace(/(?:[A-Z]:[\\/]Users[\\/]|\/(?:home|Users)\/)[^\\/\n]+/gi, "~")
    .replace(/[\w.+%-]{1,128}@[\w.-]{1,200}\.[a-z]{2,}/gi, MASK);
  return redactSensitiveText(clean).trim();
}

// Stream bounded lines so a single embedded attachment cannot grow the parser without limit.
async function* jsonLines(file: Blob): AsyncGenerator<string | null> {
  const reader = file.stream().pipeThrough(new TextDecoderStream("utf-8", { fatal: true })).getReader();
  let pending = "";
  let oversized = false;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const parts = chunk.value.split("\n");
      for (const [i, part] of parts.entries()) {
        if (pending.length + part.length > MAX_LINE) oversized = true;
        if (!oversized) pending += part;
        if (i === parts.length - 1) break;
        if (oversized || pending.trim()) yield oversized ? null : pending;
        oversized = false;
        pending = "";
      }
    }
    if (oversized || pending.trim()) yield oversized ? null : pending;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function previewTranscript(file: Blob): Promise<Preview> {
  if (file.size > FILE_LIMIT_MB * MIB) throw new ImportIssue(`文件超过 ${FILE_LIMIT_MB} MB，请按完整行拆分后导入。`);
  const seen = new Set<string>();
  const canonical = new Set<Role>();
  const rows: { message: TranscriptLine; event?: boolean; masked: boolean }[] = [];
  let source: Source | undefined;
  let unreadable = 0;
  let chars = 0;
  try {
    for await (const line of jsonLines(file)) {
      let row: unknown;
      try {
        row = line === null ? null : JSON.parse(line);
      } catch {
        unreadable++;
        continue;
      }
      if (!isRecord(row)) { unreadable++; continue; }
      const candidate = dialogue(row);
      if (!candidate) continue;
      const raw = visibleText(candidate);
      if (!raw) continue;
      const { role, key, event } = candidate;
      if (source && source !== candidate.source) throw new ImportIssue("同一文件中有多种对话格式，请分开导入。");
      source = candidate.source;
      if (typeof key === "string" && key) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      chars += raw.length;
      if (rows.length >= 20_000 || chars > 8 * MIB) throw new ImportIssue("对话内容过多，请按完整行拆分后导入。");
      const text = protectText(raw);
      if (!text) continue;
      if (!event) canonical.add(role);
      rows.push({ message: { role, text }, event, masked: text !== raw });
    }
  } catch (error) {
    if (error instanceof ImportIssue) throw error;
    throw new ImportIssue("无法读取文件，请检查是否是 UTF-8 编码的 JSONL 文件。");
  }
  if (!source || !rows.length) throw new ImportIssue("没有找到可导入的用户或助手文本，请检查 JSONL 格式。");
  // Codex emits both response_item and event_msg. Use the latter only for roles without canonical messages.
  const included = rows.filter(row => !row.event || !canonical.has(row.message.role));
  const messages = included.map(row => row.message);
  // Stable across file renames and changing metadata. Never persist source names, paths, IDs or the raw JSON.
  const bytes = new TextEncoder().encode(JSON.stringify([source, messages]));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const id = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  return { id, source, messages, masked: included.filter(row => row.masked).length, unreadable };
}

export function handoverText({ source, messages }: Transcript): string {
  const title = messages.find(m => m.role === "user")?.text ?? messages[0]?.text ?? "";
  return [
    "千机 · 会话交接记录", `来源  ${source}    对话文本  ${messages.length} 条`,
    `主题  ${title.replace(/\s+/g, " ").slice(0, 90)}`,
    "以下是只读摘录，可能有脱敏或省略。工具执行结果和权限未导入，请自行核实。",
    ...messages.map((m, i) => `${i + 1}. ${m.role === "user" ? "用户" : "助手"}\n${m.text}`),
  ].join("\n\n") + "\n";
}
