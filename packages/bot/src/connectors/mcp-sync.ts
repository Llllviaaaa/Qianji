/**
 * MCP-Backed Inbox & Calendar Synchronization Engine.
 *
 * Bridges standard MCP servers (`@googleworkspace/cli` `gws mcp`, Google's official
 * `gmailmcp.googleapis.com` / `calendarmcp.googleapis.com`, Composio, or custom MCP servers)
 * directly into Qianji's `inboxItems` and `awareness.todayEvents` during Heartbeat patrols
 * and manual sync triggers.
 */
import type { Mcp, McpTool, McpToolResult } from "@qianji/mcp";
import { summarizeCalendarDay, type CalendarSyncResult } from "./calendar-connector.ts";
import type { FetchedEmail } from "./email-connector.ts";
import { normalizeGmailMessage } from "./gmail-message.ts";

function parseMcpJsonPayload(result: McpToolResult): unknown {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }
  for (const block of result.content ?? []) {
    if (block.type === "text" && typeof block.text === "string") {
      const trimmed = block.text.trim();
      if (!trimmed) continue;
      try {
        return JSON.parse(trimmed);
      } catch {
        const jsonMatch = /(\{[\s\S]*\}|\[[\s\S]*\])/.exec(trimmed);
        if (jsonMatch?.[1]) {
          try {
            return JSON.parse(jsonMatch[1]);
          } catch {
            // Continue scanning blocks
          }
        }
      }
    }
  }
  return undefined;
}

function schemaHasProperty(tool: McpTool, propName: string): boolean {
  const props = tool.inputSchema?.properties;
  return Boolean(props && typeof props === "object" && propName in (props as Record<string, unknown>));
}

function extractArrayCandidates(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
  }
  if (data && typeof data === "object") {
    const rec = data as Record<string, unknown>;
    for (const key of ["messages", "emails", "items", "data", "results", "threads"]) {
      if (Array.isArray(rec[key])) {
        return (rec[key] as unknown[]).filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
      }
      if (rec[key] && typeof rec[key] === "object") {
        const inner = extractArrayCandidates(rec[key]);
        if (inner.length > 0) return inner;
      }
    }
  }
  return [];
}

function buildListMailArgs(tool: McpTool, limit: number): Record<string, unknown> {
  if (schemaHasProperty(tool, "params")) {
    return { params: { userId: "me", maxResults: limit, q: "in:inbox" } };
  }
  const args: Record<string, unknown> = {};
  if (schemaHasProperty(tool, "userId")) args.userId = "me";
  if (schemaHasProperty(tool, "maxResults")) args.maxResults = limit;
  else if (schemaHasProperty(tool, "max_results")) args.max_results = limit;
  else if (schemaHasProperty(tool, "limit")) args.limit = limit;
  if (schemaHasProperty(tool, "q")) args.q = "in:inbox";
  else if (schemaHasProperty(tool, "query")) args.query = "in:inbox";
  return args;
}

function buildGetMailArgs(tool: McpTool, messageId: string): Record<string, unknown> {
  if (schemaHasProperty(tool, "params")) {
    return { params: { userId: "me", id: messageId, format: "full" } };
  }
  const args: Record<string, unknown> = {};
  if (schemaHasProperty(tool, "userId")) args.userId = "me";
  if (schemaHasProperty(tool, "messageId")) args.messageId = messageId;
  else if (schemaHasProperty(tool, "message_id")) args.message_id = messageId;
  else args.id = messageId;
  if (schemaHasProperty(tool, "format")) args.format = "full";
  return args;
}

export async function syncGmailViaMcp(
  mcp: Mcp,
  serverId = "preset-mcp-gmail",
  limit = 8,
  signal?: AbortSignal,
): Promise<FetchedEmail[]> {
  const status = mcp.statuses().find((s) => s.config.id === serverId);
  if (!status || !status.connected) {
    throw new Error(status?.error || "Gmail MCP 服务器尚未连接，请先完成授权或检查服务状态");
  }

  const tools = await mcp.listServerTools(serverId);
  const listTool =
    tools.find((t) => /^gmail_users_messages_list$/i.test(t.name)) ??
    tools.find((t) => /^(?:gmail_)?(?:list|search|fetch|query)_(?:gmail_)?(?:messages|emails)$/i.test(t.name)) ??
    tools.find((t) => /messages_list|list_messages|search_emails|fetch_emails|gmail_fetch/i.test(t.name));

  if (!listTool) {
    throw new Error(`Gmail MCP 服务已连接，但未暴露邮件列表工具（当前共 ${tools.length} 个工具）`);
  }

  const getTool =
    tools.find((t) => /^gmail_users_messages_get$/i.test(t.name)) ??
    tools.find((t) => /^(?:gmail_)?(?:get|read)_(?:gmail_)?(?:message|email)$/i.test(t.name)) ??
    tools.find((t) => /messages_get|get_message|read_email/i.test(t.name));

  const listResult = await mcp.callServerTool(serverId, listTool.name, buildListMailArgs(listTool, limit), signal);
  if (listResult.isError) {
    const errText = listResult.content?.map((c) => (typeof c.text === "string" ? c.text : "")).join(" ").trim();
    throw new Error(`Gmail MCP 拉取列表失败：${errText || "tool error"}`);
  }

  const rawList = extractArrayCandidates(parseMcpJsonPayload(listResult)).slice(0, limit);
  if (rawList.length === 0) return [];

  const out: FetchedEmail[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const stub = rawList[i];
    if (!stub) continue;
    const hasRichFields = Boolean(stub.subject || stub.from || stub.sender || stub.payload || stub.snippet);
    if (!hasRichFields && getTool && (typeof stub.id === "string" || typeof stub.messageId === "string")) {
      const msgId = String(stub.id ?? stub.messageId);
      const detailRes = await mcp.callServerTool(serverId, getTool.name, buildGetMailArgs(getTool, msgId), signal).catch(() => null);
      const detailJson = detailRes && !detailRes.isError ? parseMcpJsonPayload(detailRes) : undefined;
      if (detailJson && typeof detailJson === "object" && !Array.isArray(detailJson)) {
        out.push(normalizeGmailMessage(detailJson as Record<string, unknown>, i, "mcp"));
        continue;
      }
    }
    out.push(normalizeGmailMessage(stub, i, "mcp"));
  }
  return out;
}

