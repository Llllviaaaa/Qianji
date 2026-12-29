import { useState } from "react";
import type { McpServerStatus } from "@qianji/protocol";
import { ChevronDown, Pencil, RefreshCw } from "lucide-react";
import type { AppSettings, McpServerConfig } from "../../types";
import { ConfirmRemoval, FeatureSwitch, FeatureToggle, type UpdatePreference } from "./FeatureControls";
import { type Notice } from "./pluginHelpers";
import { McpAddServerSection } from "./McpAddServerSection";
import { McpInspectorPanel } from "./McpInspectorPanel";

export interface McpCapabilityDrawerProps {
  cwd: string;
  pluginEnabled: boolean;
  form: AppSettings;
  onSyncAppSetting: UpdatePreference;
  mcpStatuses: readonly McpServerStatus[];
  mcpReconnecting: boolean;
  onReconnectMcp: (serverId?: string) => void;
  onMcpServersUpdated: () => void;
  onNotify: (notice: Notice) => void;
  onCloseSettings?: () => void;
}

export function McpCapabilityDrawer({
  cwd,
  pluginEnabled,
  form,
  onSyncAppSetting,
  mcpStatuses,
  mcpReconnecting,
  onReconnectMcp,
  onMcpServersUpdated,
  onNotify,
  onCloseSettings,
}: McpCapabilityDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);

  const servers = form.mcpServers ?? [];
  const statusMap = new Map(mcpStatuses.map(item => [item.id, item]));
  const connected = mcpStatuses.filter(status => pluginEnabled && status.connected &&
    servers.some(server => server.id === status.id && server.enabled));
  const totalTools = connected.reduce((count, item) => count + item.toolCount, 0);

  const commit = async (next: McpServerConfig[]) => {
    if (await onSyncAppSetting("mcpServers", next) === false) return false;
    onMcpServersUpdated();
    return true;
  };

  const update = async (server: McpServerConfig) => {
    if (!await commit(servers.map(item => item.id === server.id ? server : item))) return false;
    setEditingId(null);
    return true;
  };

  return (
    <div>
      <FeatureToggle field="mcpConfirmTools" label="调用 MCP 工具前确认" checked={form.mcpConfirmTools}
        onChange={next => onSyncAppSetting("mcpConfirmTools", next)}>
        千机调用工具前先询问你。完全访问模式和信任的只读操作除外。
      </FeatureToggle>
      {servers.length > 0 && (
        <section className="qj-connection-list">
          <div className="qj-connection-heading">
            <h3>我的服务</h3>
            <small>已连接 {connected.length} / {servers.length} · {totalTools} 个可用工具</small>
            {servers.length > 1 && (
              <button type="button" className="secondary-button" disabled={!pluginEnabled || mcpReconnecting}
                onClick={() => onReconnectMcp()}>
                <RefreshCw size={14} />{mcpReconnecting ? "正在连接…" : "全部重连"}
              </button>
            )}
          </div>
          {servers.map(server => {
            const status = statusMap.get(server.id);
            const active = server.enabled && pluginEnabled;
            const name = server.name || server.id;
            return editingId === server.id ? (
              <McpAddServerSection key={server.id} initial={server} servers={servers} cwd={cwd}
                pluginEnabled={pluginEnabled} onSave={update} onCancel={() => setEditingId(null)} />
            ) : (
              <div key={server.id} className="qj-connection-row" data-mcp-server-id={server.id}>
                <div className="qj-connection-copy">
                  <strong>{name}</strong>
                  <small>
                    {server.transport === "http" ? "远程地址" : "本地程序"} · {!active ? "已停用" :
                      status?.connected ? "已连接 · " + status.toolCount + " 个工具" : status?.error ? "连接失败" : "待连接"}
                    {server.trustedReadOnly && " · 信任为只读"}
                    {active && status?.resources && " · 资源"}
                    {active && status?.prompts && " · 提示词"}
                  </small>
                  {active && status?.error && <small role="alert">{status.error}</small>}
                </div>
                <div className="qj-inline-actions">
                  <button type="button" className="icon-button" title="编辑" aria-label={"编辑 " + name}
                    disabled={!!editingId} onClick={() => setEditingId(server.id)}><Pencil size={15} /></button>
                  <button type="button" className="icon-button" title="重新连接" aria-label={"重新连接 " + name}
                    disabled={!active || mcpReconnecting} onClick={() => onReconnectMcp(server.id)}>
                    <RefreshCw size={15} />
                  </button>
                  <ConfirmRemoval name={name} disabled={!!editingId}
                    onRemove={() => commit(servers.filter(item => item.id !== server.id))} />
                  <FeatureSwitch label={"启用 MCP " + name} checked={server.enabled} disabled={!!editingId}
                    onChange={enabled => update({ ...server, enabled })} />
                </div>
              </div>
            );
          })}
        </section>
      )}
      <McpAddServerSection cwd={cwd} servers={servers} pluginEnabled={pluginEnabled} onSave={server => commit([...servers, server])} />
      {connected.length > 0 && <details className="qj-feature-more">
        <summary><ChevronDown size={15} />查看服务提供的资源和提示词</summary>
        <McpInspectorPanel connectedServers={connected} onNotify={onNotify} onCloseSettings={onCloseSettings} />
      </details>}
    </div>
  );
}
