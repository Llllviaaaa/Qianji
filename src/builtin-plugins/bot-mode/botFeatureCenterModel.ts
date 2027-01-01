import {
  BOT_CONNECTOR_PLUGIN_IDS as apps, BOT_FEATURE_IDS as features, type BotConnectorPluginKey,
  type BotPluginConnectorCatalogItem, type BotSnapshotResult, type McpServerStatus, type PluginInfo,
} from "@qianji/protocol";
import { connectorKey, connectorRoute, mountedConnectors } from "./botConnectorPlugins";
import { availableAccounts, providerForPlugin } from "./botAccountConnectors";
import { accountDirectory, accountSummary } from "./botAccountDirectory";
import { adapterConfigured } from "./botDirectConnectors";
import { featureName, featuresOf } from "./botFeatures";
import type { BotSettingsTab } from "./botUiAtoms";

export type CenterTarget = { label: string } & (
  | { tab: BotSettingsTab }
  | { connector: string }
  | { modal: "soul" | "memory" | "scheduled" }
  | { view: "goals" | "feed" | "ideas" | "library" | "spaces" }
);

type Definition = { id: string; name: string; description: string; target?: CenterTarget };
type Group = { id: string; title: string; items: Definition[] };

const groups: Group[] = [
  {
    id: "daily", title: "每日助理", items: [
      { id: features.patrol, name: "主动巡检", description: "定时检查近况，按免打扰时段提醒你。", target: { label: "频率与时段", tab: "general" } },
      { id: features.feed, name: "动态与简报", description: "把近期动态整理成简报。", target: { label: "看简报", view: "feed" } },
      { id: features.ideas, name: "点子发现", description: "从近期工作发现可跟进的想法。", target: { label: "看点子", view: "ideas" } },
      { id: apps.processes, name: "进程感知", description: "配合巡检识别专注状态和任务完成。", target: { label: "盯守设置", connector: connectorRoute("processes") } },
    ],
  },
  {
    id: "tasks", title: "计划与任务", items: [
      { id: features.goals, name: "目标", description: "拆分计划，记录子目标进展。", target: { label: "查看目标", view: "goals" } },
      { id: features.schedule, name: "预定任务", description: "在指定时间执行任务，独立于巡检。", target: { label: "管理任务", modal: "scheduled" } },
      { id: features.spaces, name: "空间", description: "按主题组织材料和对话。", target: { label: "创建空间", view: "spaces" } },
    ],
  },
  {
    id: "personal", title: "个性与记忆", items: [
      { id: features.soul, name: "分身设定", description: "约定分身的语气、习惯和职责。", target: { label: "编辑设定", modal: "soul" } },
      { id: features.memory, name: "长期记忆", description: "查阅并修改分身记住的偏好。", target: { label: "编辑记忆", modal: "memory" } },
      { id: features.reflection, name: "对话复盘", description: "在对话后自动整理偏好、点子与目标。" },
    ],
  },
  {
    id: "computer", title: "文件与电脑", items: [
      { id: features.files, name: "文件库与附件", description: "上传、预览和接收分身交付的文件。", target: { label: "打开文件库", view: "library" } },
      { id: features.liveView, name: "实时查看", description: "查看和接管远程画面。停用后保留执行环境与本机权限。", target: { label: "查看设置", tab: "browser" } },
    ],
  },
  {
    id: "mail", title: "收件箱与日历", items: [
      { id: features.inbox, name: "本地收件箱", description: "集中查看历史记录，外部账号可独立连接。", target: { label: "收件箱设置", tab: "channels" } },
      { id: apps.email, name: "邮箱收发", description: "用 IMAP 和 SMTP 连接邮箱，与 Google 授权分开管理。" },
      { id: apps.calendar, name: "本地日历", description: "读取 ICS 文件和订阅，检查日程冲突。" },
      { id: "bot-google-workspace", name: "Google Workspace", description: "分别授权 Gmail、Google 日历和云端硬盘。" },
    ],
  },
  {
    id: "channels", title: "团队消息", items: [
      { id: apps.telegram, name: "Telegram", description: "同步消息，经批准后回复联系人。" },
      { id: apps.feishu, name: "飞书机器人", description: "通过群机器人发送已批准的通知。" },
      { id: apps.slack, name: "Slack", description: "通过 Incoming Webhook 向指定频道发送消息。" },
    ],
  },
  {
    id: "tools", title: "工作应用", items: [
      { id: apps.meeting_notes, name: "会议纪要", description: "读取指定目录中的新增纪要。" },
      { id: apps.notion, name: "Notion", description: "检索已授权页面，可指定笔记归档位置。" },
      { id: "bot-github", name: "GitHub", description: "追踪仓库动态和代码评审。" },
      { id: apps.custom_webhook, name: "自定义 Webhook", description: "向指定自动化服务发送已批准的请求。" },
    ],
  },
];

