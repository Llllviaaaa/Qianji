import { useState } from "react";
import type { PluginMutationResult } from "@qianji/protocol";
import { ArrowLeft, ChevronDown, CloudDownload, ListFilter, RefreshCw, Search, X } from "lucide-react";
import { SettingsTools } from "../settings/SettingsTools";
import { pluginClient } from "../../lib/pluginClient";
import type { PluginFilter } from "./pluginHelpers";
import { PluginTrustNotice } from "./PluginTrustNotice";
import { useMarketDialog } from "./useMarketDialog";

export interface PluginsHeaderBarProps {
  cwd: string;
  busy: boolean;
  onSkills?: () => void;
  total?: number;
  search: string;
  onChangeSearch: (next: string) => void;
  filter: PluginFilter;
  onChangeFilter: (next: PluginFilter) => void;
  filterTabs: ReadonlyArray<{ id: PluginFilter; label: string; count: number }>;
  updatableCount: number;
  onRunTask: (task: { run: () => Promise<PluginMutationResult>; label: string }) => void;
}

export function PluginsHeaderBar({
  cwd,
  busy,
  onSkills,
  total,
  search,
  onChangeSearch,
  filter,
  onChangeFilter,
  filterTabs,
  updatableCount,
  onRunTask,
}: PluginsHeaderBarProps) {
  const [confirmBatch, setConfirmBatch] = useState(false);
  const directory = filter === "settings";
  return (
    <div className="plugins-header-stack">
      {directory && <SettingsTools>
        <div className="qj-plugin-directory-title">
          <button type="button" className="qj-settings-up" onClick={() => { onChangeSearch(""); onChangeFilter("all"); }}>
            <ArrowLeft size={14} />已安装插件
          </button>
          <h1>全部插件</h1>
        </div>
      </SettingsTools>}
      <div className="plugins-top-search-row">
        <div className="plugins-search-box">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label="搜索插件"
            placeholder={filter === "settings" ? "搜索名称或功能，例如「回退」" : "按名称或功能搜索插件"}
            value={search}
            onKeyDown={event => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing || !search) return;
              event.preventDefault();
              event.stopPropagation();
              onChangeSearch("");
            }}
            onChange={(event) => onChangeSearch(event.target.value)}
          />
          {search.trim() && total !== undefined && (
            <small role="status">匹配 {filterTabs.find(tab => tab.id === filter)?.count ?? 0}{filter === "settings" ? " 项" : "/" + total}</small>
          )}
          {search !== "" && (
            <button type="button" aria-label="清空搜索" onClick={() => onChangeSearch("")}>
              <X size={12} />
            </button>
          )}
        </div>

        {!directory && <div className="plugins-toolbar-right">
          <label className="qj-plugin-filter">
            <ListFilter size={15} />
            <span>{filter === "all" ? "全部状态" : filterTabs.find(item => item.id === filter)?.label}</span>
            <ChevronDown size={13} />
            <select aria-label="筛选插件" value={filter} onChange={event => {
              const next = filterTabs.find(item => item.id === event.target.value);
              if (next) onChangeFilter(next.id);
            }}>
              {filterTabs.map(item => <option key={item.id} value={item.id}>{item.label} ({item.count})</option>)}
            </select>
          </label>
        </div>}
      </div>
      {!directory && <details className="qj-plugin-utilities">
        <summary>插件管理工具</summary>
        <div className="plugins-toolbar-right">
          {onSkills && <button type="button" className="secondary-button" disabled={busy} onClick={onSkills}>
            技能管理
          </button>}
          {updatableCount > 0 && (
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              title="仅更新其他来源的插件，市场插件需逐个确认"
              onClick={() => setConfirmBatch(true)}
            >
              <CloudDownload size={13} />
              <span>批量更新</span>
            </button>
          )}
          <button
            type="button"
            className="secondary-button plugins-reload-icon-btn"
            disabled={busy}
            title="热重载全部插件"
            aria-label="热重载全部插件"
            onClick={() => onRunTask({
              run: () => pluginClient.reload({ workspace: cwd }),
              label: "已刷新插件列表，加载状态见下方。",
            })}
          >
            <RefreshCw size={13.5} />
          </button>
        </div>
      </details>}
      {confirmBatch && <BatchUpdateDialog busy={busy} close={() => setConfirmBatch(false)} run={() => {
        setConfirmBatch(false);
        onRunTask({ run: () => pluginClient.update({}), label: "已更新其他来源的插件。市场插件请在「更新管理」中逐个确认。" });
      }} />}
    </div>
  );
}

function BatchUpdateDialog({ close, run, busy }: { close: () => void; run: () => void; busy: boolean }) {
  const ref = useMarketDialog();
  return (
    <dialog ref={ref} className="plugin-market-detail" data-escape-layer="" aria-label="批量更新" onCancel={close}>
      <div className="plugin-market-sheet">
        <header><h2>批量更新其他来源的插件</h2></header>
        <div className="plugin-market-body">
          <p>将按原安装来源更新 Git、npm 和本地插件。市场插件请到「插件市场 → 更新管理」核对差异后逐个确认。</p>
        </div>
        <PluginTrustNotice />
        <footer>
          <button type="button" className="secondary-button" onClick={close}>取消</button>
          <button type="button" className="primary-button" disabled={busy} onClick={run}>信任并批量更新</button>
        </footer>
      </div>
    </dialog>
  );
}
