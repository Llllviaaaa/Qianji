import type { ReactNode } from "react";
import { Boxes } from "lucide-react";
import type { SlotEntryMeta } from "@qianji/client-slots";
import type { PluginInfo } from "@qianji/protocol";
import { CHAT, COMMON, DEV, EXTENSIONS, TASKS, describeFeature, featureSearch, featurePageId, features, type SettingField } from "./featureCatalog";

export interface SettingsNavEntry {
  readonly id: string;
  readonly label: string;
  readonly heading: string;
  readonly subtitle: string;
  readonly icon: ReactNode;
  readonly wide: boolean;
  readonly contributedBy?: string;
  readonly sourceLabel?: string;
  readonly group?: string;
  readonly keywords?: string;
  readonly fields?: readonly SettingField[];
}

const botFields: readonly SettingField[] = [
  { key: "bot-watched-process", label: "盯守进程", description: "添加盯守进程名 进程感知 专注" },
  { key: "bot-quiet", label: "免打扰", description: "开启免打扰时段" },
  { key: "bot-frequency", label: "巡检频率", description: "后台巡检" },
  { key: "bot-main-model", label: "分身模型", description: "主力模型 主力对话模型" },
  { key: "bot-background-model", label: "后台模型", description: "后台总结模型 后台轻巡检模型" },
  { key: "bot-folder", label: "工作目录", description: "分身主工作区目录" },
  { key: "bot-name", label: "分身名称", description: "修改分身名称" },
];

const builtInSearch: Record<string, string> = {
  providers: "上下文用量 快捷任务 新对话模型 提交说明 模型服务商 API Key 密钥 供应商 接口地址 提供商 默认模型 模型配置 思考强度 定价 价格 协作 分工",
  shortcuts: "新建对话 新会话 快捷键 按键 键盘 切换左侧栏快捷键 打开终端",
  notifications: "提示音 声音 任务中断 通知内容 仅在后台时提醒 任务名称 消息 桌面通知 桌面系统通知 后台通知 任务完成 工具授权",
  advanced: "高级设置 其他设置 更多功能 实验性",
  general: " 快捷键 Ctrl Enter 发送消息 换行 防止休眠 防止系统休眠 默认外部编辑器 默认目录 默认工作目录 默认文件夹 后台 插队 排队 排队下一轮 立即引导 检查更新 应用更新 更新方式 自动下载",
  appearance: "深色模式 浅色模式 暗色 亮色 对话阅读字号 全局界面缩放 消息密度 侧边栏 弹窗 设置页面展示方式 思考 推理",

  plugins: "插件设置 插件管理 安装 更新 市场 信任 启用 停用 卸载 项目插件 导入插件 离线压缩包 本地目录",
  "bot:general": "分身设置 分身模型 分身名称 后台模型 主力模型 免打扰时段 盯守进程名 进程感知 专注 后台巡检 巡检频率 工作目录",
  "bot:features": "功能开关 关闭功能 已启用 已停用 需要处理",
  "bot:voice": "头像 上传图片 自定义头像 配色 表情",
  "bot:connectors": "接入应用 添加连接器 自定义 MCP GitHub Gmail Google Slack Notion 日历 外部应用 会议纪要 文件夹 Webhook ICS 日历订阅",
  "bot:plugins": "开启插件 关闭插件 分身插件设置",
  "bot:channels": "飞书 Telegram 邮箱 邮件 收件箱 机器人 IMAP SMTP Gmail QQ 163 Outlook",
  "bot:server": "分身电脑 本机 运行环境 沙箱 执行命令 本机审批",
  "bot:browser": "实时画面 网页操作 接管 独立浏览器",
  "bot:permissions": "分身权限 待批准 应用权限 读写授权",
  "bot:data": "分身记忆 分身设定 角色设定 性格 清空对话 清空记录 重置分身 导出记忆",
  slots: "异常 冲突 默认 恢复 接管",
};

function settingsQueryTerms(query: string) {
  return query.trim().toLowerCase().replace(/^分身(?=[\u4e00-\u9fffa-z])/, "分身 ")
    .replace(/^([\u4e00-\u9fff]{2,})(阈值|上限|间隔|频率)$/, "$1 $2")
    .replace(/^(?:一共|总共)?(?:花了?|用了?|消耗了?)多少钱[?？]?$/, "多少钱").split(/\s+/);
}

export function searchSettings(items: readonly SettingsNavEntry[], query: string) {
  const words = settingsQueryTerms(query);
  const rank = (item: SettingsNavEntry) => {
    const title = [item.label, item.heading, item.contributedBy].join(" ").toLowerCase();
    const all = [title, item.group, item.subtitle, item.keywords, builtInSearch[item.id]].join(" ").toLowerCase();
    if (!words.every(word => all.includes(word))) return -1;
    if (!item.sourceLabel && item.label.toLowerCase() === query.trim().toLowerCase()) return 0;
    if (item.group === "分身" && words[0] === "分身") {
      const target = words.slice(1).join("");
      if (target && item.label.toLowerCase() === target) return 1;
      if (target && builtInSearch[item.id]?.toLowerCase().includes("分身" + target)) return 1;
    }
    if (words.every(word => title.includes(word))) return 1;
    // The main conversation owns general queries. Side conversations remain separately searchable.
    if (item.contributedBy === "smart-rewind" && /^(?:保留|恢复)?草稿$/.test(query.trim())) return 1;
    // A control named after the search term comes before incidental mentions in help text.
    if (item.fields?.some(field => words.every(word => field.label.toLowerCase().includes(word)))) return 2;
    return matchingField(item, query) ? 3 : 4;
  };
  return items.map(item => ({ item, rank: rank(item) }))
    .filter(hit => hit.rank >= 0).sort((a, b) => a.rank - b.rank).map(hit => hit.item);
}