export type CenterStatus = { label: string; tone: "off" | "active" | "action" | "error" };
export type CenterItem = Definition & {
  plugin?: PluginInfo; enabled: boolean; running: boolean; canChange: boolean;
  status: CenterStatus; actions: CenterTarget[]; restoreDependencies: boolean;
};
export type CenterGroup = { id: string; title: string; items: CenterItem[] };
export type CenterFilter = "all" | "on" | "off" | "attention";
const active = (label: string): CenterStatus => ({ tone: "active", label });
const action = (label: string): CenterStatus => ({ tone: "action", label });
const error = (label: string): CenterStatus => ({ tone: "error", label });

export function configuredForBot(plugin: PluginInfo | undefined) {
  return Boolean(plugin?.enabled && plugin.scopes?.bot);
}

/** The setting alone cannot establish that a plugin registered a live service. */
export function mountedInBot(id: string, snapshot: BotSnapshotResult): boolean | undefined {
  const feature = featureName(id);
  const adapter = connectorKey(id);
  if (feature) return snapshot.features === undefined ? undefined : featuresOf(snapshot)[feature];
  if (adapter) return snapshot.connectorPlugins === undefined ? undefined : mountedConnectors(snapshot)[adapter];
  const provider = providerForPlugin(id);
  return provider ? availableAccounts(snapshot)[provider] : undefined;
}

function adapterStatus(key: BotConnectorPluginKey, snapshot: BotSnapshotResult): CenterStatus {
  if (key === "processes") {
    if (!featuresOf(snapshot).patrol) return action("需要主动巡检");
    return adapterConfigured(snapshot, key) ? active("感知已开启") : action("感知已暂停");
  }
  const cfg = snapshot.connectorConfigs;
  if (!adapterConfigured(snapshot, key)) return action("待配置");
  const source = key === "custom_webhook" ? cfg.customWebhook :
    key === "calendar" || key === "email" || key === "notion" || key === "slack" ? cfg[key] : undefined;
  if (source?.lastError) return error("连接异常");
  if (key === "slack" || key === "custom_webhook" || key === "feishu") return active("已配置");
  if (source) return source.lastSyncAt ? active("已同步") : action("待验证");
  return active("已配置");
}

function runningStatus(id: string, snapshot: BotSnapshotResult): CenterStatus {
  const adapter = connectorKey(id);
  if (adapter) return adapterStatus(adapter, snapshot);
  if (id === features.patrol) return snapshot.pacing.heartbeatEnabled
    ? active(`每 ${snapshot.pacing.heartbeatIntervalMinutes} 分钟`) : action("巡检已暂停");
  if (id === features.inbox && !snapshot.inboxEnabled) return action("本地收件箱未启用");
  return active("已启用");
}

function extensionStatus(id: string, catalog: readonly BotPluginConnectorCatalogItem[], snapshot: BotSnapshotResult) {
  const cards = catalog.filter(item => item.pluginId === id);
  if (!cards.length) return action("等待连接器");
  if (cards.some(item => item.runtimeError)) return error("请检查连接");
  const connected = cards.filter(({ connector, runtimeConnected }) =>
    runtimeConnected !== false && snapshot.connectorConfigs.appPolicies?.[connector.id]?.connected === true).length;
  if (!connected) return action("待连接");
  if (connected < cards.length) return action("已连接 " + connected + "/" + cards.length);
  return active("已连接");
}

