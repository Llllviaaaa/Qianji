import type { BotPluginConnectorCatalogItem, BotSnapshotResult, McpServerStatus } from "@qianji/protocol";
import { getMergedConnectorCatalog, resolveConnectorState } from "./botConnectorCatalog";
import { accountProviders, type AccountProvider } from "./botAccountConnectors";

/** Resolve once using the same cards, account ownership and MCP health used in connection details. */
export function accountDirectory(snapshot: BotSnapshotResult, catalog: readonly BotPluginConnectorCatalogItem[],
  status: readonly McpServerStatus[]) {
  const entries = getMergedConnectorCatalog(catalog, snapshot);
  return entries.flatMap(entry => {
    const key = entry.authMode === "github-mcp" ? "github" : entry.authMode === "google-oauth" ? "google" : undefined;
    if (!key) return [];
    const resolved = resolveConnectorState(entry, snapshot, status, snapshot.connectorConfigs.mcpServers ?? []);
    return [{
      key, entry, ...resolved,
      label: resolved.lastError ? "连接异常" : resolved.connected ? resolved.statusLabel : "待授权",
    }];
  });
}

export type AccountRows = ReturnType<typeof accountDirectory>;

export function accountSummary(key: AccountProvider, rows: AccountRows) {
  const cards = rows.filter(card => card.key === key);
  const count = cards.filter(card => card.connected).length;
  const expected = accountProviders[key].ids.length;
  const tone: "error" | "active" | "action" = cards.some(card => !!card.lastError) ? "error" : count === expected ? "active" : "action";
  const label = tone === "error" ? "连接异常" : cards.length !== expected ? "等待连接器"
    : !count ? "待授权" : key === "github" ? "已连接" : "已授权 " + count + "/" + expected;
  const actions = cards.map(card => ({
    label: key === "github" ? "连接设置" : card.entry.name + " · " + card.label,
    connector: card.entry.id,
  }));
  return { status: { label, tone } as const, actions };
}
