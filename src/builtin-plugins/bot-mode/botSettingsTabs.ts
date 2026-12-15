/**
 * The Bot's settings sections, as pages of the app's Settings (`botSettingsTabs.ts`).
 *
 * Plain TypeScript with no views: the plugin entry registers the pages from here at startup, and
 * the page component itself loads when a section is first opened.
 */
import { createElement, type ComponentType } from "react";
import type { Context } from "@deepseek-ai/cordis";
import {
  Blocks,
  Cpu,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Settings,
  Shield,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { SettingsPageSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { botSettingsPageId } from "./botSettingsNavigator";
import type { BotSettingsTab } from "./botUiAtoms";

/** The section of the Settings sidebar the Bot's pages are listed in. */
export const BOT_SETTINGS_GROUP = "分身";

export interface BotSettingsTabMeta {
  readonly id: BotSettingsTab;
  readonly name: string;
  readonly heading: string;
  readonly subtitle: string;
  readonly wide?: boolean;
  readonly Icon: LucideIcon;
}

export const BOT_SETTINGS_TABS: readonly BotSettingsTabMeta[] = [
  { id: "general", name: "偏好设置", heading: "分身通用", subtitle: "配置分身身份、外观主题、专属模型与通知", Icon: Settings },
  {
    id: "features",
    name: "功能中心",
    heading: "功能中心",
    subtitle: "按用途管理分身功能与应用。变更前可查看影响范围。",
    wide: true,
    Icon: ListChecks,
  },
  {
    id: "models",
    name: "服务商与密钥",
    heading: "分身模型与服务商",
    subtitle: "在分身内直接配置模型服务商、API 密钥、自定义端点与专属模型路由",
    wide: true,
    Icon: Cpu,
  },
  {
    id: "voice",
    name: "虚拟形象",
    heading: "虚拟形象",
    subtitle: "切换内置 4K Live2D 陪伴形象，或导入自定义 Cubism 4 模型包",
    wide: true,
    Icon: UserRound,
  },
  {
    id: "connectors",
    name: "连接器",
    heading: "连接器",
    subtitle: "一键通过官方 OAuth 2.1 或隔离浏览器连接常用工具，精细管控读写边界",
    wide: true,
    Icon: LayoutGrid,
  },
  { id: "channels", name: "消息渠道", heading: "消息渠道", subtitle: "管理当前可用的消息服务与账号", Icon: MessageSquare },
  {
    id: "plugins",
    name: "双端共享",
    heading: "插件与双端共享",
    subtitle: "控制已装插件在 Agent 工作台与 Bot 分身之间的共享作用域及连接器扩展",
    wide: true,
    Icon: Blocks,
  },
  {
    id: "server",
    name: "电脑",
    heading: "电脑",
    subtitle: "管理 Bot 的运行环境与这台电脑的访问权限",
    wide: true,
    Icon: HardDrive,
  },
  {
    id: "browser",
    name: "浏览器",
    heading: "浏览器会话隔离",
    subtitle: "使用与个人浏览器严格隔离的独立 Profile 检索网页与完成登录授权",
    Icon: Globe,
  },
  {
    id: "permissions",
    name: "权限",
    heading: "动作审批与权限策略",
    subtitle: "对外写操作强制进入审批边界，细粒度掌控每个已连接应用的执行级别",
    Icon: Shield,
  },
  {
    id: "vault",
    name: "安全存储",
    heading: "系统级密钥保险箱",
    subtitle: "所有模型 API Key 与连接器凭据均由 OS Keychain 加密托管，绝不明文落盘",
    Icon: KeyRound,
  },
  {
    id: "data",
    name: "数据控制",
    heading: "透明档案与数据控制",
    subtitle: "随时在线审阅或导出 SOUL.md 与 MEMORY.md 档案，或重置分身状态数据",
    Icon: Database,
  },
];

export function resolveBotSettingsTabLabel(tabId: BotSettingsTab | null): string {
  if (!tabId) return "连接器";
  return BOT_SETTINGS_TABS.find((t) => t.id === tabId)?.name ?? "设置";
}

export function isBotSettingsTab(value: string | null): value is BotSettingsTab {
  return BOT_SETTINGS_TABS.some((t) => t.id === value);
}

/** Registers the Bot's sections as pages of the app's Settings. */
export function registerBotSettingsPages(
  ctx: Context,
  pluginId: string,
  component: ComponentType<SlotComponentProps<SettingsPageSlotProps, "root">>,
): void {
  for (const { id, name, heading, subtitle, wide, Icon } of BOT_SETTINGS_TABS) {
    ctx.slots.register("settings.pages", {
      id: `${pluginId}:settings:${id}`,
      pluginId,
      tier: "builtin",
      priority: 0,
      key: botSettingsPageId(id),
      meta: {
        label: name,
        heading,
        subtitle,
        wide: wide === true,
        group: BOT_SETTINGS_GROUP,
        icon: createElement(Icon, { size: 15.5, strokeWidth: 1.85 }),
      },
      component,
    });
  }
}
