import type { McpServerStatus, PluginInfo } from "@qianji/protocol";
import type { Notice } from "./pluginHelpers";

export function pluginOutcome(plugin: PluginInfo | undefined, label: string): NonNullable<Notice> {
  if (!plugin) return { kind: "success", text: label };
  const problem = plugin.error || plugin.clientError?.message;
  if (problem || plugin.status === "errored") {
    return { kind: "error", text: `${label} 加载失败，${problem || "请查看插件详情后重试。"}` };
  }
  if (plugin.status === "pending") {
    const missing = plugin.missingInject?.join("、");
    return { kind: "error", text: `${label} 正在等待依赖${missing ? " " + missing : ""}，暂不可用。` };
  }
  if (plugin.status === "untrusted") {
    return { kind: "error", text: `${label} 工作区尚未受信任，插件未加载。` };
  }
  if (plugin.status === "disabled" || !plugin.enabled) {
    return { kind: "success", text: label.startsWith("已停用") ? label : `${label} 当前未启用。` };
  }
  return { kind: "success", text: label };
}

export function reconnectOutcome(servers: McpServerStatus[], serverId?: string): NonNullable<Notice> {
  const selected = serverId ? servers.filter(server => server.id === serverId) : servers;
  if (!selected.length) return { kind: "error", text: "没有收到目标 MCP 服务的连接状态，请检查配置后重试。" };
  const failed = selected.filter(server => !server.connected || server.error);
  if (failed.length) {
    const details = failed.map(server => server.id + (server.error ? "（" + server.error + "）" : "")).join("、");
    return { kind: "error", text: `MCP 未连接 ${details}，请检查配置后重试。` };
  }
  return { kind: "success", text: serverId ? `已连接 MCP 服务 ${serverId}。` : `已连接 ${selected.length} 个 MCP 服务。` };
}
