import { useEffect, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginInfo, PluginMarketItem } from "@qianji/protocol";
import { clientSlotsRegistry } from "@qianji/client-slots";
import { Download, Plus, RefreshCw, Search, X } from "lucide-react";
import { describeError } from "../../lib/errors";
import { pluginClient } from "../../lib/pluginClient";
import { queryKeys } from "../../lib/queries";
import { useWorkbenchStore } from "../../store/workbenchStore";
import { iconAccentTone, PluginCategoryIcon, statusState } from "./pluginHelpers";
import { filterMarket, MARKET_ACTION_LABELS, marketAction, marketTargets, marketVersion } from "./pluginMarket";
import { PluginMarketDetail, type MarketActions, type MarketSelection } from "./PluginMarketDetail";

interface MarketProps extends MarketActions {
  botMode: boolean;
  plugins?: readonly PluginInfo[];
  clientErrors: Readonly<Record<string, string>>;
  onInstallOther: () => void;
  onDismiss?: () => void;
}

export function PluginMarketPanel({
  botMode, plugins, clientErrors, onInstallOther, onDismiss, ...actions
}: MarketProps) {
  const { cwd } = actions;
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [selected, select] = useState<MarketSelection | null>(null);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["plugin-market", cwd],
    queryFn: () => pluginClient.marketList(cwd),
    retry: false,
  });
  useEffect(() => pluginClient.onChanged(() => {
    void client.invalidateQueries({ queryKey: ["plugin-market", cwd] });
  }), [client, cwd]);
  useSyncExternalStore(clientSlotsRegistry.subscribe, clientSlotsRegistry.getVersion, clientSlotsRegistry.getVersion);

  const refresh = () => {
    void query.refetch();
    void client.invalidateQueries({ queryKey: queryKeys.plugins(cwd) });
  };
  const all = query.data ?? [];
  const categories = [...new Set(all.map(item => item.category))];
  const matching = filterMarket(all, category, search);
  const groups = [
    { name: "按需安装", items: matching.filter(item => item.kind === "market") },
    { name: "随千机提供", items: matching.filter(item => item.kind === "builtin") },
  ];
  const installed = new Map(plugins?.map(plugin => [plugin.id, plugin]));
  const current = selected && all.find(item => item.id === selected.item.id);
  const stale = !current || !selected || current.version !== selected.item.version ||
    marketAction(current, installed.get(current.id)) !== selected.action;
  const clear = () => {
    setSearch("");
    setCategory("");
  };
  const renderItem = (item: PluginMarketItem) => {
    const { id, name } = item;
    const plugin = installed.get(id);
    const clientError = clientErrors[id] || plugin?.clientError?.message;
    const action = marketAction(item, plugin);
    const detail = () => select({ item, plugin, action, clientError });
    const status = plugin && statusState(plugin, clientError);
    const open = !botMode && plugin?.status === "active" && plugin.scopes?.agent !== false && !clientError
      && action !== "blocked" && clientSlotsRegistry.getKeyedCandidates("workbench.panes", id).length > 0;
    const label = MARKET_ACTION_LABELS[action];
    const version = marketVersion(item);
    const summary = item.kind === "builtin" && item.capabilities.length
      ? item.capabilities.join("，") : item.description;
    return (
      <article key={id} data-market-id={id} className="plugin-market-item">
        <button type="button" className="plugin-market-intro" aria-label={`查看${name}详情`} onClick={detail}>
          <span className={`plugin-icon-tile tone-${iconAccentTone(id)}`} aria-hidden="true">
            <PluginCategoryIcon id={id} tier={item.kind === "builtin" ? "builtin" : "user"} />
          </span>
          <span className="plugin-market-copy">
            <span className="plugin-market-title">
              <strong>{name}</strong>
              <span>{version}</span>
            </span>
            <span className="plugin-market-description">{summary}</span>
          </span>
        </button>
        <div className="plugin-market-foot">
          <span className="plugin-market-meta">{item.author} · {marketTargets(item)}</span>
          {status && action !== "blocked" && (
            <span className={`plugin-status-line ${status.tone}`}>
              <span className="plugin-status-dot" aria-hidden="true" />
              {item.kind === "market" && status.tone === "is-active" ? "已安装" : status.label}
            </span>
          )}
          <span className="plugin-market-actions">
            {open && <button type="button" className="plugin-ghost-btn" aria-label={`打开 ${name}`}
              onClick={() => {
                onDismiss?.();
                useWorkbenchStore.getState().openTab(id);
              }}>打开</button>}
            <button type="button" aria-label={`${label} ${name}`}
              className={action === "manage" || action === "blocked" ? "plugin-ghost-btn" : "plugin-market-get"}
              onClick={action === "manage" ? () => actions.onManage(id) : detail}>
              {action === "install" && <Download size={13} aria-hidden="true" />}
              {label}
            </button>
          </span>
        </div>
      </article>
    );
  };

  return (
    <section className="plugin-market-catalog" aria-label="插件市场">
      <div className="plugin-market-toolbar">
        <label className="plugins-search-box">
          <Search size={15} aria-hidden="true" />
          <input aria-label="搜索插件市场" placeholder="搜索插件、功能或发布者" value={search}
            onChange={event => setSearch(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing && search) {
                event.stopPropagation();
                event.preventDefault();
                setSearch("");
              }
            }} />
          {search && <button type="button" aria-label="清空搜索" onClick={() => setSearch("")}><X size={13} /></button>}
        </label>
        <button type="button" className="secondary-button plugins-reload-icon-btn" aria-label="刷新市场" title="刷新市场"
          disabled={query.isFetching} onClick={refresh}><RefreshCw size={14} /></button>
        <button type="button" className="secondary-button" onClick={onInstallOther}>
          <Plus size={14} />从其他来源安装
        </button>
      </div>
      {categories.length > 0 && (
        <div className="plugin-market-categories" role="group" aria-label="市场分类">
          {["", ...categories].map(value => (
            <button type="button" key={value} aria-pressed={category === value} onClick={() => setCategory(value)}>
              {value || "全部"}
            </button>
          ))}
          <span role="status">{matching.length} 个插件</span>
        </div>
      )}
      {botMode && <p className="plugin-market-hint">仅支持 Agent 的插件需要切换到 Agent 工作台使用。</p>}
      {query.isPending ? <div role="status" className="plugins-empty">正在读取插件市场…</div>
        : query.isError ? (
          <div role="alert" className="plugin-inline-alert error">
            <span>无法读取插件市场。{describeError(query.error)}</span>
            <button type="button" className="plugin-ghost-btn" onClick={refresh}>重试</button>
          </div>
        ) : !matching.length ? (
          <div className="plugins-empty">
            {all.length ? "没有匹配的插件" : "当前版本暂无市场插件"}
            <button type="button" className="plugin-ghost-btn" onClick={all.length ? clear : refresh}>
              {all.length ? "清除筛选" : "刷新市场"}
            </button>
          </div>
        ) : groups.map(group => group.items.length > 0 && (
          <div key={group.name} className="plugin-market-section">
            <h2>{group.name}</h2>
            <div className="plugin-market-grid">{group.items.map(renderItem)}</div>
          </div>
        ))}
      {selected && <PluginMarketDetail {...actions} selection={selected} stale={stale}
        onResult={(result, label) => {
          actions.onResult(result, label);
          void query.refetch();
        }}
        close={() => select(null)} />}
    </section>
  );
}
