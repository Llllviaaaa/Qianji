import { formatClock, type BotConnectorPluginKey } from "@qianji/protocol";
import { syncCalendarEvents } from "./calendar-connector.ts";
import { createNotionPageNote, sendSlackWebhook, syncNotionPages, triggerCustomWebhook } from "./cloud-connectors.ts";
import { approvedMail, calendarDay, mailbox, type ConnectorProvider } from "./connector-provider.ts";
import { fetchRecentEmails, sendSmtpEmail } from "./email-connector.ts";
import { pollTelegramUpdates, scanMeetingNotes, sendFeishuWebhook, sendTelegramMessage } from "./meetings-and-im.ts";
import { ProcessSensor, type ProcessProbeFn } from "./process-sensor.ts";

function email(): ConnectorProvider {
  const ingest = mailbox("email");
  return {
    enabled: (cfg) => cfg.email.enabled,
    status: (cfg) => cfg.email,
    async read({ cfg, secrets, signal }) {
      const messages = await fetchRecentEmails(cfg.email, secrets.emailPassword ?? "", 8, { signal });
      return ingest("IMAP 邮箱连接成功", cfg.email.emailAddress, messages);
    },
    async send({ cfg, secrets, signal }, approval) {
      if (!cfg.email.enabled) throw new Error("原邮箱未启用，请重新确认发送账号");
      const input = approvedMail(approval);
      await sendSmtpEmail(cfg.email, secrets.emailPassword ?? "", input, { signal });
      return `刚刚 · 已通过 SMTP 发送邮件至 ${input.to}`;
    },
  };
}

function calendar(): ConnectorProvider {
  const ingest = calendarDay("ics");
  return {
    enabled: (cfg) => cfg.calendar.enabled,
    status: (cfg) => cfg.calendar,
    async read({ cfg, nowMs, signal }) {
      return ingest("日历", nowMs, await syncCalendarEvents(cfg.calendar, nowMs, signal));
    },
  };
}

function meetingNotes(): ConnectorProvider {
  let lastMtime = 0;
  return {
    enabled: ({ meetingsIm }) => meetingsIm.meetingNotesEnabled && !!meetingsIm.meetingNotesDir.trim(),
    status: (cfg) => cfg.meetingsIm,
    read({ cfg, diagnostic }) {
      if (!cfg.meetingsIm.meetingNotesDir.trim()) throw new Error("请选择或填写会议纪要目录路径");
      const scanned = scanMeetingNotes(cfg.meetingsIm.meetingNotesDir, diagnostic ? 0 : lastMtime);
      return {
        message: `会议纪要目录已就绪，扫描到 ${scanned.notes.length} 份纪要文件`,
        commit(delta) {
          if (diagnostic) return;
          lastMtime = Math.max(lastMtime, scanned.maxMtimeMs);
          delta.newMeetingNotes = scanned.notes;
        },
      };
    },
  };
}

function telegram(): ConnectorProvider {
  let offset = 0;
  return {
    enabled: (cfg) => cfg.meetingsIm.telegramEnabled,
    status: (cfg) => cfg.meetingsIm,
    async read({ cfg, secrets, signal, diagnostic }) {
      if (!diagnostic && !secrets.telegramToken) return;
      if (!secrets.telegramToken) throw new Error("请填写 Telegram Bot Token");
      const tg = await pollTelegramUpdates(cfg.meetingsIm.telegramApiBase, secrets.telegramToken, offset, signal);
      return {
        message: `Telegram 连接成功，收到 ${tg.messages.length} 条新消息`,
        commit(delta, publish) {
          offset = Math.max(offset, tg.nextOffset);
          delta.newTelegramMsgs = tg.messages;
          publish(tg.messages.map((m) => ({
            id: `tg-${m.updateId}`, source: "telegram", sender: m.sender, subject: "Telegram 消息",
            preview: m.text.slice(0, 180), fullBody: m.text, replyTo: m.chatId,
            timeLabel: formatClock(m.receivedAt), unread: true, createdAt: m.receivedAt,
          })));
        },
      };
    },
    async send({ cfg, secrets, signal }, approval) {
      const chat = approval.recipient || cfg.meetingsIm.telegramChatId;
      if (!cfg.meetingsIm.telegramEnabled || !secrets.telegramToken || !chat || !approval.draftBody) {
        throw new Error("请启用 Telegram 并检查 Token、Chat ID 和消息正文");
      }
      await sendTelegramMessage(cfg.meetingsIm.telegramApiBase, secrets.telegramToken, chat, approval.draftBody, signal);
      return `刚刚 · 已发送 Telegram 消息给 ${chat}`;
    },
  };
}

function feishu(): ConnectorProvider {
  return {
    status: (cfg) => cfg.meetingsIm,
    read({ secrets }) {
      if (!secrets.feishuWebhook) throw new Error("请填写飞书机器人 Webhook 地址");
      return { message: "飞书机器人 Webhook 已加密保存，待批准外发就绪" };
    },
    async send({ cfg, secrets, signal }, approval) {
      if (!cfg.meetingsIm.feishuEnabled || !secrets.feishuWebhook || !approval.draftBody) {
        throw new Error("请启用飞书机器人并检查 Webhook 和消息正文");
      }
      await sendFeishuWebhook(secrets.feishuWebhook, approval.draftBody, signal);
      return "刚刚 · 已通过飞书机器人推送消息";
    },
  };
}

