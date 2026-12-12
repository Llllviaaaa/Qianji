import type { BotSnapshotResult, McpServerStatus } from "@qianji/protocol";
import { availableConnectors, googleSyncAvailable } from "./botConnectorPlugins";

export function resolveBotMailStatus(snapshot: BotSnapshotResult, servers: readonly McpServerStatus[], imapOnly = false) {
  const { email, appPolicies, mcpServers } = snapshot.connectorConfigs;
  const gmail = appPolicies?.gmail;
  const gmailServer = servers.find((item) => item.id === "preset-mcp-gmail");
  const imap = availableConnectors(snapshot).email && email.enabled;
  const google = snapshot.connectorPlugins === undefined || snapshot.connectors.some(row => row.id === "google_drive");
  const oauth = !imapOnly && google && gmail?.connected && gmail.authKind === "oauth";
  const mcp = !imapOnly && google && (mcpServers?.some(item => item.id === "preset-mcp-gmail" && item.enabled) ||
    (snapshot.connectorPlugins === undefined && !!gmailServer));
  const configured = imap
    ? Boolean(email.emailAddress.trim() && email.imapHost.trim())
    : Boolean(oauth || mcp);
  const lastSync = imap ? email.lastSyncAt : configured ? gmail?.lastSyncAt : undefined;
  const error = configured
    ? imap ? email.lastError : gmail?.lastError || (mcp && !oauth ? gmailServer?.error : undefined)
    : undefined;
  const offline = !imap && !oauth && mcp && !gmailServer?.connected;
  const address = imap ? email.emailAddress : configured ? gmail?.accountLabel || "Gmail" : "";
  const source = imap ? "IMAP" : oauth ? "Google OAuth" : "Gmail MCP";
  const method = source + (!imap && gmail?.backgroundSync === false ? " 手动同步" : " 自动同步");
  const available = availableConnectors(snapshot).email || (!imapOnly && googleSyncAvailable(snapshot, "gmail"));
  const status = !configured ? "外部邮箱未连接"
    : offline ? "外部邮箱未连接，请检查 Gmail 服务"
    : error ? "外部邮箱同步失败"
    : lastSync ? "上次同步 " + new Date(lastSync).toLocaleString("zh-CN")
    : "外部邮箱已配置，待验证";
  return { configured, available, imap, error, status, address, lastSync, offline, method: configured ? method : null };
}
