import {
  BOT_CONNECTOR_PLUGIN_IDS, type BotConnectorAvailability, type BotConnectorPluginKey, type BotInboxItem, type BotSnapshotResult,
} from "@qianji/protocol";
import { featuresOf } from "./botFeatures";
import type { BotUiState } from "./botUiAtoms";

export const connectorKeys = Object.keys(BOT_CONNECTOR_PLUGIN_IDS) as BotConnectorPluginKey[];
export const noConnectors = Object.fromEntries(connectorKeys.map(k => [k, false])) as BotConnectorAvailability;

export function connectorKey(pluginId: string) {
  return connectorKeys.find(key => BOT_CONNECTOR_PLUGIN_IDS[key] === pluginId);
}

export function isConnectorKey(key: unknown): key is BotConnectorPluginKey {
  return typeof key === "string" && Object.hasOwn(BOT_CONNECTOR_PLUGIN_IDS, key);
}

/** Only a host predating connectorPlugins may omit the entire availability map. */
export function mountedConnectors(snapshot: BotSnapshotResult): BotConnectorAvailability {
  const status = snapshot.connectorPlugins;
  const flags = { ...noConnectors };
  for (const key of connectorKeys) flags[key] = status === undefined || status?.[key] === true;
  return flags;
}

/** A mounted process sensor also needs the patrol service to run. */
export function availableConnectors(snapshot: BotSnapshotResult): BotConnectorAvailability {
  const flags = mountedConnectors(snapshot);
  flags.processes &&= featuresOf(snapshot).patrol;
  return flags;
}

export function connectorRoute(key: BotConnectorPluginKey) {
  return key === "calendar" ? "local-ics" : "builtin:" + key;
}

export function connectorRouteKey(route: string | null) {
  return connectorKeys.find(key => connectorRoute(key) === route);
}

export function visibleConnectorUi(ui: BotUiState, snapshot: BotSnapshotResult): BotUiState {
  const key = connectorRouteKey(ui.activeConnectorId);
  if (!key || availableConnectors(snapshot)[key]) return ui;
  return {
    ...ui, activeConnectorId: null, connectorOriginTab: null, serverFeedback: null,
    settingsTab: ui.settingsTab === "connectors" ? ui.connectorOriginTab ?? "connectors" : ui.settingsTab,
  };
}

export function googleSyncAvailable(snapshot: BotSnapshotResult, id: "gmail" | "calendar") {
  const cfg = snapshot.connectorConfigs;
  const account = cfg.appPolicies?.[id];
  const mounted = snapshot.connectorPlugins === undefined || snapshot.connectors.some(row => row.id === "google_drive");
  return mounted && (Boolean(account?.connected && account.authKind === "oauth") ||
    Boolean(cfg.mcpServers?.some(item => item.id === "preset-mcp-" + id && item.enabled)));
}

/** The inbox keeps its history even if the adapter that supplied a message disappears. */
export function inboxActionAvailable(snapshot: BotSnapshotResult, item: BotInboxItem): boolean {
  const flags = availableConnectors(snapshot);
  switch (item.source) {
    case "meeting": return flags.meeting_notes;
    case "telegram": case "notion": return flags[item.source];
    case "github": return snapshot.connectors.some(row => row.id === "github");
    default: return /^mail-gmail-(oauth|mcp):/.test(item.id) ? googleSyncAvailable(snapshot, "gmail") : flags.email;
  }
}

/** Do not infer ownership from arbitrary plugin connector ids, OAuth accounts or MCP server names. */
export function connectorDependencies(method: string, params: unknown, snapshot: BotSnapshotResult): BotConnectorPluginKey[] {
  const dedicated = /^bot\.connector\.([a-z_]+)\.test$/.exec(method)?.[1];
  if (isConnectorKey(dedicated)) return [dedicated];
  if (!params || typeof params !== "object") return [];
  if (method === "bot.approvals.resolve" && "id" in params && "decision" in params && params.decision === "approved") {
    const source = snapshot.pendingApprovals.find(item => item.id === params.id)?.connectorSource;
    return isConnectorKey(source) ? [source] : [];
  }
  if (method === "bot.connector.test" && "kind" in params) {
    const kind = params.kind;
    if ("provider" in params && params.provider === "google") {
      if (kind !== "email" && kind !== "calendar") throw new Error("Google 同步仅支持邮箱和日历");
      if (!snapshot.connectors.some(row => row.id === "google_drive")) throw new Error("Google Workspace 插件未启用");
      return [];
    }
    if (!isConnectorKey(kind)) return [];
    if ((kind === "email" || kind === "calendar") && (!availableConnectors(snapshot)[kind] || !snapshot.connectorConfigs[kind].enabled) &&
      googleSyncAvailable(snapshot, kind === "email" ? "gmail" : "calendar")) return [];
    return [kind];
  }
  if (method === "bot.connector.toggle" && "id" in params) {
    const id = params.id === "custom-webhook" ? "custom_webhook" : params.id;
    return isConnectorKey(id) ? [id] : [];
  }
  if (method !== "bot.configure") return [];
  const keys: BotConnectorPluginKey[] = [];
  for (const key of ["email", "calendar", "notion", "slack"] as const) if (key in params) keys.push(key);
  if ("processSensor" in params) keys.push("processes");
  if ("customWebhook" in params) keys.push("custom_webhook");
  if ("meetingsIm" in params && params.meetingsIm && typeof params.meetingsIm === "object") {
    const fields = Object.keys(params.meetingsIm);
    if (fields.some(field => /^(telegram|hasTelegram)/.test(field) || field === "permission")) keys.push("telegram");
    if (fields.some(field => /^(feishu|hasFeishu)/.test(field) || field === "permission")) keys.push("feishu");
    if (fields.some(field => field.startsWith("meetingNotes"))) keys.push("meeting_notes");
  }
  return keys;
}