function destinations(item: Definition, catalog: readonly BotPluginConnectorCatalogItem[], snapshot: BotSnapshotResult): CenterTarget[] {
  if (item.id === apps.processes && !featuresOf(snapshot).patrol) return [];
  if (item.target) return [item.target];
  const adapter = connectorKey(item.id);
  if (adapter) {
    return adapter === "email" || adapter === "telegram" || adapter === "feishu"
      ? [{ label: "消息渠道", connector: connectorRoute(adapter) }]
      : [{ label: "连接设置", connector: connectorRoute(adapter) }];
  }
  const targets: CenterTarget[] = catalog
    .filter(c => c.pluginId === item.id && c.pluginBotEnabled && c.pluginEnabled)
    .map(c => ({ label: c.connector.name, connector: c.connector.id }));
  return targets;
}

export function centerGroups(plugins: readonly PluginInfo[], snapshot: BotSnapshotResult, catalog: readonly BotPluginConnectorCatalogItem[],
  mcpStatus: readonly McpServerStatus[] = []): CenterGroup[] {
  const accounts = accountDirectory(snapshot, catalog, mcpStatus);
  const byId = new Map(plugins.filter(p => !p.targets || p.targets.includes("bot")).map(p => [p.id, p]));
  const known = new Set(groups.flatMap(group => group.items.map(item => item.id)));
  const extra = [...byId.values()].filter(p => !known.has(p.id) &&
    (p.connectors?.length || catalog.some(item => item.pluginId === p.id)));
  const all: Group[] = extra.length ? [...groups, {
    id: "extensions", title: "扩展应用", items: extra.map(p => ({ id: p.id, name: p.name, description: p.description || "由扩展插件提供。" })),
  }] : groups;
  return all.map(group => ({
    id: group.id, title: group.title, items: group.items.map(item => {
      const plugin = byId.get(item.id);
      const enabled = configuredForBot(plugin);
      const provider = plugin?.tier === "builtin" && providerForPlugin(item.id);
      const account = provider && accountSummary(provider, accounts);
      const mounted = !provider && providerForPlugin(item.id) ? undefined : mountedInBot(item.id, snapshot);
      const canChange = !!plugin && plugin.canDisable !== false && plugin.status !== "untrusted";
      const running = enabled && plugin?.status === "active" && mounted !== false;
      let status: CenterStatus;
      if (!plugin) status = error("当前版本不提供");
      else if (plugin.status === "untrusted") status = action("需信任工作区");
      else if (!enabled && mounted === true) status = error("停用未生效");
      else if (!enabled) status = { tone: "off", label: "已停用" };
      else if (plugin.status === "pending") status = action("等待依赖");
      else if (plugin.status === "errored" || plugin.clientError) status = error("加载失败");
      else if (!running) status = error("暂不可用");
      else if (account) status = account.status;
      else status = group.id === "extensions" || providerForPlugin(item.id) ? extensionStatus(item.id, catalog, snapshot) : runningStatus(item.id, snapshot);
      const restoreDependencies = enabled && canChange && Boolean(plugin?.dependencies?.some(dep =>
        dep.required && byId.has(dep.id) && !configuredForBot(byId.get(dep.id))));
      return { ...item, enabled, running, canChange, status, plugin, restoreDependencies,
        actions: running ? account ? account.actions : destinations(item, catalog, snapshot) : [] };
    }),
  }));
}

export function shownGroups(all: CenterGroup[], search: string, filter: CenterFilter) {
  const needle = search.trim().toLowerCase();
  return all.map(group => ({
    ...group,
    items: group.items.filter(item => {
      if (filter === "on" && !item.enabled) return false;
      if (filter === "off" && (item.enabled || !item.plugin)) return false;
      if (filter === "attention" && !["action", "error"].includes(item.status.tone)) return false;
      return [group.title, item.name, item.description, item.id, item.plugin?.name, item.status.label, ...item.actions.map(action => action.label)]
        .some(text => text?.toLowerCase().includes(needle));
    }),
  })).filter(group => group.items.length > 0);
}

export function requestedChanges(items: readonly CenterItem[], enabled: boolean) {
  return items.filter(item => item.canChange && item.enabled !== enabled).map(({ id }) => ({ id, enabled }));
}
