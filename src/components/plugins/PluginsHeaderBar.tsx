import { LayoutGroup, motion } from "motion/react";
import { useState } from "react";
import type { PluginInstallChannel, PluginMutationResult } from "@qianji/protocol";
import { CloudDownload, Plus, RefreshCw, Search, X } from "lucide-react";
import { pluginClient } from "../../lib/pluginClient";
import { PILL_SPRING, type PluginFilter } from "./pluginHelpers";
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
  onOpenInstall: (channel: PluginInstallChannel) => void;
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
  onOpenInstall,
  onRunTask,
}: PluginsHeaderBarProps) {
  const [confirmBatch, setConfirmBatch] = useState(false);
  return (
    <div className="plugins-header-stack">
      <div className="plugins-top-search-row">
        <div className="plugins-search-box">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label="搜索插件"
            placeholder="搜索插件…"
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
            <small role="status">匹配 {filterTabs.find(tab => tab.id === filter)?.count ?? 0}/{total}</small>
          )}
          {search !== "" && (
            <button type="button" aria-label="清空搜索" onClick={() => onChangeSearch("")}>
              <X size={12} />
            </button>
          )}
        </div>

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
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => onOpenInstall("local")}
          >
            <Plus size={14} />
            <span>安装插件</span>
          </button>
        </div>
      </div>

      <LayoutGroup id="plugins-filter-bar">
        <div className="settings-segmented plugins-full-segmented" role="tablist" aria-label="插件分类筛选">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? "active" : ""}
                onClick={() => onChangeFilter(tab.id)}
              >
                {active && (
                  <motion.span
                    layoutId="plugins-filter-pill"
                    className="settings-segmented-thumb"
                    transition={PILL_SPRING}
                  />
                )}
                <span>{tab.label}</span>
                <small className="plugins-tab-count">{tab.count}</small>
              </button>
            );
          })}
        </div>
      </LayoutGroup>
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
