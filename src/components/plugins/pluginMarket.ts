import type { PluginInfo, PluginMarketItem } from "@qianji/protocol";

export function marketTargets(item: PluginMarketItem): string {
  if (item.targets.includes("agent") && item.targets.includes("bot")) return "Agent 与 Bot";
  if (item.targets.includes("agent")) return "仅 Agent";
  return item.targets.includes("bot") ? "仅 Bot" : "暂无兼容模式";
}

export function filterMarket(items: readonly PluginMarketItem[], category: string, query: string) {
  const words = query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(item => {
    if (category && category !== item.category) return false;
    const content = [
      item.name, item.id, item.description, item.category, item.author, marketTargets(item),
      ...item.keywords, ...item.capabilities,
    ].join(" ").normalize("NFKC").toLowerCase();
    return words.every(word => content.includes(word));
  });
}

export type MarketAction = "install" | "update" | "enable" | "manage" | "blocked";
export const MARKET_ACTION_LABELS: Record<MarketAction, string> = {
  install: "安装", update: "更新", enable: "启用", manage: "管理", blocked: "查看原因",
};

/** A same-name workspace override must never be mistaken for the catalog package. */
export function marketAction(item: PluginMarketItem, plugin?: PluginInfo): MarketAction {
  if (item.status === "blocked") return "blocked";
  if (item.kind === "market" && item.status === "available") return plugin ? "blocked" : "install";
  if (!plugin || plugin.status === "untrusted") return "blocked";
  const expected = item.kind === "builtin"
    ? plugin.tier === "builtin"
    : plugin.tier === "user" && plugin.origin?.channel === "market" && plugin.origin.spec === item.id;
  if (!expected) return "blocked";
  if (item.status === "update" && item.kind === "market") return "update";
  return !plugin.enabled && plugin.canDisable !== false ? "enable" : "manage";
}

export function marketVersion(item: PluginMarketItem): string {
  return item.status === "update" && item.installedVersion
    ? `v${item.installedVersion} → v${item.version}`
    : `v${item.version}`;
}