/** Jump to a control only for an unambiguous match. A page title still opens the whole page. */
export function matchingField(item: SettingsNavEntry, query: string): SettingField | undefined {
  const phrase = query.trim().toLowerCase();
  if (!item.fields || !phrase || item.label.toLowerCase().includes(phrase)) return;
  const title = [item.label, item.heading, item.group].join(" ").toLowerCase();
  const terms = settingsQueryTerms(query).filter(term => !title.includes(term));
  if (!terms.length) return;
  const exact = item.fields.find(field => [field.key, field.label].some(value => value.toLowerCase() === terms.join(" ")));
  if (exact) return exact;
  const matches = item.fields.filter(field => {
    const text = [field.key, field.label, field.description].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  return matches.length === 1 ? matches[0] : undefined;
}

const groupOrder = [COMMON, CHAT, TASKS, DEV];

/** The navigation rail and plugin directory must agree even for a plugin contributing several pages. */
export function groupSettings(items: readonly SettingsNavEntry[]) {
  const groups = new Map<string, SettingsNavEntry[]>();
  for (const item of items) {
    const name = item.group ?? EXTENSIONS;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  const rank = (name: string) => name === EXTENSIONS ? 99 : groupOrder.includes(name) ? groupOrder.indexOf(name) : 10;
  return new Map([...groups].sort(([a], [b]) => rank(a) - rank(b)));
}

export function contributedSettings(entries: readonly {
  readonly pluginId: string;
  readonly keys?: readonly string[];
  readonly meta?: SlotEntryMeta;
}[]) {
  const items: SettingsNavEntry[] = [];
  const knownIds = new Set<string>(["general", "appearance", "shortcuts", "notifications", "advanced", "providers", "plugins", "slots", "plugin:slots"]);
  for (const entry of entries) {
    for (const rawKey of entry.keys ?? []) {
      const key = rawKey.trim();
      if (key === "" || key === "*" || knownIds.has(key)) continue;
      knownIds.add(key);
      const meta = entry.meta;
      const label = meta?.label ?? (key.startsWith("plugin:") ? key.slice("plugin:".length) : key);
      items.push({
        id: key,
        label,
        heading: meta?.heading ?? label,
        subtitle: meta?.subtitle ?? "",
        icon: meta?.icon ?? <Boxes size={16} strokeWidth={1.8} />,
        wide: meta?.wide === true,
        contributedBy: entry.pluginId,
        ...(key === "bot:general" ? { fields: botFields } : {}),
        ...(meta?.group === undefined ? {} : { group: meta.group }),
      });
    }
  }
  return items;
}

/** Use the same names and public search terms in the settings rail and plugin directory. */
export function pluginSettings(plugins: readonly PluginInfo[] | undefined, contributed: readonly SettingsNavEntry[]) {
  const owners = new Set(contributed.map(item => item.contributedBy));
  const ids = new Set(contributed.map(item => item.id));
  const entries: SettingsNavEntry[] = [];
  const add = (id: string, item: typeof features[number], search: Pick<SettingsNavEntry, "keywords" | "fields">) => {
    if (ids.has(id) || owners.has(item.id)) return;
    ids.add(id);
    entries.push({
      id, label: item.label, heading: item.label, subtitle: item.subtitle, group: item.group,
      icon: <item.icon size={16} strokeWidth={1.8} />, wide: false, contributedBy: item.id, ...search,
    });
  };
  for (const feature of features) {
    const plugin = plugins?.find(p => p.id === feature.id && p.tier === "builtin");
    if (!plugins) {
      add(featurePageId({ id: feature.id, tier: "builtin" }), feature, { keywords: feature.keywords });
    } else if (plugin && describeFeature(plugin)) {
      add(featurePageId(plugin), feature, featureSearch(plugin, feature));
    }
  }
  for (const plugin of plugins ?? []) {
    const feature = describeFeature(plugin);
    if (feature) add(featurePageId(plugin), feature, featureSearch(plugin, feature));
  }
  const labels = new Set(entries.map(item => item.label));
  const named = contributed.map(page => {
    const owner = plugins?.find(p => p.id === page.contributedBy && p.tier !== "builtin" && p.status !== "untrusted");
    if (!owner) return page;
    // A plugin may call its page "记忆" even though the built-in feature has the same name.
    const name = owner.name?.trim() || owner.id;
    const duplicate = labels.has(page.label) || contributed.some(other => other !== page && other.label === page.label);
    const qualifier = name === page.label ? owner.id : name;
    const feature = describeFeature(owner);
    // A custom renderer need not expose the same focus targets as an auto-generated form.
    const metadata = feature && featureSearch(owner, feature);
    return {
      ...page, group: page.group ?? EXTENSIONS, ...(duplicate ? { sourceLabel: qualifier } : {}),
      heading: duplicate ? page.heading + " · " + qualifier : page.heading,
      subtitle: page.subtitle || owner.description || "",
      keywords: [page.keywords, owner.description, metadata?.keywords].join(" "),
    };
  });
  return [...entries, ...named];
}
