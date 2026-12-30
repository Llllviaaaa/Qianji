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
  Database,
  Globe,
  HardDrive,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Settings,
  Shield,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { SettingsPageSlotProps, SlotComponentProps } from "@qianji/client-slots";
import { botSettingsPageId, HOST_PAGE_OF_BOT_TAB } from "./botSettingsNavigator";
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
  { id: "general", name: "基本设置", heading: "基本设置", subtitle: "名称、专属模型、后台巡检与工作区", Icon: Settings },
  {
    id: "features",
    name: "功能中心",
    heading: "功能中心",
    subtitle: "按用途管理分身功能与应用。变更前可查看影响范围。",
    wide: true,
    Icon: ListChecks,
  },
  {
    id: "voice",
    name: "虚拟形象",
    heading: "虚拟形象",
    subtitle: "为分身选择头像，或使用自己的图片。头像会随任务状态变化。",
    wide: true,
    Icon: UserRound,
  },
  {
    id: "connectors",
    name: "连接器",
    heading: "连接器",
    subtitle: "连接常用应用，选择分身能读取或修改的内容。",
    wide: true,
    Icon: LayoutGrid,
  },
  {
    id: "plugins",
    name: "分身插件",
    heading: "分身插件",
    subtitle: "选择分身可以使用的插件，管理它们的连接和设置。",
    wide: true,
    Icon: Blocks,
  },
  { id: "channels", name: "消息渠道", heading: "消息渠道", subtitle: "管理当前可用的消息服务与账号", Icon: MessageSquare },
  {
    id: "server",
    name: "电脑",
    heading: "电脑",
    subtitle: "选择分身在哪里运行，以及能在这台电脑上做什么。",
    wide: true,
    Icon: HardDrive,
  },
  {
    id: "browser",
    name: "浏览器",
    heading: "分身浏览器",
    subtitle: "分身使用独立的浏览器，登录状态和你的个人浏览器分开保存。",
    Icon: Globe,
  },
  {
    id: "permissions",
    name: "权限",
    heading: "分身权限",
    subtitle: "查看哪些操作需要你同意，管理已连接应用的读写权限。",
    Icon: Shield,
  },
  {
    id: "data",
    name: "数据控制",
    heading: "分身数据",
    subtitle: "编辑或导出分身设定和长期记忆，管理对话记录。",
    Icon: Database,
  },
];

export function resolveBotSettingsTabLabel(tabId: BotSettingsTab | null): string {
  if (!tabId) return "连接器";
  return BOT_SETTINGS_TABS.find((t) => t.id === tabId)?.name ?? HOST_PAGE_OF_BOT_TAB[tabId]?.label ?? "设置";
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
