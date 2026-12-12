import type { BotSnapshotResult, McpServerStatus } from "@qianji/protocol";

export function resolveBotMailStatus(snapshot: BotSnapshotResult, servers: readonly McpServerStatus[]) {
  const { email, appPolicies, mcpServers } = snapshot.connectorConfigs;
  const gmail = appPolicies?.gmail;
  const gmailServer = servers.find((item) => item.id === "preset-mcp-gmail");
  const oauth = gmail?.connected && gmail.authKind === "oauth";
  const mcp = !!gmailServer || mcpServers?.some((item) => item.id === "preset-mcp-gmail" && item.enabled);
  const configured = email.enabled
    ? Boolean(email.emailAddress.trim() && email.imapHost.trim())
    : Boolean(oauth || mcp);
  const lastSync = email.enabled ? email.lastSyncAt : gmail?.lastSyncAt;
  const error = configured
    ? email.enabled ? email.lastError : gmail?.lastError || (mcp && !oauth ? gmailServer?.error : undefined)
    : undefined;
  const offline = !email.enabled && !oauth && mcp && !gmailServer?.connected;
  const address = email.enabled ? email.emailAddress : gmail?.accountLabel || "Gmail";
  const source = email.enabled ? "IMAP" : oauth ? "Google OAuth" : "Gmail MCP";
  const method = source + (!email.enabled && gmail?.backgroundSync === false ? " 手动同步" : " 自动同步");
  const status = !configured ? "外部邮箱未连接"
    : offline ? "外部邮箱未连接，请检查 Gmail 服务"
    : error ? "外部邮箱同步失败"
    : lastSync ? "上次同步 " + new Date(lastSync).toLocaleString("zh-CN")
    : "外部邮箱已配置，待验证";
  return { configured, error, status, address, lastSync, offline, method: configured ? method : null };
}
