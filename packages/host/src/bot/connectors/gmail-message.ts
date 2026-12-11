/**
 * Gmail message resources (REST `users.messages.get` or an MCP tool's JSON)
 * normalized into the Bot inbox's `FetchedEmail`.
 */
import type { FetchedEmail } from "./email-connector.ts";

export function decodeBase64UrlUtf8(raw: string): string {
  try {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    return Buffer.from(normalized, "base64").toString("utf8");
  } catch {
    return "";
  }
}

export function encodeBase64UrlUtf8(raw: string): string {
  return Buffer.from(raw, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** The first `text/plain` part of a MIME payload, else its HTML body stripped to text. */
export function extractMimePlainText(payload: Record<string, unknown> | undefined): string {
  if (!payload) return "";
  const mimeType = typeof payload.mimeType === "string" ? payload.mimeType : "";
  const body = payload.body as { data?: string } | undefined;
  if (mimeType === "text/plain" && typeof body?.data === "string") {
    return decodeBase64UrlUtf8(body.data).trim();
  }
  const parts = Array.isArray(payload.parts) ? (payload.parts as Array<Record<string, unknown>>) : [];
  for (const part of parts) {
    if (part.mimeType === "text/plain") {
      const text = extractMimePlainText(part);
      if (text) return text;
    }
  }
  for (const part of parts) {
    const nested = extractMimePlainText(part);
    if (nested) return nested;
  }
  if (typeof body?.data === "string") {
    return decodeBase64UrlUtf8(body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return "";
}

/** Case-insensitive lookup in a Gmail `payload.headers` array; `""` when absent. */
export function headerValue(headers: unknown, targetName: string): string {
  if (!Array.isArray(headers)) return "";
  const lower = targetName.toLowerCase();
  for (const h of headers) {
    if (h && typeof h === "object") {
      const rec = h as { name?: string; value?: string };
      if (rec.name?.toLowerCase() === lower && typeof rec.value === "string") {
        return rec.value.trim();
      }
    }
  }
  return "";
}

/** `Name <addr@x>` or a bare address inside `raw`, else `raw` trimmed. */
export function extractEmailAddress(raw: string): string {
  const angle = /<([^>]+)>/.exec(raw);
  if (angle?.[1]) return angle[1].trim();
  const bare = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/.exec(raw);
  return bare?.[1] ?? raw.trim();
}

/**
 * Normalize one message. Gmail REST resources carry `payload.headers`; MCP
 * servers may also flatten `from`, `subject`, `date`, or `body` onto the
 * record, which win when present. `uidPrefix` names messages without an id.
 */
export function normalizeGmailMessage(raw: Record<string, unknown>, idx: number, uidPrefix: string): FetchedEmail {
  const uid = String(raw.id ?? raw.messageId ?? raw.uid ?? raw.threadId ?? `${uidPrefix}-${idx}`);
  const payload = raw.payload && typeof raw.payload === "object" ? (raw.payload as Record<string, unknown>) : undefined;
  const headers = payload?.headers ?? raw.headers;

  const from =
    (typeof raw.from === "string" && raw.from) ||
    (typeof raw.sender === "string" && raw.sender) ||
    headerValue(headers, "From") ||
    "未知发件人";
  const replyHdr =
    (typeof raw.replyTo === "string" && raw.replyTo) ||
    headerValue(headers, "Reply-To") ||
    from;
  const subject =
    (typeof raw.subject === "string" && raw.subject) ||
    headerValue(headers, "Subject") ||
    "(无主题)";
  const dateStr =
    (typeof raw.date === "string" && raw.date) ||
    (typeof raw.receivedAt === "string" && raw.receivedAt) ||
    headerValue(headers, "Date") ||
    "";
  const internalDateMs =
    typeof raw.internalDate === "string" || typeof raw.internalDate === "number"
      ? Number(raw.internalDate)
      : NaN;
  const parsedDate = Number.isFinite(internalDateMs) && internalDateMs > 0
    ? internalDateMs
    : dateStr
      ? Date.parse(dateStr)
      : NaN;
  const receivedAt = Number.isFinite(parsedDate) ? parsedDate : Date.now();

  const bodyText =
    (typeof raw.body === "string" && raw.body.trim()) ||
    (typeof raw.text === "string" && raw.text.trim()) ||
    (typeof raw.plainText === "string" && raw.plainText.trim()) ||
    extractMimePlainText(payload) ||
    (typeof raw.snippet === "string" ? raw.snippet.trim() : "") ||
    (typeof raw.preview === "string" ? raw.preview.trim() : "");

  return {
    uid,
    sender: from,
    replyTo: extractEmailAddress(replyHdr),
    subject,
    dateHeader: dateStr,
    preview: bodyText.slice(0, 180) || "(正文为空)",
    fullBody: bodyText.slice(0, 3500),
    receivedAt,
  };
}
