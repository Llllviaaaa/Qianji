import type { BotConnectorPluginKey, BotSnapshotResult } from "@qianji/protocol";
import { availableConnectors, connectorRoute, connectorRouteKey } from "./botConnectorPlugins";

export const directConnectors = [
  { key: "calendar", name: "本地日历 (ICS)", category: "office", description: "只读同步本机日历文件，查看今日日程与冲突" },
  { key: "meeting_notes", name: "会议纪要目录", category: "office", description: "从本机文件夹读取新增纪要，供巡检整理待办" },
  { key: "notion", name: "Notion · 集成令牌", category: "office", description: "读取授权给集成的页面，可按需指定归档位置" },
  { key: "slack", name: "Slack · Incoming Webhook", category: "office", description: "批准后向指定工作区的频道发送消息" },
  { key: "custom_webhook", name: "自定义 Webhook", category: "automation", description: "批准后向自动化服务发送请求" },
] as const;

/** Settings also exposes these native panels from the plugin list and the feature center. */
export function focusedConnector(snapshot: BotSnapshotResult, route: string | null) {
  const key = connectorRouteKey(route);
  if (!key || !availableConnectors(snapshot)[key]) return;
  switch (key) {
    case "email": return { key, name: "外部邮箱" };
    case "telegram": return { key, name: "Telegram Bot" };
    case "feishu": return { key, name: "飞书机器人" };
    case "processes": return { key, name: "进程与专注感知" };
    default: return directConnectorEntries(snapshot).find(entry => entry.key === key);
  }
}

export function adapterConfigured(snapshot: BotSnapshotResult, key: BotConnectorPluginKey) {
  const cfg = snapshot.connectorConfigs;
  const im = cfg.meetingsIm;
  switch (key) {
    case "calendar": return cfg.calendar.enabled && !!(cfg.calendar.localIcsPath.trim() || cfg.calendar.icsUrl.trim());
    case "meeting_notes": return im.meetingNotesEnabled && !!im.meetingNotesDir.trim();
    case "notion": return !!(cfg.notion?.enabled && cfg.notion.hasToken);
    case "slack": return !!(cfg.slack?.enabled && cfg.slack.hasWebhookUrl);
    case "custom_webhook": return !!(cfg.customWebhook?.enabled && cfg.customWebhook.endpointUrl.trim());
    case "email": return cfg.email.enabled && !!cfg.email.emailAddress.trim() && !!cfg.email.imapHost.trim();
    case "feishu": return !!(im.feishuEnabled && im.hasFeishuWebhook);
    case "telegram": return !!(im.telegramEnabled && im.hasTelegramToken);
    case "processes": return cfg.processSensor.enabled;
  }
}

export function directConnectorEntries(snapshot: BotSnapshotResult) {
  const flags = availableConnectors(snapshot);
  return directConnectors.filter(({ key }) => flags[key] && (
    key === "calendar" || snapshot.connectorPlugins !== undefined ||
    snapshot.connectors.some(c => c.id === (key === "custom_webhook" ? "custom-webhook" : key))
  )).map(item => {
    const { key } = item;
    const configured = adapterConfigured(snapshot, key);
    const cfg = snapshot.connectorConfigs;
    const sync = key === "calendar" ? cfg.calendar : key === "custom_webhook" ? cfg.customWebhook :
      key === "meeting_notes" ? undefined : cfg[key];
    // Meeting notes share their legacy lastSyncAt with IM channels, so it cannot prove a successful scan.
    const connected = configured && (key === "meeting_notes" || Boolean(sync?.lastSyncAt && !sync.lastError));
    return { ...item, configured, connected, id: connectorRoute(key) };
  });
}
