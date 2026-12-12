import { localMarketSearch, type PluginInfo, type PluginMarketItem } from "@qianji/protocol";

export function marketTargets(item: PluginMarketItem): string {
  if (item.targets.includes("agent") && item.targets.includes("bot")) return "Agent 与 Bot";
  if (item.targets.includes("agent")) return "仅 Agent";
  return item.targets.includes("bot") ? "仅 Bot" : "暂无兼容模式";
}

export function filterMarket(items: readonly PluginMarketItem[], category: string, query: string) {
  const subset = category ? items.filter(item => item.category === category) : items;
  return localMarketSearch(subset, query);
}

export type MarketPage = "discover" | "themes" | "saved" | "installed" | "updates";
export interface MarketView {
  page: MarketPage;
  category: string;
  search: string;
  sort: "featured" | "latest" | "popular";
}
export const initialMarketView: MarketView = { page: "discover", category: "", search: "", sort: "featured" };

export function marketKey(item: PluginMarketItem) {
  return (item.sourceId ?? "local") + "/" + item.id;
}

/** The official catalog may merge these listings into an identically versioned offline copy. */
export function favoriteKey(item: PluginMarketItem) {
  return item.sourceId === "official" && item.kind === "market" && ["quick-notes", "text-workshop"].includes(item.id)
    ? "local/" + item.id : marketKey(item);
}

export function sameListing(a: PluginMarketItem, b: PluginMarketItem) {
  return marketKey(a) === marketKey(b) && a.revision === b.revision && a.version === b.version;
}

export function marketGroups(items: readonly PluginMarketItem[], view: MarketView) {
  const { page, category, search, sort } = view;
  const visible = filterMarket(items, category, search);
  const recently = (a: PluginMarketItem, b: PluginMarketItem) =>
    (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "");
  const popular = (a: PluginMarketItem, b: PluginMarketItem) =>
    (b.downloadCount ?? -1) - (a.downloadCount ?? -1);
  if (search.trim() || page !== "discover" || category) {
    return [{ title: search.trim() ? "搜索结果" : "", items: visible }];
  }
  const extras = visible.filter(item => item.kind !== "builtin");
  const builtins = visible.filter(item => item.kind === "builtin");
  const sections = sort === "featured" ? [
    { title: "精选插件", items: extras.filter(item => item.kind === "market") },
    { title: "主题精选", items: extras.filter(item => item.kind === "theme") },
  ] : [{
    title: sort === "latest" ? "最近上架" : "热门插件",
    items: [...extras].sort(sort === "latest" ? recently : popular),
  }];
  return [...sections, { title: "千机内置", items: builtins }].filter(group => group.items.length);
}

export type MarketAction = "install" | "update" | "enable" | "manage" | "blocked";
export const MARKET_ACTION_LABELS: Record<MarketAction, string> = {
  install: "安装", update: "更新", enable: "启用", manage: "管理", blocked: "查看原因",
};

/** A same-name workspace override must never be mistaken for the catalog package. */
export function marketAction(item: PluginMarketItem, plugin?: PluginInfo): MarketAction {
  if (item.status === "blocked") return "blocked";
  if (item.kind !== "builtin" && item.status === "available") return plugin ? "blocked" : "install";
  if (!plugin || plugin.status === "untrusted") return "blocked";
  const expected = item.kind === "builtin"
    ? plugin.tier === "builtin"
    : plugin.tier === "user" && plugin.origin?.channel === "market" && plugin.origin.spec === item.id &&
      (plugin.origin.sourceId === item.sourceId || (!plugin.origin.sourceId && item.sourceId === "official" && item.kind === "market"));
  if (!expected) return "blocked";
  if (item.status === "update" && item.kind !== "builtin") return "update";
  return !plugin.enabled && plugin.canDisable !== false ? "enable" : "manage";
}

export function marketVersion(item: PluginMarketItem): string {
  return item.status === "update" && item.installedVersion
    ? `v${item.installedVersion} → v${item.version}`
    : `v${item.version}`;
}
