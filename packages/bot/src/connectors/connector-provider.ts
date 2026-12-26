import { formatClock, type BotCalendarEventSummary, type BotConnectorsConfig, type BotInboxItem,
  type BotLiveAwarenessSummary, type PendingBotApproval } from "@qianji/protocol";
import type { CalendarSyncResult } from "./calendar-connector.ts";
import type { GitHubIssueEntry, NotionPageEntry } from "./cloud-connectors.ts";
import type { McpOAuthTokenRecord } from "./mcp-oauth.ts";
import type { FetchedEmail } from "./email-connector.ts";
import type { MeetingNoteEntry, TelegramMessageEntry } from "./meetings-and-im.ts";

export interface ConnectorSecrets {
  emailPassword?: string;
  telegramToken?: string;
  feishuWebhook?: string;
  githubToken?: string;
  notionToken?: string;
  slackWebhook?: string;
  customWebhookToken?: string;
}

export interface ConnectorDelta {
  /** Transient reader lifetimes. Patrols must recheck these before publishing a derived result. */
  owners?: AbortSignal[];
  observedMessages?: BotInboxItem[];
  newEmails: FetchedEmail[];
  emailSource?: "email" | "gmail";
  conflicts: Array<{ first: string; second: string; overlapLabel: string }>;
  upcomingMeetings: BotCalendarEventSummary[];
  freeBlocks: Array<{ startLabel: string; endLabel: string; minutes: number }>;
  completedProcesses: string[];
  newMeetingNotes: MeetingNoteEntry[];
  newTelegramMsgs: TelegramMessageEntry[];
  newGitHubItems: GitHubIssueEntry[];
  newNotionPages: NotionPageEntry[];
  lateNightReminderNeeded: boolean;
  awareness: BotLiveAwarenessSummary;
}

export interface ConnectorRequest {
  cfg: BotConnectorsConfig;
  secrets: ConnectorSecrets;
  signal: AbortSignal;
  nowMs: number;
  diagnostic: boolean;
  automatic?: boolean;
  verifyAccount?: (record: McpOAuthTokenRecord, dispatch?: boolean) => void;
}

export type PublishInbox = (items: BotInboxItem[]) => void;

/** A provider reads asynchronously. Only the hub can commit a result from a still-mounted provider. */
export interface ConnectorObservation {
  message: string;
  commit?(delta: ConnectorDelta, publish: PublishInbox): void;
}

interface SyncStatus {
  lastSyncAt?: number;
  lastError?: string;
}

export interface ConnectorProvider {
  /** Absent for send-only connectors. */
  enabled?(cfg: BotConnectorsConfig): boolean;
  status?(cfg: BotConnectorsConfig): SyncStatus | undefined;
  read(request: ConnectorRequest): Promise<ConnectorObservation | undefined> | ConnectorObservation;
  send?(request: ConnectorRequest, approval: PendingBotApproval): Promise<string>;
}

export type MountedConnector = ConnectorProvider & { signal: AbortSignal };

export function mailbox(source: "email" | "gmail") {
  const seen = new Set<string>();
  return (label: string, namespace: string, fetched: FetchedEmail[]): ConnectorObservation => ({
    message: `${label}，同步到最近 ${fetched.length} 封邮件`,
    commit(delta, publish) {
      delta.emailSource = source;
      publish(fetched.map((mail) => {
        const key = `${namespace}:${mail.uid}`;
        if (!seen.has(key)) {
          seen.add(key);
          delta.newEmails.push(mail);
        }
        return {
          id: `mail-${key}`, source: "email", sender: mail.sender, subject: mail.subject,
          preview: mail.preview, fullBody: mail.fullBody, replyTo: mail.replyTo,
          timeLabel: formatClock(mail.receivedAt), unread: true, createdAt: mail.receivedAt,
        };
      }));
    },
  });
}

export function calendarDay(source: "ics" | "google") {
  const notified = new Set<string>();
  return (label: string, nowMs: number, cal: CalendarSyncResult): ConnectorObservation => ({
    message: `${label}同步成功：今日共 ${cal.todayEvents.length} 项日程，检测到 ${cal.conflicts.length} 处冲突`,
    commit(delta) {
      delta.awareness.calendarSource = source;
      delta.awareness.todayEvents = cal.todayEvents;
      delta.awareness.conflictCount = cal.conflicts.length;
      delta.conflicts = cal.conflicts;
      delta.freeBlocks = cal.freeBlocks;
      for (const ev of cal.upcomingSoon) {
        if (notified.has(ev.id)) continue;
        notified.add(ev.id);
        delta.upcomingMeetings.push(ev);
      }
      const next = cal.todayEvents.find((ev) => ev.endAt > nowMs);
      delta.awareness.nextMeetingLabel = next ? `${next.timeRangeLabel} ${next.title}` : undefined;
    },
  });
}

export function approvedMail(approval: PendingBotApproval) {
  if (!approval.recipient || !approval.draftBody) throw new Error("邮件批准项缺少收件人或正文草稿");
  return { to: approval.recipient, subject: approval.subject || "Re: 回复", body: approval.draftBody };
}
