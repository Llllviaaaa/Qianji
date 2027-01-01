import { useEffect, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginInfo, PluginMarketItem } from "@qianji/protocol";
import { clientSlotsRegistry } from "@qianji/client-slots";
import { ArrowDownToLine, ChevronDown, Compass, Globe2, ListFilter, MoreHorizontal, Heart, PackageCheck, Palette, Plus, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { describeError } from "../../lib/errors";
import { pluginClient } from "../../lib/pluginClient";
import { clearMarketDetailRequest, type MarketDetailRequest } from "../../lib/pluginMarketNavigation";
import { queryKeys } from "../../lib/queries";
import { STORAGE_KEYS } from "../../lib/storageKeys";
import { useSyncOnChange } from "../../hooks/useSyncOnChange";
import { favoriteKey, initialMarketView, marketAction, marketGroups, marketKey, sameListing, type MarketView } from "./pluginMarket";
import { PluginMarketDetail, type MarketActions, type MarketSelection } from "./PluginMarketDetail";
import { PluginMarketCard } from "./PluginMarketCard";
import { PluginMarketSources } from "./PluginMarketSources";
import { PluginMarketSearch } from "./PluginMarketSearch";

interface MarketProps extends MarketActions {
  botMode: boolean;
  plugins?: readonly PluginInfo[];
  clientErrors: Readonly<Record<string, string>>;
  onInstallOther: () => void;
  onDismiss?: () => void;
  view: MarketView;
  setView: (next: MarketView) => void;
  request: MarketDetailRequest | null;
}

const pages = [
  ["discover", "发现", Compass], ["themes", "主题", Palette], ["saved", "收藏", Heart],
  ["installed", "已安装", PackageCheck], ["updates", "更新管理", ArrowDownToLine],
] as const;

function readSaved(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.marketFavorites) ?? "[]");
    return Array.isArray(value) ? value.filter(id => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function PluginMarketPanel({
  botMode, plugins, clientErrors, onInstallOther, onDismiss, view, setView, request, ...actions
}: MarketProps) {
  const { cwd } = actions;
  const { page, category, search, sort } = view;
  const [options, showOptions] = useState(false);
  const [saved, setSaved] = useState(readSaved);
  const [notice, setNotice] = useState("");
  const [selected, select] = useState<MarketSelection | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [intent, setIntent] = useState<"search" | "recommend" | null>(null);
  const client = useQueryClient();
  const key = ["plugin-market", cwd] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => pluginClient.marketCatalog(cwd),
    retry: false,
    staleTime: 0,
  });
  const refresh = useQuery({
    queryKey: ["refresh-market", cwd],
    queryFn: () => pluginClient.marketCatalog(cwd, true),
    enabled: false,
    retry: false,
  });
  useEffect(() => pluginClient.onChanged(() => {
    void client.invalidateQueries({ queryKey: ["plugin-market", cwd] });
  }), [client, cwd]);
  useSyncExternalStore(clientSlotsRegistry.subscribe, clientSlotsRegistry.getVersion, clientSlotsRegistry.getVersion);

  const reload = async () => {
    const result = await refresh.refetch();
    if (result.isSuccess) client.setQueryData(key, result.data);
    void client.invalidateQueries({ queryKey: queryKeys.plugins(cwd) });
  };
  const busy = query.isFetching || refresh.isFetching;
  const all = query.data?.items ?? [];
  const active = query.data?.activeSourceId;
  const sources = query.data?.sources ?? [];
  const sourceName = active === "all" ? "全部来源" : active === "local" ? "仅本地" :
    sources.find(source => source.id === active)?.name ?? "市场来源";
  const failed = sources.filter(s => s.status === "error" || s.status === "cached");
  const installed = new Map(plugins?.map(plugin => [plugin.id, plugin]));
  function selection(item: PluginMarketItem): MarketSelection {
    const plugin = installed.get(item.id);
    return {
      item, plugin, action: marketAction(item, plugin),
      clientError: clientErrors[item.id] || plugin?.clientError?.message,
    };
  }
  const current = selected && all.find(item => sameListing(item, selected.item));
  const stale = !current || !selected || marketAction(current, installed.get(current.id)) !== selected.action;
  const ready = !busy && Boolean(plugins && query.data);
  useSyncOnChange([request?.nonce, ready], () => {
    if (!request || !ready) return;
    const found = all.find(item => item.id === request.id && item.sourceId === request.sourceId &&
      item.version === request.version && item.revision === request.revision);
    if (found) select(selection(found));
    else setNotice("这个插件的版本或来源已变化，请重新搜索并核对。");
  });
  useEffect(() => {
    if (request && ready) clearMarketDetailRequest(request.nonce);
  }, [request, ready]);

  const toggle = (item: PluginMarketItem) => {
    const id = favoriteKey(item);
    const next = saved.includes(id) ? saved.filter(entry => entry !== id) : [...saved, id];
    setSaved(next);
    try { localStorage.setItem(STORAGE_KEYS.marketFavorites, JSON.stringify(next)); }
    catch { setNotice("当前环境无法保存收藏，关闭页面后会丢失。"); }
  };
  const updates = all.filter(item => marketAction(item, installed.get(item.id)) === "update");
  const lists = {
    discover: all,
    themes: all.filter(item => item.kind === "theme"),
    saved: all.filter(item => saved.includes(favoriteKey(item))),
    installed: all.filter(item => item.kind !== "builtin" && installed.has(item.id) &&
      (item.status === "installed" || item.status === "update" || installed.get(item.id)?.origin?.channel === "market")),
    updates,
  };
  const visible = lists[page];
  const categories = [...new Set(all.filter(item => item.kind !== "theme").map(item => item.category))];
  const groups = marketGroups(visible, view);
  const filtering = Boolean(search.trim() || category);
  const switchView = (changes: Partial<MarketView>) => {
    setView({ ...view, ...changes });
    setIntent(null);
  };
  const go = (value: MarketView["page"]) => switchView({ ...initialMarketView, page: value });
  const empty = {
    discover: "当前来源暂无可用插件",
    themes: "当前来源暂无主题",
    saved: saved.length ? "当前来源没有已收藏的插件" : "点击插件名称旁的心形图标，就能在这里找到它。",
    installed: "当前来源还没有安装过的市场插件",
    updates: failed.length || active === "local" ? "暂未发现更新，部分在线目录未检查" : "当前来源没有可用更新",
  };
  return (
    <section className="plugin-market-catalog" data-market={page} aria-label="插件市场">
      {options && <div className="market-top">
        <nav className="market-pages" aria-label="浏览市场">
          {pages.map(([id, name, Icon]) => <button type="button" key={id}
            aria-pressed={page === id} onClick={() => go(id)}>
            <Icon size={15} />{name}{id === "updates" && updates.length > 0 && <b>{updates.length}</b>}
          </button>)}
        </nav>
        <div className="market-tools">
          <button type="button" aria-label="管理市场来源" title={"管理市场来源 · " + sourceName}
            disabled={!query.data || busy} onClick={() => setSourcesOpen(true)}><Globe2 size={15} />
            <span>{sourceName}</span>
          </button>
          <button type="button" aria-label="刷新市场" title="刷新市场" disabled={busy}
            onClick={() => void reload()}><RefreshCw size={15} /></button>
          <button type="button" aria-label="从其他来源安装" title="从本地、Git 或 npm 安装" onClick={onInstallOther}>
            <Plus size={16} />手动安装
          </button>
        </div>
        {page === "discover" && !filtering && <select aria-label="市场排序" value={sort}
          onChange={e => switchView({ sort: e.target.value as MarketView["sort"] })}>
          <option value="featured">精选推荐</option>
          <option value="latest">最近上架</option>
          {all.some(item => item.downloadCount !== undefined) && <option value="popular">热门插件</option>}
        </select>}
      </div>}
      <div className="plugin-market-toolbar">
        <label className="plugins-search-box">
          <Search size={17} aria-hidden="true" />
          <input aria-label="搜索插件市场" placeholder="搜索插件市场"
            value={search} onChange={event => switchView({ search: event.target.value })}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && (search || intent)) {
                event.stopPropagation();
                event.preventDefault();
                switchView({ search: "" });
              }
            }} />
          {search && <button type="button" aria-label="清空搜索" onClick={() => switchView({ search: "" })}><X size={13} /></button>}
          <button type="button" className="market-ai-button" aria-pressed={intent !== null}
            title={search.trim() ? "AI 找插件" : "为我推荐"} aria-label={search.trim() ? "AI 找插件" : "为我推荐"}
            disabled={!all.length} onClick={() => setIntent(intent ? null : search.trim() ? "search" : "recommend")}>
            <Sparkles size={15} />
          </button>
          <button type="button" aria-label="更多市场操作" aria-expanded={options} title="主题、收藏、更新管理与市场来源"
            className="qj-market-options" onClick={() => showOptions(!options)}>
            <MoreHorizontal size={17} />
            {updates.length > 0 && <i />}
          </button>
        </label>
        <label className="qj-plugin-filter">
          <ListFilter size={15} /><span>{page === "discover" ? category || "所有分类" : pages.find(p => p[0] === page)?.[1]}</span><ChevronDown size={13} />
          <select aria-label="市场分类" value={page === "discover" ? category : ":" + page} onChange={event => {
            const option = event.currentTarget.value;
            const dest = pages.find(item => ":" + item[0] === option);
            if (dest) go(dest[0]);
            else switchView({ page: "discover", category: option });
          }}>
            <option value="">所有分类</option>
            {categories.map(value => <option key={value} value={value}>{value}</option>)}
            <optgroup label="我的市场">
              {pages.slice(1).map(([id, name]) => <option key={id} value={":" + id}>{name}</option>)}
            </optgroup>
          </select>
        </label>
      </div>
      {intent && <PluginMarketSearch cwd={cwd} items={all} query={search} intent={intent}
        favorites={all.filter(i => saved.includes(favoriteKey(i))).map(i => i.id)}
        onSelect={item => select(selection(item))} onClose={() => setIntent(null)} />}
      {botMode && <p className="plugin-market-hint">仅支持 Agent 的插件需要切换到 Agent 工作台使用。</p>}
      {notice && <div className="market-message" role="status">{notice}
        <button type="button" className="icon-button" aria-label="关闭市场提示" onClick={() => setNotice("")}><X size={14} /></button>
      </div>}
      {failed.length > 0 && <div className="market-message" role="status">
        <span>{failed.map(s => s.name + (s.status === "cached" ? "暂不可用，正显示缓存" : "连接失败")).join(" · ")}</span>
        <button type="button" className="plugin-ghost-btn" disabled={busy} onClick={() => void reload()}>重试</button>
      </div>}
      {query.isError || refresh.isError ? (
        <div role="alert" className="plugin-inline-alert error">
          <span>无法读取插件市场。{describeError(refresh.error ?? query.error)}</span>
          <button type="button" className="plugin-ghost-btn" disabled={busy} onClick={() => void reload()}>重试</button>
        </div>
      ) : null}
      {query.isPending ? <div role="status" className="plugins-empty">正在读取插件市场…</div>
        : !query.data ? null : !groups.some(group => group.items.length) ? (
          <div className="plugins-empty">
            <span>{filtering ? "没有匹配的插件" : empty[page]}</span>
            <button type="button" className="plugin-ghost-btn" onClick={() => filtering ? go(page) :
              page === "updates" ? void reload() : page === "discover" ? setSourcesOpen(true) : go("discover")}>
              {filtering ? "清除筛选" : page === "updates" ? "检查更新" : page === "discover" ? "切换来源" : "浏览插件"}
            </button>
          </div>
        ) : groups.map(group => <div key={group.title} className="plugin-market-section">
          {group.title && <h2 className="qj-market-group-label">{group.title}</h2>}
          <div className="plugin-market-grid">
            {group.items.map(item => <PluginMarketCard key={marketKey(item)} selection={selection(item)}
              saved={saved.includes(favoriteKey(item))} toggle={() => toggle(item)}
              detail={inspectUpdate => select({ ...selection(item), inspectUpdate })} manage={() => actions.onManage(item.id)}
              botMode={botMode} onDismiss={onDismiss} />)}
          </div>
        </div>)}
      {selected && <PluginMarketDetail key={marketKey(selected.item)} {...actions} selection={selected} stale={stale}
        onResult={(result, label) => {
          actions.onResult(result, label);
          void query.refetch();
        }} close={() => select(null)} />}
      {sourcesOpen && query.data && <PluginMarketSources cwd={cwd} catalog={query.data}
        onChange={data => { client.setQueryData(key, data); go("discover"); }}
        close={() => setSourcesOpen(false)} />}
    </section>
  );
}
