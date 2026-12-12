import type { BotPluginConnectorCatalogItem, BotSnapshotResult, McpServerStatus } from "@qianji/protocol";
import type { BotDraft, BotUiState } from "./botUiAtoms";

/** The Host advertises the provider owner on each registered card. IMAP/ICS use separate routes. */
export const accountProviders = {
  google: { pluginId: "bot-google-workspace", marker: "google_drive", ids: ["gmail", "calendar", "google_drive"] },
  github: { pluginId: "bot-github", marker: "github", ids: ["github"] },
} as const;
export type AccountProvider = keyof typeof accountProviders;
export const accountKeys = Object.keys(accountProviders) as AccountProvider[];
export function providerForPlugin(id: string) {
  return accountKeys.find(key => accountProviders[key].pluginId === id);
}
export function providerForCard(id: string) {
  return accountKeys.find(key => accountProviders[key].ids.some(value => value === id));
}

export function availableAccounts(snapshot: BotSnapshotResult) {
  const mounted = (key: AccountProvider) => snapshot.connectors.some(c => c.id === accountProviders[key].marker);
  return { google: mounted("google"), github: mounted("github") };
}

export function isAccountCard(item: BotPluginConnectorCatalogItem, snapshot?: BotSnapshotResult) {
  const key = item.nativeOAuth;
  return !!key && providerForCard(item.connector.id) === key && item.pluginEnabled && item.pluginBotEnabled &&
    (!snapshot || availableAccounts(snapshot)[key]);
}

export function accountDependencies(method: string, input: unknown, snapshot: BotSnapshotResult): AccountProvider[] {
  if (method.startsWith("bot.connector.github")) return ["github"];
  if (method.startsWith("bot.connector.google")) return ["google"];
  if (!input || typeof input !== "object") return [];
  if (method === "bot.connector.test" && "kind" in input) {
    if (input.kind === "github") return ["github"];
    if ("provider" in input && input.provider === "google") return ["google"];
  }
  if (method === "bot.approvals.resolve" && "id" in input && "decision" in input && input.decision === "approved") {
    const source = snapshot.pendingApprovals.find(row => row.id === input.id)?.connectorSource;
    if (source === "gmail") return ["google"];
    if (source === "github") return ["github"];
  }
  if (method === "bot.configure") {
    if ("github" in input) return ["github"];
    if ("appPolicies" in input && input.appPolicies && typeof input.appPolicies === "object") {
      const flags = availableAccounts(snapshot);
      return accountKeys.filter(key => flags[key] && accountProviders[key].ids.some(id => Object.hasOwn(input.appPolicies as object, id)));
    }
  }
  if (method === "bot.connector.mcpTools" && "connectorId" in input && input.connectorId === "github" &&
    availableAccounts(snapshot).github) return ["github"];
  const server = "server" in input ? input.server : null;
  const id = "serverId" in input ? input.serverId : server && typeof server === "object" && "id" in server ? server.id : null;
  if (["bot.mcp.save", "bot.mcp.remove", "mcp.reconnect"].includes(method) && id === "preset-mcp-github") return ["github"];
  return [];
}

/** Remove only references owned by a retired account. Keep message text and all other apps, including saved side chats. */
export function visibleAccountUi(ui: BotUiState, snapshot: BotSnapshotResult, previous: BotUiState = ui): BotUiState {
  const flags = availableAccounts(snapshot);
  const retired = new Set<string>();
  for (const key of accountKeys) {
    for (const id of accountProviders[key].ids) {
      const current = ui.pluginConnectors.find(card => card.connector.id === id);
      const before = previous.pluginConnectors.find(card => card.connector.id === id);
      const external = current && !current.nativeOAuth && current.pluginEnabled && current.pluginBotEnabled;
      if (before && (before.pluginId !== current?.pluginId || before.nativeOAuth !== current.nativeOAuth)) retired.add(id);
      if (!external && (!flags[key] || (current && !isAccountCard(current, snapshot)))) retired.add(id);
    }
  }
  if (!retired.size) return ui;
  const stale = (id: string) => retired.has(id);
  const removeApps = (draft: BotDraft) => draft.composerApps.filter(id => !stale(id));
  const close = !!ui.activeConnectorId && stale(ui.activeConnectorId);
  const saved = [...ui.savedDrafts].filter(([, draft]) => draft.composerApps.some(stale));
  const savedDrafts = saved.length ? new Map(ui.savedDrafts) : undefined;
  for (const [id, draft] of saved) savedDrafts?.set(id, { ...draft, composerApps: removeApps(draft) });
  const staleServer = (server: McpServerStatus) => snapshot.connectorPlugins !== undefined &&
    server.id.startsWith("preset-mcp-") && stale(server.id.slice("preset-mcp-".length));
  const mcpStatus = ui.mcpStatus.some(staleServer) ? ui.mcpStatus.filter(item => !staleServer(item)) : ui.mcpStatus;
  const composerApps = ui.composerApps.some(stale) ? removeApps(ui) : ui.composerApps;
  if (!close && !savedDrafts && composerApps === ui.composerApps && mcpStatus === ui.mcpStatus) return ui;
  return {
    ...ui, composerApps, mcpStatus, savedDrafts: savedDrafts ?? ui.savedDrafts,
    ...(close ? {
      activeConnectorId: null, connectorOriginTab: null, serverFeedback: null,
      settingsTab: ui.settingsTab === "connectors" ? ui.connectorOriginTab ?? "connectors" : ui.settingsTab,
    } : {}),
  };
}
