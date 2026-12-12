/**
 * Standards-Based Connected Apps & MCP Directory (`botConnectorCatalog.ts`).
 *
 * Zero custom browser scraping for SaaS connectors: every built-in cloud integration uses
 * official Remote MCP + OAuth 2.1, Google Workspace MCP (`gws mcp` / Remote MCP),
 * GitHub CLI + Official MCP, or standards-based ImapFlow/Nodemailer & ICS protocols.
 */
import type { BotSnapshotResult, ConnectorCategory } from "@qianji/protocol";
import type { BotActionPermissionLevel, BotPluginConnectorCatalogItem } from "@qianji/protocol";
import { isAccountCard } from "./botAccountConnectors";
export { resolveConnectorState, type ResolvedConnectorState } from "./botConnectorState";

export type ConnectorCategoryId = ConnectorCategory;
export type ConnectorAuthMode =
  | "mcp-oauth"
  | "mcp-direct"
  | "google-oauth"
  | "github-mcp"
  | "plugin"
  | "browser";

export interface ConnectorCapabilitySpec {
  readonly id: string;
  readonly label: string;
  readonly kind: "read" | "write";
  readonly defaultPerm: BotActionPermissionLevel;
}

export interface ConnectorCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly description: string;
  readonly category: ConnectorCategoryId;
  readonly categoryLabel: string;
  readonly publisher: string;
  readonly authMode: ConnectorAuthMode;
  readonly authLabel: string;
  readonly featured?: boolean;
  readonly icon?: string;
  readonly iconBg?: string;
  readonly browserAuthUrl?: string;
  readonly pluginItem?: BotPluginConnectorCatalogItem;
  readonly mcpPreset?: {
    readonly serverId: string;
    readonly name: string;
    readonly url: string;
    readonly trustedReadOnly: boolean;
  };
  readonly starterPrompts: readonly string[];
  readonly capabilities: readonly ConnectorCapabilitySpec[];
}

export function pluginConnectorToCatalogEntry(item: BotPluginConnectorCatalogItem): ConnectorCatalogEntry {
  const c = item.connector;
  const category: ConnectorCategoryId =
    c.category === "office" || c.category === "dev" || c.category === "automation"
      ? c.category
      : "automation";
  const capabilities: ConnectorCapabilitySpec[] =
    item.tools.length > 0
      ? item.tools.map((t) => ({
          id: t.name,
          label: t.description || t.rawName,
          kind: t.readOnly ? "read" : "write",
          defaultPerm: t.readOnly ? "allow" : "ask",
        }))
      : (c.capabilities ?? []).map((capItem) => ({
          id: capItem.id,
          label: capItem.label,
          kind: capItem.kind,
          defaultPerm: capItem.defaultPerm ?? (capItem.kind === "read" ? "allow" : "ask"),
        }));
  const authMode: ConnectorAuthMode =
    c.authMode === "browser" || c.authMode === "mcp-oauth" || c.authMode === "mcp-direct" || c.authMode === "plugin"
      ? c.authMode
      : "plugin";
  const mcpPreset =
    c.mcpUrl && (authMode === "mcp-oauth" || authMode === "mcp-direct")
      ? {
          serverId: `preset-mcp-${c.id}`,
          name: c.name,
          url: c.mcpUrl,
          trustedReadOnly: c.trustedReadOnly === true,
        }
      : undefined;
  return {
    id: c.id,
    name: c.name,
    tagline: c.tagline,
    description: c.description || c.tagline,
    category,
    categoryLabel: CATEGORY_LABELS[category],
    publisher: c.publisher || item.pluginName,
    authMode: item.nativeOAuth === "google" && isAccountCard(item) ? "google-oauth" : authMode,
    authLabel: c.authLabel || `插件 · ${item.pluginName}`,
    featured: c.featured,
    ...(c.icon ? { icon: c.icon } : {}),
    ...(c.iconBg ? { iconBg: c.iconBg } : {}),
    ...(c.browserAuthUrl ? { browserAuthUrl: c.browserAuthUrl } : {}),
    ...(mcpPreset && !item.nativeOAuth ? { mcpPreset } : {}),
    pluginItem: item,
    starterPrompts:
      c.starterPrompts && c.starterPrompts.length > 0
        ? c.starterPrompts
        : [`使用 @${c.name} 查询最新内容摘要`],
    capabilities,
  };
}

export function getMergedConnectorCatalog(
  pluginCatalog: readonly BotPluginConnectorCatalogItem[] = [],
  snapshot?: BotSnapshotResult,
): readonly ConnectorCatalogEntry[] {
  // The snapshot and plugin directory can arrive in different refresh cycles.
  const builtin = CONNECTOR_CATALOG.flatMap(c => {
    if (snapshot && !snapshot.connectors.some(s => s.id === c.id)) return [];
    const owner = pluginCatalog.find(card => card.connector.id === c.id);
    // Some older and standalone hosts supply only the native snapshot marker.
    if (!owner) return [c];
    return owner.nativeOAuth === "github" && isAccountCard(owner, snapshot) ? [{ ...c, pluginItem: owner }] : [];
  });
  const pluginEntries = pluginCatalog
    .filter(item => item.pluginEnabled && item.pluginBotEnabled)
    .filter(item => !item.nativeOAuth || (item.nativeOAuth === "google" && isAccountCard(item, snapshot)))
    .filter((item) => !builtin.some((entry) => entry.id === item.connector.id))
    .map(pluginConnectorToCatalogEntry);
  return [...builtin, ...pluginEntries];
}

export const CATEGORY_LABELS: Readonly<Record<ConnectorCategoryId, string>> = {
  office: "办公与协作",
  dev: "研发与设计",
  automation: "商业与自动化",
};

const cap = (
  id: string,
  label: string,
  kind: "read" | "write",
  defaultPerm: BotActionPermissionLevel = kind === "read" ? "allow" : "ask",
): ConnectorCapabilitySpec => ({ id, label, kind, defaultPerm });

export const CONNECTOR_CATALOG: readonly ConnectorCatalogEntry[] = [
  {
    id: "github",
    name: "GitHub",
    tagline: "一键登录 GitHub 账号授权追踪活跃仓库、Issue / PR 动态并代发评审评论",
    description: "点击连接将直接打开浏览器完成 GitHub 官方 OAuth 授权（或自动复用本机 Git / gh 登录态），令牌加密托管于系统 Keychain，随时追踪仓库动态并在经你批准后发表评审评论。",
    category: "dev",
    categoryLabel: "研发与设计",
    publisher: "GitHub",
    authMode: "github-mcp",
    authLabel: "GitHub 官方 OAuth",
    featured: true,
    mcpPreset: { serverId: "preset-mcp-github", name: "GitHub", url: "https://api.githubcopilot.com/mcp/", trustedReadOnly: false },
    starterPrompts: [
      "总结我最近活跃仓库近 7 天的 Issue 和 PR 风险点",
      "像资深评审人一样梳理当前 PR 可能破坏的边界",
      "列出我最近更新的 GitHub 仓库及开放中的关键 Issue",
    ],
    capabilities: [
      cap("read_repos", "读取仓库列表、Issue 与 Pull Request", "read"),
      cap("read_code", "读取 Issue / PR 详情与讨论上下文", "read"),
      cap("comment_issue", "经批准后创建 Issue 或发表评论", "write", "ask"),
    ],
  },
];
