/**
 * Native Google Workspace Tools (`Gmail`, `Google Calendar`, `Google Drive`)
 * registered into `ctx.tools` and gated by Bot Connector connection & permission state.
 */
import type { Tools } from "@qianji/tools";
import type { McpOAuthTokenStore } from "../mcp-oauth-store.ts";
import {
  createGmailDraft,
  getGmailMessageById,
  listGoogleCalendarEvents,
  readGoogleDriveFileText,
  searchGoogleDriveFiles,
  syncGmailMessages,
} from "./google-workspace-api.ts";

export function registerGoogleWorkspaceTools(tools: Pick<Tools, "register">, oauthStore: McpOAuthTokenStore): () => void {
  const disposers: Array<() => void> = [];

  disposers.push(
    tools.register({
      name: "gmail_search_messages",
      description: "检索与搜索已授权 Gmail 邮箱中的邮件列表（支持 Gmail 搜索语法，如 `in:inbox is:unread` 或 `from:xxx`）",
      connectorId: "gmail",
      group: "google_gmail",
      readOnly: true,
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Gmail 搜索语法，默认 in:inbox" },
          limit: { type: "number", description: "返回邮件数量上限（1-25，默认 8）" },
        },
      },
      async execute(args, { signal }) {
        const query = typeof args.query === "string" && args.query.trim() ? args.query.trim() : "in:inbox";
        const limit = typeof args.limit === "number" ? args.limit : 8;
        const list = await syncGmailMessages(oauthStore, { query, limit, signal });
        return {
          content: [{ type: "text", text: JSON.stringify(list, null, 2) }],
        };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "gmail_read_message",
      description: "按邮件 ID 读取单封 Gmail 邮件的完整发件人、主题与正文内容",
      connectorId: "gmail",
      group: "google_gmail",
      readOnly: true,
      parameters: {
        type: "object",
        required: ["messageId"],
        properties: {
          messageId: { type: "string", description: "Gmail 邮件 ID" },
        },
      },
      async execute(args, { signal }) {
        const messageId = typeof args.messageId === "string" ? args.messageId.trim() : "";
        const detail = await getGmailMessageById(oauthStore, messageId, { signal });
        return {
          content: [{ type: "text", text: JSON.stringify(detail, null, 2) }],
        };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "gmail_create_draft",
      description: "在已授权的 Gmail 邮箱草稿箱中创建一封待确认的邮件草稿（不会直接对外发送）",
      connectorId: "gmail",
      group: "google_gmail",
      readOnly: false,
      parameters: {
        type: "object",
        required: ["to", "subject", "body"],
        properties: {
          to: { type: "string", description: "收件人邮箱地址" },
          subject: { type: "string", description: "邮件主题" },
          body: { type: "string", description: "纯文本邮件正文" },
          threadId: { type: "string", description: "可选的原会话 threadId" },
        },
      },
      async execute(args, { signal }) {
        const created = await createGmailDraft(oauthStore, {
          to: String(args.to ?? ""),
          subject: String(args.subject ?? ""),
          body: String(args.body ?? ""),
          ...(typeof args.threadId === "string" ? { threadId: args.threadId } : {}),
        }, { signal });
        return {
          content: [{ type: "text", text: `已在 Gmail 草稿箱创建草稿（ID: ${created.draftId}）` }],
        };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "google_calendar_list_events",
      description: "读取已授权 Google 日历在指定时间范围内的日程安排与地点信息",
      connectorId: "calendar",
      group: "google_calendar",
      readOnly: true,
      parameters: {
        type: "object",
        properties: {
          timeMin: { type: "string", description: "起始时间 ISO-8601 字符串（默认当天 00:00）" },
          timeMax: { type: "string", description: "结束时间 ISO-8601 字符串（默认未来 7 天）" },
          query: { type: "string", description: "可选关键词过滤" },
          maxResults: { type: "number", description: "返回条数上限（默认 20）" },
        },
      },
      async execute(args, { signal }) {
        const now = new Date();
        const defaultMin = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).toISOString();
        const defaultMax = new Date(now.getTime() + 7 * 86_400_000).toISOString();
        const events = await listGoogleCalendarEvents(oauthStore, {
          signal,
          timeMin: typeof args.timeMin === "string" && args.timeMin.trim() ? args.timeMin.trim() : defaultMin,
          timeMax: typeof args.timeMax === "string" && args.timeMax.trim() ? args.timeMax.trim() : defaultMax,
          ...(typeof args.query === "string" ? { query: args.query } : {}),
          ...(typeof args.maxResults === "number" ? { maxResults: args.maxResults } : {}),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(events, null, 2) }],
        };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "google_drive_search_files",
      description: "检索与浏览已授权 Google 云端硬盘中的文档、表格与幻灯片列表",
      connectorId: "google_drive",
      group: "google_drive",
      readOnly: true,
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "文件名关键词（留空返回最近修改的文件）" },
          pageSize: { type: "number", description: "返回数量上限（默认 10）" },
        },
      },
      async execute(args, { signal }) {
        const files = await searchGoogleDriveFiles(oauthStore, {
          signal,
          ...(typeof args.query === "string" ? { query: args.query } : {}),
          ...(typeof args.pageSize === "number" ? { pageSize: args.pageSize } : {}),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(files, null, 2) }],
        };
      },
    }),
  );

  disposers.push(
    tools.register({
      name: "google_drive_read_file",
      description: "按文件 ID 读取 Google 云端硬盘文档、表格或纯文本文件的正文内容",
      connectorId: "google_drive",
      group: "google_drive",
      readOnly: true,
      parameters: {
        type: "object",
        required: ["fileId"],
        properties: {
          fileId: { type: "string", description: "Google Drive 文件 ID" },
        },
      },
      async execute(args, { signal }) {
        const fileId = typeof args.fileId === "string" ? args.fileId.trim() : "";
        const doc = await readGoogleDriveFileText(oauthStore, fileId, { signal });
        return {
          content: [{ type: "text", text: `# ${doc.name} (${doc.mimeType})\n\n${doc.content}` }],
        };
      },
    }),
  );

  return () => {
    for (const dispose of disposers) dispose();
  };
}
