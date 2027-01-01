import { useState } from "react";
import { Download, Heart, MoonStar, Palette, Table2 } from "lucide-react";
import { clientSlotsRegistry } from "@qianji/client-slots";
import type { PluginMarketItem } from "@qianji/protocol";
import { useWorkbenchStore } from "../../store/workbenchStore";
import { PluginCategoryIcon, iconAccentTone, statusState } from "./pluginHelpers";
import { MARKET_ACTION_LABELS, marketTargets, marketVersion } from "./pluginMarket";
import type { MarketSelection } from "./PluginMarketDetail";

export function MarketIcon({ item }: { item: PluginMarketItem }) {
  const { id, kind } = item;
  const theme = kind === "theme";
  const tone = theme ? (id === "theme-night-harbor" ? "indigo" : "teal") :
    id === "markdown-table" ? "emerald" : iconAccentTone(id);
  return <span className={"plugin-icon-tile tone-" + tone} aria-hidden="true">
    {theme ? id === "theme-night-harbor" ? <MoonStar size={20} /> : <Palette size={20} />
      : id === "markdown-table" ? <Table2 size={20} />
      : <PluginCategoryIcon id={id} tier={kind === "builtin" ? "builtin" : "user"} />}
  </span>;
}

export function MarketScreenshot({ url, name }: { url: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !url.startsWith("https://")) return null;
  return <img className="market-preview-image" loading="lazy" referrerPolicy="no-referrer"
    alt={name + "界面预览"} src={url} onError={() => setFailed(true)} />;
}

interface CardProps {
  selection: MarketSelection;
  saved: boolean;
  toggle: () => void;
  detail: (inspectUpdate?: boolean) => void;
  manage: () => void;
  botMode: boolean;
  onDismiss?: () => void;
}

export function PluginMarketCard({ selection, saved, toggle, detail, manage, botMode, onDismiss }: CardProps) {
  const { item, action, clientError, plugin } = selection;
  const { id, name } = item;
  const builtin = item.kind === "builtin";
  const label = MARKET_ACTION_LABELS[action];
  const summary = builtin && item.capabilities.length ? item.capabilities.join("，") : item.description;
  const status = plugin && statusState(plugin, clientError);
  const pane = !botMode && plugin?.status === "active" && plugin.scopes?.agent !== false &&
    !clientError && action !== "blocked" && clientSlotsRegistry.getEntries("workbench.panes")
      .find(entry => entry.pluginId === id && entry.keys?.length)?.keys?.[0];
  const preview = item.screenshots?.[0];
  return (
    <article data-market-id={id} className={"plugin-market-item" + (builtin ? " is-builtin" : "")}>
      <button type="button" className="plugin-market-intro" aria-label={"查看" + name + "详情"} onClick={() => detail()}>
        {preview && <span className="market-preview-frame">
          <MarketScreenshot key={preview} url={preview} name={name} />
        </span>}
        <span className="market-card-head">
          <MarketIcon item={item} />
          <span className="plugin-market-copy">
            <strong>{name}</strong>
            <span>{item.author} · {marketVersion(item)}</span>
          </span>
        </span>
        <span className="plugin-market-description">{summary}</span>
        <span className="qj-market-more" aria-hidden="true">查看详情</span>
      </button>
      <button type="button" className="market-save" aria-label={(saved ? "取消收藏 " : "收藏 ") + name}
        aria-pressed={saved} onClick={toggle} title={saved ? "取消收藏" : "收藏"}>
        <Heart size={16} fill={saved ? "currentColor" : "none"} />
      </button>
      <div className="plugin-market-foot">
        {status && action !== "blocked" ? <span className={"plugin-status-line " + status.tone}>
          <span className="plugin-status-dot" aria-hidden="true" />
          {!builtin && status.tone === "is-active" ? item.kind === "theme" ? "使用中" : "已安装" : status.label}
        </span> : <span className="plugin-market-meta">{marketTargets(item)}</span>}
        {item.downloadCount !== undefined && <span className="plugin-market-meta">
          <Download size={12} /> {item.downloadCount.toLocaleString("zh-CN")} 次
        </span>}
        <span className="plugin-market-actions">
          {pane && <button type="button" className="plugin-ghost-btn" aria-label={"打开 " + name}
            onClick={() => {
              onDismiss?.();
              useWorkbenchStore.getState().openTab(pane);
            }}>打开</button>}
          <button type="button" aria-label={label + " " + name}
            className={action === "manage" || action === "blocked" ? "plugin-ghost-btn" : "plugin-market-get"}
            onClick={action === "manage" ? manage : () => detail(action === "update")}>
            {label}
          </button>
        </span>
      </div>
    </article>
  );
}