export async function syncCalendarViaMcp(
  mcp: Mcp,
  serverId = "preset-mcp-calendar",
  nowMs = Date.now(),
  leadMinutes = 15,
  signal?: AbortSignal,
): Promise<CalendarSyncResult> {
  const status = mcp.statuses().find((s) => s.config.id === serverId);
  if (!status || !status.connected) {
    throw new Error(status?.error || "Google 日历 MCP 服务器尚未连接");
  }

  const tools = await mcp.listServerTools(serverId);
  const listTool =
    tools.find((t) => /^calendar_events_list$/i.test(t.name)) ??
    tools.find((t) => /^(?:google_)?(?:calendar_)?list_(?:calendar_)?events$/i.test(t.name)) ??
    tools.find((t) => /events_list|list_events|find_event/i.test(t.name));

  if (!listTool) {
    throw new Error(`日历 MCP 服务已连接，但未发现日程查询工具（当前共 ${tools.length} 个工具）`);
  }

  const now = new Date(nowMs);
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const timeMin = dayStart.toISOString();
  const timeMax = dayEnd.toISOString();

  const args: Record<string, unknown> = schemaHasProperty(listTool, "params")
    ? { params: { calendarId: "primary", timeMin, timeMax, singleEvents: true, orderBy: "startTime" } }
    : {
        ...(schemaHasProperty(listTool, "calendarId") ? { calendarId: "primary" } : {}),
        ...(schemaHasProperty(listTool, "calendar_id") ? { calendar_id: "primary" } : {}),
        ...(schemaHasProperty(listTool, "timeMin") ? { timeMin } : {}),
        ...(schemaHasProperty(listTool, "time_min") ? { time_min: timeMin } : {}),
        ...(schemaHasProperty(listTool, "timeMax") ? { timeMax } : {}),
        ...(schemaHasProperty(listTool, "time_max") ? { time_max: timeMax } : {}),
      };

  const res = await mcp.callServerTool(serverId, listTool.name, args, signal);
  if (res.isError) {
    const errText = res.content?.map((c) => (typeof c.text === "string" ? c.text : "")).join(" ").trim();
    throw new Error(`Google 日历 MCP 同步失败：${errText || "tool error"}`);
  }

  const rawItems = extractArrayCandidates(parseMcpJsonPayload(res));
  const rawEvents = rawItems
    .map((ev, idx) => {
      const startObj = ev.start && typeof ev.start === "object" ? (ev.start as Record<string, unknown>) : undefined;
      const endObj = ev.end && typeof ev.end === "object" ? (ev.end as Record<string, unknown>) : undefined;
      const startRaw = String(startObj?.dateTime ?? startObj?.date ?? ev.startTime ?? ev.start ?? "");
      const endRaw = String(endObj?.dateTime ?? endObj?.date ?? ev.endTime ?? ev.end ?? "");
      const startAt = Date.parse(startRaw);
      const endAt = Number.isFinite(Date.parse(endRaw)) ? Date.parse(endRaw) : startAt + 3_600_000;
      return {
        id: String(ev.id ?? `mcp-cal-${idx}`),
        title: String(ev.summary ?? ev.title ?? "(无标题日程)"),
        location: typeof ev.location === "string" && ev.location ? ev.location : undefined,
        startAt,
        endAt,
      };
    })
    .filter((ev) => Number.isFinite(ev.startAt) && ev.endAt > dayStart.getTime() && ev.startAt < dayEnd.getTime())
    .sort((a, b) => a.startAt - b.startAt);

  return summarizeCalendarDay(rawEvents, nowMs, leadMinutes);
}