function notion(): ConnectorProvider {
  const seen = new Set<string>();
  return {
    enabled: (cfg) => !!cfg.notion?.enabled,
    status: (cfg) => cfg.notion,
    async read({ cfg, secrets, signal, diagnostic }) {
      if (!diagnostic && !secrets.notionToken) return;
      if (!cfg.notion) throw new Error("Notion 配置缺失");
      const pages = await syncNotionPages(cfg.notion, secrets.notionToken ?? "", signal);
      return {
        message: `Notion 连接成功：检索到 ${pages.length} 个最近页面`,
        commit(delta, publish) {
          publish(pages.map((page) => {
            if (!seen.has(page.id)) {
              seen.add(page.id);
              delta.newNotionPages.push(page);
            }
            return {
              id: `notion-${page.id}`, source: "notion", sender: "Notion", subject: page.title,
              preview: page.url, fullBody: `${page.title}\n${page.url}`, replyTo: page.id,
              timeLabel: formatClock(page.lastEditedAt), unread: true, createdAt: page.lastEditedAt,
            };
          }));
        },
      };
    },
    async send({ cfg, secrets, signal }, approval) {
      if (!cfg.notion?.enabled || !secrets.notionToken || !approval.draftBody) {
        throw new Error("请启用 Notion 并检查 Integration Token 和正文内容");
      }
      const title = approval.subject || approval.title;
      await createNotionPageNote(cfg.notion, secrets.notionToken, approval.recipient ?? "", title, approval.draftBody, signal);
      return `刚刚 · 已在 Notion 创建新页面「${title}」`;
    },
  };
}

function slack(): ConnectorProvider {
  return {
    status: (cfg) => cfg.slack,
    read({ secrets }) {
      if (!secrets.slackWebhook) throw new Error("请填写 Slack Incoming Webhook 地址");
      return { message: "Slack Webhook 已加密保存，待批准外发就绪" };
    },
    async send({ cfg, secrets, signal }, approval) {
      if (!cfg.slack?.enabled || !secrets.slackWebhook || !approval.draftBody) {
        throw new Error("请启用 Slack 并检查 Webhook 和消息正文");
      }
      await sendSlackWebhook(secrets.slackWebhook, approval.draftBody, signal);
      return "刚刚 · 已通过 Slack Webhook 推送消息";
    },
  };
}

function customWebhook(): ConnectorProvider {
  return {
    status: (cfg) => cfg.customWebhook,
    read({ cfg }) {
      const wh = cfg.customWebhook;
      if (!wh || !/^https?:\/\//i.test(wh.endpointUrl.trim())) throw new Error("请填写有效的自定义 Webhook HTTPS 地址");
      return { message: `自动化 Webhook「${wh.label || "自定义"}」配置就绪` };
    },
    async send({ cfg, secrets, signal }, approval) {
      const wh = cfg.customWebhook;
      if (!wh?.enabled || !wh.endpointUrl.trim()) throw new Error("请启用并配置自定义 Webhook 地址");
      await triggerCustomWebhook(wh, secrets.customWebhookToken, {
        title: approval.title, summary: approval.summary, body: approval.draftBody || approval.summary,
      }, signal);
      return `刚刚 · 已触发外部 Webhook「${wh.label || wh.endpointUrl}」`;
    },
  };
}

function processes(probeFn?: ProcessProbeFn): ConnectorProvider {
  const sensor = new ProcessSensor(probeFn);
  let lastLateNightCareDate = "";
  return {
    enabled: (cfg) => cfg.processSensor.enabled,
    async read({ cfg, nowMs, signal, diagnostic }) {
      const sample = await sensor.sample(cfg.processSensor, nowMs, signal);
      return {
        message: `状态感知就绪：当前状态「${sample.busyState}」，运行中盯守进程 ${sample.runningWatched.length} 个`,
        commit(delta) {
          delta.awareness.busyState = sample.busyState;
          delta.awareness.activeWindowTitle = sample.activeWindowTitle;
          delta.awareness.runningWatched = sample.runningWatched;
          delta.completedProcesses = sample.completedProcesses;
          const today = new Date(nowMs).toDateString();
          if (!diagnostic && sample.busyState === "late-night" && lastLateNightCareDate !== today) {
            lastLateNightCareDate = today;
            delta.lateNightReminderNeeded = true;
          }
        },
      };
    },
  };
}

/** Instantiate each provider, including its cursors, once per plugin mount. */
export const connectorFactories: Record<BotConnectorPluginKey, (probe?: ProcessProbeFn) => ConnectorProvider> = {
  email, calendar, meeting_notes: meetingNotes, telegram, feishu, notion, slack, custom_webhook: customWebhook, processes,
};
