import { useRef, useState } from "react";
import type { McpServerStatus } from "@qianji/protocol";
import { ChevronDown, FolderClosed, Globe, Pencil, Plus, RefreshCw, Server } from "lucide-react";
import type { AppSettings, McpServerConfig } from "../../types";
import { ConfirmRemoval, FeatureSwitch, FeatureToggle, type UpdatePreference } from "./FeatureControls";
import { type Notice } from "./pluginHelpers";
import { McpAddServerSection } from "./McpAddServerSection";
import { SettingsTools } from "../settings/SettingsTools";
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
  const adding = useRef<HTMLDetailsElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [managedId, manage] = useState<string | null>(null);
  const servers = form.mcpServers ?? [];
  const statusMap = new Map(mcpStatuses.map(item => [item.id, item]));
  const connected = mcpStatuses.filter(status => pluginEnabled && status.connected &&
    servers.some(server => server.id === status.id && server.enabled));
  const activeCount = pluginEnabled ? servers.filter(item => item.enabled).length : 0;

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
    <div className="qj-mcp-settings">
      <SettingsTools><button type="button" className="primary-button" aria-expanded={addOpen}
        disabled={!!editingId} onClick={() => {
          const details = adding.current;
          if (!details) return;
          details.open = !details.open;
          if (details.open) {
            manage(null);
            details.scrollIntoView({ block: "nearest" });
            details.querySelector<HTMLInputElement>("[data-transport-draft]:not([hidden]) input")?.focus();
          }
        }}><Plus size={16} />{addOpen ? "收起表单" : "添加服务"}</button></SettingsTools>
      <details ref={adding} onToggle={event => setAddOpen(event.currentTarget.open)} className="qj-mcp-add">
        <summary>添加服务</summary>
        <McpAddServerSection cwd={cwd} servers={servers} pluginEnabled={pluginEnabled} onSave={async server => {
          const ok = await commit([...servers, server]);
          if (ok && adding.current) adding.current.open = false;
          return ok;
        }} />
      </details>
      {servers.length === 0 && !addOpen && <section className="qj-connection-list">
        <div className="qj-connection-heading"><h3>已添加的服务</h3></div>
        <div className="qj-connection-row"><span className="qj-service-symbol"><Server size={20} /></span>
          <div className="qj-connection-copy"><strong>还没有添加服务</strong>
            <small>可连接本地程序或远程地址。连接后，工具和状态会显示在这里。</small></div>
        </div>
      </section>}
      {servers.length > 0 && (
        <section className="qj-connection-list">
          <div className="qj-connection-heading">
            <h3>已添加的服务</h3>
            {activeCount > 1 && (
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
            const open = managedId === server.id;
            const failed = active && !status?.connected && Boolean(status?.error);
            const state = !active ? "已停用" : status?.connected ? "已连接" : failed ? "连接失败" : "待连接";
            return editingId === server.id ? (
              <McpAddServerSection key={server.id} initial={server} servers={servers} cwd={cwd}
                pluginEnabled={pluginEnabled} onSave={update} onCancel={() => setEditingId(null)} />
            ) : (
              <div key={server.id} className="qj-connection-row" data-mcp-server-id={server.id}>
                <span className="qj-service-symbol" data-transport={server.transport}>
                  {server.transport === "http" ? <Globe size={20} /> : <FolderClosed size={20} />}
                </span>
                <div className="qj-connection-copy">
                  <strong>{name}</strong>
                  <small>
                    {server.transport === "http" ? "远程服务" : "本地服务"}
                    {active && status?.connected && " · " + status.toolCount + " 个工具"}
                    {server.trustedReadOnly && " · 信任为只读"}
                    {active && status?.resources && " · 资源"}
                    {active && status?.prompts && " · 提示词"}
                  </small>
                  {failed && <small role="alert">{status?.error}</small>}
                </div>
                <div className="qj-mcp-status">
                  {failed ? (
                    <button type="button" className="qj-mcp-retry" aria-label={"重新连接 " + name}
                      disabled={mcpReconnecting || !!editingId} onClick={() => onReconnectMcp(server.id)}>
                      {mcpReconnecting ? "正在连接…" : "重新连接"}
                    </button>
                  ) : <span data-active={active && status?.connected === true}>{state}</span>}
                  <button type="button" className="secondary-button" aria-expanded={open}
                    aria-label={(open ? "收起 " : "管理 ") + name} disabled={!!editingId || addOpen}
                    onClick={() => manage(open ? null : server.id)}>{open ? "收起" : "管理"}</button>
                </div>
                {open && <div className="qj-mcp-controls" role="group" aria-label={name + " 服务操作"}>
                  <div className="qj-inline-actions">
                    <span>启用服务</span>
                    <FeatureSwitch label={"启用 MCP " + name} checked={server.enabled} disabled={!!editingId}
                      onChange={enabled => update({ ...server, enabled })} />
                  </div>
                  <button type="button" className="secondary-button" aria-label={"编辑 " + name}
                    disabled={!!editingId} onClick={() => setEditingId(server.id)}><Pencil size={14} />编辑</button>
                  {active && !failed && <button type="button" className="secondary-button" aria-label={"重新连接 " + name}
                    disabled={mcpReconnecting} onClick={() => onReconnectMcp(server.id)}>
                    <RefreshCw size={14} />重新连接
                  </button>}
                  <ConfirmRemoval name={name} disabled={!!editingId} showLabel
                    onRemove={() => commit(servers.filter(item => item.id !== server.id))} />
                </div>}
              </div>
            );
          })}
        </section>
      )}
      <section className="qj-mcp-rules">
        <h3>使用规则</h3>
        <FeatureToggle field="mcpConfirmTools" label="调用 MCP 工具前确认" checked={form.mcpConfirmTools}
          onChange={next => onSyncAppSetting("mcpConfirmTools", next)}>
          千机调用工具前先询问你。完全访问模式和信任的只读操作除外。
        </FeatureToggle>
      </section>
      {connected.length > 0 && <details className="qj-feature-more">
        <summary><ChevronDown size={15} />查看服务提供的资源和提示词</summary>
        <McpInspectorPanel connectedServers={connected} onNotify={onNotify} onCloseSettings={onCloseSettings} />
      </details>}
    </div>
  );
}
