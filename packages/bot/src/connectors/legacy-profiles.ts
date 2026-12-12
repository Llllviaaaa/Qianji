/** Compatibility profiles for the built-in settings layout. New plugins use their own config schema. */
import type { BotConnectorItem, BotConnectorPluginKey, BotConnectorsConfig, BotProactivePatch, BotActionKind } from "@qianji/protocol";
import { buildDefaultConnectorsConfig } from "../defaults.ts";

interface Profile {
  name: string;
  description: string;
  action?: BotActionKind;
  field?: keyof BotProactivePatch;
  matches?(field: string): boolean;
  hide(view: BotConnectorsConfig, defaults: BotConnectorsConfig): void;
  summary(cfg: BotConnectorsConfig): BotConnectorItem;
}

export const profiles: Record<BotConnectorPluginKey, Profile> = {
  email: {
    name: "邮箱", description: "通过 IMAP 收取邮件，经用户批准后由原邮箱通过 SMTP 发送。",
    field: "email",
    hide(view, defaults) { view.email = { ...defaults.email, enabled: false }; },
    summary: cfg => ({ id: "email", name: "邮箱贴身管家", description: "IMAP 收信与 SMTP 草稿投递", enabled: cfg.email.enabled, permission: cfg.email.permission ?? "ask-write" }),
  },
  calendar: {
    name: "ICS 日历", description: "读取日历订阅或本地 ICS 文件，检查日程冲突和即将开始的会议。",
    field: "calendar",
    hide(view, defaults) { view.calendar = { ...defaults.calendar, enabled: false, leadMinutes: view.calendar.leadMinutes }; },
    summary: cfg => ({ id: "calendar", name: "日历与会议参谋", description: "ICS 日程同步与冲突预警", enabled: cfg.calendar.enabled, permission: "read-only" }),
  },
  meeting_notes: {
    name: "会议纪要", description: "从指定目录读取新增纪要，供巡检提取跟进事项。",
    matches: field => field.startsWith("meetingNotes"),
    hide(view) { Object.assign(view.meetingsIm, { meetingNotesEnabled: false, meetingNotesDir: "" }); },
    summary: cfg => ({ id: "meeting_notes", name: "会议纪要", description: "读取指定目录的会议记录", enabled: cfg.meetingsIm.meetingNotesEnabled, permission: "read-only" }),
  },
  telegram: {
    name: "Telegram", description: "同步 Telegram 消息，经用户批准后回复。",
    action: "send-telegram", matches: field => /^(telegram|hasTelegram)/.test(field) || field === "permission",
    hide({ meetingsIm: im }) {
      im.telegramEnabled = false;
      im.telegramChatId = "";
      delete im.telegramApiBase;
      delete im.hasTelegramToken;
      delete im.telegramPermission;
    },
    summary: cfg => ({ id: "telegram", name: "Telegram", description: "同步会话与批准后回复", enabled: cfg.meetingsIm.telegramEnabled, permission: cfg.meetingsIm.telegramPermission ?? cfg.meetingsIm.permission ?? "ask-write" }),
  },
  feishu: {
    name: "飞书机器人", description: "检查飞书机器人配置，经用户批准后推送消息。",
    action: "send-feishu", matches: field => /^(feishu|hasFeishu)/.test(field) || field === "permission",
    hide({ meetingsIm: im }) {
      im.feishuEnabled = false;
      delete im.hasFeishuWebhook;
      delete im.feishuPermission;
    },
    summary: cfg => ({ id: "feishu", name: "飞书", description: "批准后通过机器人发送消息", enabled: cfg.meetingsIm.feishuEnabled, permission: cfg.meetingsIm.feishuPermission ?? cfg.meetingsIm.permission ?? "ask-write" }),
  },
  notion: {
    name: "Notion", description: "检索最近的 Notion 页面，经用户批准后归档笔记。",
    action: "notion-page", field: "notion",
    hide(view, defaults) { view.notion = defaults.notion; },
    summary: cfg => ({ id: "notion", name: "Notion", description: "知识库页面检索与受控归档", enabled: cfg.notion?.enabled === true, permission: cfg.notion?.permission ?? "read-only" }),
  },
  slack: {
    name: "Slack", description: "检查 Slack 传入 Webhook 配置，经用户批准后推送消息。",
    action: "send-slack", field: "slack",
    hide(view, defaults) { view.slack = defaults.slack; },
    summary: cfg => ({ id: "slack", name: "Slack", description: "频道 Webhook 通知推送", enabled: cfg.slack?.enabled === true, permission: cfg.slack?.permission ?? "ask-write" }),
  },
  custom_webhook: {
    name: "自定义 Webhook", description: "检查自动化服务配置，经用户批准后调用指定 Webhook。",
    action: "trigger-webhook", field: "customWebhook",
    hide(view, defaults) { view.customWebhook = defaults.customWebhook; },
    summary: cfg => ({ id: "custom-webhook", name: "Zapier / 自定义 Webhook", description: "通用自动化工作流触发器", enabled: cfg.customWebhook?.enabled === true, permission: cfg.customWebhook?.permission ?? "ask-write" }),
  },
  processes: {
    name: "进程与专注感知", description: "为主动巡检识别会议、专注状态和受关注的进程。",
    field: "processSensor",
    hide(view, defaults) { view.processSensor = { ...defaults.processSensor, enabled: false, watchedProcesses: [] }; },
    summary: cfg => ({ id: "processes", name: "进程与专注感知", description: "本机窗口/会议/长任务监听", enabled: cfg.processSensor.enabled, permission: "read-only" }),
  },
};

export const profileKeys = Object.keys(profiles) as BotConnectorPluginKey[];
export const messageKeys = profileKeys.filter(key => profiles[key].matches !== undefined);

export function patchOwners(patch: BotProactivePatch): BotConnectorPluginKey[] {
  const fields = Object.keys(patch.meetingsIm ?? {});
  return profileKeys.filter(key => {
    const { field, matches } = profiles[key];
    return field ? Boolean(patch[field]) : matches && fields.some(matches);
  });
}

export function visibleProfiles(cfg: BotConnectorsConfig, active: (key: BotConnectorPluginKey) => boolean) {
  const view = { ...cfg, meetingsIm: { ...cfg.meetingsIm }, appPolicies: { ...cfg.appPolicies } };
  const defaults = buildDefaultConnectorsConfig();
  for (const key of profileKeys) {
    if (active(key)) continue;
    const profile = profiles[key];
    profile.hide(view, defaults);
    if (profile.matches) {
      delete view.meetingsIm.lastError;
      delete view.meetingsIm.lastSyncAt;
    }
    if (key === "calendar") continue; // The Google Calendar OAuth card owns this policy.
    const policy = view.appPolicies[key];
    if (policy && (!policy.authKind || policy.authKind === "local" || policy.authKind === "api")) delete view.appPolicies[key];
  }
  return view;
}

export function buildConnectorSummaryItems(cfg: BotConnectorsConfig): BotConnectorItem[] {
  const items = profileKeys.map(key => profiles[key].summary(cfg));
  items.push({ id: "github", name: "GitHub", description: "仓库 Issues / PR 监听与受控评论", enabled: cfg.github?.enabled === true, permission: cfg.github?.permission ?? "read-only" });
  return items;
}
