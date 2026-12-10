/**
 * Direct Official Google Workspace REST API Clients (`Gmail v1`, `Calendar v3`, `Drive v3`)
 * (`packages/host/src/bot/connectors/google-workspace-api.ts`).
 *
 * Executes standard Google REST API requests directly with OS-Keychain-managed OAuth 2.0
 * tokens (`google-oauth/<connectorId>`), matching ChatGPT / Grok / Meta Muse native connectors.
 */
import type { McpOAuthTokenStore } from "../../mcp-oauth-store.ts";
import { summarizeCalendarDay, type CalendarSyncResult } from "./calendar-connector.ts";
import type { FetchedEmail } from "./email-connector.ts";
import { encodeBase64UrlUtf8, normalizeGmailMessage } from "./gmail-message.ts";
import { googleApiFetch } from "./google-oauth.ts";

export interface GoogleApiBaseOverrides {
  readonly gmailApiBase?: string;
  readonly calendarApiBase?: string;
  readonly driveApiBase?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface GoogleDriveFileSummary {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly modifiedTime?: string;
  readonly webViewLink?: string;
}

function buildRfc2822RawMessage(input: { to: string; subject: string; body: string }): string {
  const cleanTo = input.to.replace(/[\r\n]+/g, " ").trim();
  const cleanSubject = input.subject.replace(/[\r\n]+/g, " ").trim();
  const encodedSubject = `=?UTF-8?B?${Buffer.from(cleanSubject, "utf8").toString("base64")}?=`;
  const mime = [
    `To: ${cleanTo}`,
    `Subject: ${encodedSubject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    input.body,
  ].join("\r\n");
  return encodeBase64UrlUtf8(mime);
}

export async function syncGmailMessages(
  oauthStore: McpOAuthTokenStore,
  options?: { limit?: number; query?: string } & GoogleApiBaseOverrides,
): Promise<FetchedEmail[]> {
  const base = (options?.gmailApiBase ?? process.env.QIANJI_GMAIL_API_BASE ?? "https://gmail.googleapis.com/gmail/v1").replace(/\/+$/, "");
  const limit = Math.max(1, Math.min(25, options?.limit ?? 8));
  const query = options?.query?.trim() || "in:inbox";
  const listUrl = `${base}/users/me/messages?maxResults=${limit}&q=${encodeURIComponent(query)}`;

  const listRes = await googleApiFetch(oauthStore, "gmail", listUrl, undefined, options?.fetchImpl);
  if (!listRes.ok) {
    const text = await listRes.text().catch(() => "");
    throw new Error(`Gmail API 拉取收件箱失败：HTTP ${listRes.status} ${text.slice(0, 160)}`);
  }
  const listJson = (await listRes.json()) as { messages?: Array<{ id?: string }> };
  const stubs = (listJson.messages ?? []).filter((m): m is { id: string } => typeof m.id === "string" && m.id.length > 0).slice(0, limit);
  if (stubs.length === 0) return [];

  const details = await Promise.all(
    stubs.map(async (stub, idx) => {
      const detailUrl = `${base}/users/me/messages/${encodeURIComponent(stub.id)}?format=full`;
      const res = await googleApiFetch(oauthStore, "gmail", detailUrl, undefined, options?.fetchImpl);
      if (!res.ok) return null;
      const json = (await res.json()) as Record<string, unknown>;
      return normalizeGmailMessage(json, idx, "gmail");
    }),
  );
  return details.filter((m): m is FetchedEmail => m !== null);
}

export async function getGmailMessageById(
  oauthStore: McpOAuthTokenStore,
  messageId: string,
  overrides?: GoogleApiBaseOverrides,
): Promise<FetchedEmail> {
  const base = (overrides?.gmailApiBase ?? process.env.QIANJI_GMAIL_API_BASE ?? "https://gmail.googleapis.com/gmail/v1").replace(/\/+$/, "");
  const url = `${base}/users/me/messages/${encodeURIComponent(messageId.trim())}?format=full`;
  const res = await googleApiFetch(oauthStore, "gmail", url, undefined, overrides?.fetchImpl);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Gmail 读取邮件失败：HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  const json = (await res.json()) as Record<string, unknown>;
  return normalizeGmailMessage(json, 0, "gmail");
}

export async function createGmailDraft(
  oauthStore: McpOAuthTokenStore,
  input: { to: string; subject: string; body: string; threadId?: string },
  overrides?: GoogleApiBaseOverrides,
): Promise<{ draftId: string }> {
  const base = (overrides?.gmailApiBase ?? process.env.QIANJI_GMAIL_API_BASE ?? "https://gmail.googleapis.com/gmail/v1").replace(/\/+$/, "");
  const raw = buildRfc2822RawMessage(input);
  const res = await googleApiFetch(
    oauthStore,
    "gmail",
    `${base}/users/me/drafts`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          raw,
          ...(input.threadId?.trim() ? { threadId: input.threadId.trim() } : {}),
        },
      }),
    },
    overrides?.fetchImpl,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Gmail 创建草稿失败：HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  const json = (await res.json()) as { id?: string };
  return { draftId: json.id || "draft" };
}

export async function sendGmailMessage(
  oauthStore: McpOAuthTokenStore,
  input: { to: string; subject: string; body: string; threadId?: string },
  overrides?: GoogleApiBaseOverrides,
): Promise<{ messageId: string }> {
  const base = (overrides?.gmailApiBase ?? process.env.QIANJI_GMAIL_API_BASE ?? "https://gmail.googleapis.com/gmail/v1").replace(/\/+$/, "");
  const raw = buildRfc2822RawMessage(input);
  const res = await googleApiFetch(
    oauthStore,
    "gmail",
    `${base}/users/me/messages/send`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        raw,
        ...(input.threadId?.trim() ? { threadId: input.threadId.trim() } : {}),
      }),
    },
    overrides?.fetchImpl,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Gmail API 发送邮件失败：HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  const json = (await res.json()) as { id?: string };
  return { messageId: json.id || "sent" };
}

export async function listGoogleCalendarEvents(
  oauthStore: McpOAuthTokenStore,
  options?: { timeMin?: string; timeMax?: string; maxResults?: number; query?: string } & GoogleApiBaseOverrides,
): Promise<Array<{ id: string; title: string; startAt: number; endAt: number; location?: string }>> {
  const base = (options?.calendarApiBase ?? process.env.QIANJI_CALENDAR_API_BASE ?? "https://www.googleapis.com/calendar/v3").replace(/\/+$/, "");
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(Math.max(1, Math.min(50, options?.maxResults ?? 25))),
  });
  if (options?.timeMin) params.set("timeMin", options.timeMin);
  if (options?.timeMax) params.set("timeMax", options.timeMax);
  if (options?.query?.trim()) params.set("q", options.query.trim());

  const res = await googleApiFetch(
    oauthStore,
    "calendar",
    `${base}/calendars/primary/events?${params.toString()}`,
    undefined,
    options?.fetchImpl,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Calendar API 请求失败：HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
  return (json.items ?? [])
    .map((ev, idx) => {
      const startObj = ev.start && typeof ev.start === "object" ? (ev.start as Record<string, unknown>) : undefined;
      const endObj = ev.end && typeof ev.end === "object" ? (ev.end as Record<string, unknown>) : undefined;
      const startRaw = String(startObj?.dateTime ?? startObj?.date ?? "");
      const endRaw = String(endObj?.dateTime ?? endObj?.date ?? "");
      const startAt = Date.parse(startRaw);
      const parsedEnd = Date.parse(endRaw);
      const endAt = Number.isFinite(parsedEnd) ? parsedEnd : startAt + 3_600_000;
      return {
        id: String(ev.id ?? `gcal-${idx}`),
        title: String(ev.summary ?? "(无标题日程)"),
        startAt,
        endAt,
        ...(typeof ev.location === "string" && ev.location ? { location: ev.location } : {}),
      };
    })
    .filter((ev) => Number.isFinite(ev.startAt))
    .sort((a, b) => a.startAt - b.startAt);
}

export async function syncGoogleCalendarToday(
  oauthStore: McpOAuthTokenStore,
  nowMs = Date.now(),
  leadMinutes = 15,
  overrides?: GoogleApiBaseOverrides,
): Promise<CalendarSyncResult> {
  const now = new Date(nowMs);
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  const rawEvents = (
    await listGoogleCalendarEvents(oauthStore, {
      timeMin: dayStart.toISOString(),
      timeMax: dayEnd.toISOString(),
      maxResults: 40,
      ...overrides,
    })
  ).filter((ev) => ev.endAt > dayStart.getTime() && ev.startAt < dayEnd.getTime());

  return summarizeCalendarDay(rawEvents, nowMs, leadMinutes);
}

export async function searchGoogleDriveFiles(
  oauthStore: McpOAuthTokenStore,
  options?: { query?: string; pageSize?: number } & GoogleApiBaseOverrides,
): Promise<GoogleDriveFileSummary[]> {
  const base = (options?.driveApiBase ?? process.env.QIANJI_DRIVE_API_BASE ?? "https://www.googleapis.com/drive/v3").replace(/\/+$/, "");
  const pageSize = Math.max(1, Math.min(25, options?.pageSize ?? 10));
  const qTerm = options?.query?.trim();
  const qExpr = qTerm
    ? `trashed = false and name contains '${qTerm.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`
    : "trashed = false";
  const params = new URLSearchParams({
    pageSize: String(pageSize),
    q: qExpr,
    orderBy: "modifiedTime desc",
    fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
  });
  const res = await googleApiFetch(oauthStore, "google_drive", `${base}/files?${params.toString()}`, undefined, options?.fetchImpl);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Drive 搜索文件失败：HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  const json = (await res.json()) as { files?: Array<Record<string, unknown>> };
  return (json.files ?? []).map((f, idx) => ({
    id: String(f.id ?? `drive-${idx}`),
    name: String(f.name ?? "(未命名文件)"),
    mimeType: String(f.mimeType ?? "application/octet-stream"),
    ...(typeof f.modifiedTime === "string" ? { modifiedTime: f.modifiedTime } : {}),
    ...(typeof f.webViewLink === "string" ? { webViewLink: f.webViewLink } : {}),
  }));
}

export async function readGoogleDriveFileText(
  oauthStore: McpOAuthTokenStore,
  fileId: string,
  overrides?: GoogleApiBaseOverrides,
): Promise<{ name: string; mimeType: string; content: string }> {
  const base = (overrides?.driveApiBase ?? process.env.QIANJI_DRIVE_API_BASE ?? "https://www.googleapis.com/drive/v3").replace(/\/+$/, "");
  const cleanId = encodeURIComponent(fileId.trim());
  const metaRes = await googleApiFetch(oauthStore, "google_drive", `${base}/files/${cleanId}?fields=id,name,mimeType`, undefined, overrides?.fetchImpl);
  if (!metaRes.ok) {
    throw new Error(`Google Drive 获取文件元数据失败：HTTP ${metaRes.status}`);
  }
  const meta = (await metaRes.json()) as { name?: string; mimeType?: string };
  const mimeType = meta.mimeType ?? "text/plain";
  const exportMime =
    mimeType === "application/vnd.google-apps.spreadsheet"
      ? "text/csv"
      : mimeType.startsWith("application/vnd.google-apps.")
        ? "text/plain"
        : null;
  const contentUrl = exportMime
    ? `${base}/files/${cleanId}/export?mimeType=${encodeURIComponent(exportMime)}`
    : `${base}/files/${cleanId}?alt=media`;
  const bodyRes = await googleApiFetch(oauthStore, "google_drive", contentUrl, undefined, overrides?.fetchImpl);
  if (!bodyRes.ok) {
    throw new Error(`Google Drive 读取文件正文失败：HTTP ${bodyRes.status}`);
  }
  const text = await bodyRes.text();
  return {
    name: meta.name ?? fileId,
    mimeType,
    content: text.slice(0, 12_000),
  };
}
