import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { PluginInfo, PluginMarketItem, PluginMutationResult } from "@qianji/protocol";
import { ArrowUpRight, X } from "lucide-react";
import { describeError } from "../../lib/errors";
import { useMarketDialog } from "./useMarketDialog";
import { PluginSlotDetails } from "./PluginSlotDetails";
import { pluginClient } from "../../lib/pluginClient";
import type { AppSettings } from "../../types";
import { MarketIcon, MarketScreenshot } from "./PluginMarketCard";
import { originLabel, statusState } from "./pluginHelpers";
import { applySwitchPlan, switchParams, SwitchPreview } from "./PluginSwitch";
import { marketTargets, marketVersion, type MarketAction } from "./pluginMarket";
import { PluginTrustNotice } from "./PluginTrustNotice";
import { MarketUpdateComparison } from "./MarketUpdateComparison";

export interface MarketSelection {
  item: PluginMarketItem;
  action: MarketAction;
  plugin?: PluginInfo;
  clientError?: string;
  inspectUpdate?: boolean;
}

export interface MarketActions {
  cwd: string;
  onManage: (id: string) => void;
  onResult: (result: PluginMutationResult, label: string) => void;
  onSyncAppSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

const confirmLabels = { install: "信任并安装", update: "信任并更新", enable: "信任并启用" };
const completed = { install: "已安装", update: "已更新", enable: "已启用" };

export function PluginMarketDetail({
  selection, stale, cwd, onManage, onResult, onSyncAppSetting, close,
}: MarketActions & { selection: MarketSelection; stale: boolean; close: () => void }) {
  const { item, action, plugin, clientError } = selection;
  const { id, version } = item;
  const title = useId();
  const dialog = useMarketDialog();
  const [preview, setPreview] = useState("");
  const [sourceError, setSourceError] = useState("");
  const write = action === "blocked" || action === "manage" ? null : action;
  const params = { id, version, workspace: cwd, sourceId: item.sourceId, revision: item.revision };
  const comparison = useQuery({
    queryKey: ["market-update-preview", params, item.installedVersion],
    queryFn: () => pluginClient.marketUpdatePreview(params),
    // Only the user's Update button requests remote manifests. Opening a suggestion or a detail link cannot.
    enabled: write === "update" && !!selection.inspectUpdate && !stale,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const approval = !comparison.isFetching && comparison.isSuccess ? comparison.data : undefined;
  const request = switchParams(id, true, plugin);
  const switching = useQuery({
    queryKey: ["market-enable-preview", request, plugin?.version, plugin?.tier],
    queryFn: () => pluginClient.planSwitch(request),
    enabled: write === "enable" && !stale,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const plan = !switching.isFetching && switching.isSuccess ? switching.data : undefined;
  const change = useMutation({
    mutationFn: async (operation: NonNullable<typeof write>) => {
      if (operation === "update") {
        if (!approval || stale) throw new Error("请重新核对更新差异。");
        return pluginClient.marketInstall({ ...params, updateKey: approval.key });
      }
      if (operation === "install") return pluginClient.marketInstall(params);
      if (!plan || stale) throw new Error("请重新检查插件依赖。");
      return applySwitchPlan(request, plan, onSyncAppSetting);
    },
    onSuccess: (result, operation) => {
      onResult(result, `${completed[operation]}「${item.name}」 v${version}。`);
      close();
    },
  });

  const busy = change.isPending;
  const problem = clientError || plugin?.error || plugin?.clientError?.message;
  const source = plugin && (originLabel(plugin)
    ?? (plugin.tier === "builtin" ? "千机内置" : plugin.tier === "workspace" ? "工作区" : "用户目录"));
  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      className="plugin-market-detail"
      data-escape-layer=""
      onCancel={event => {
        event.preventDefault();
        if (!busy) close();
      }}
      onClick={event => { if (event.target === event.currentTarget && !busy) close(); }}
    >
      <div className="plugin-market-sheet">
        <header>
          <MarketIcon item={item} />
          <div>
            <h2 id={title}>{item.name}</h2>
            <span>{item.category} · {marketTargets(item)}</span>
          </div>
          <button type="button" className="icon-button" aria-label="关闭插件详情" disabled={busy} onClick={close}>
            <X size={17} />
          </button>
        </header>
        <div className="plugin-market-body">
          {write === "enable" && (plan ? <SwitchPreview plan={plan} />
            : switching.isError ? <p role="alert">无法检查依赖。{describeError(switching.error)}</p>
              : <p role="status">正在检查插件依赖…</p>)}
          {write === "update" && (approval
            ? <MarketUpdateComparison preview={approval} />
            : comparison.isFetching ? <p role="status">正在读取新版清单，尚未安装或运行新版代码…</p>
              : <div>
                {comparison.isError && <p role="alert">无法核对新版清单，已暂停更新。{describeError(comparison.error)}</p>}
                <button type="button" className="secondary-button" disabled={stale || busy}
                  onClick={() => void comparison.refetch()}>查看更新差异</button>
              </div>)}
          <div className={item.kind === "theme" ? "market-summary theme" : "market-summary"}>
            {item.screenshots?.length ? <div className="market-gallery">
              {item.screenshots.map((url, index) => <button key={url} type="button"
                aria-label={"放大预览图 " + (index + 1)} onClick={() => setPreview(url)}>
                <MarketScreenshot url={url} name={item.name} />
              </button>)}
            </div> : null}
            <div className="market-overview">
              <p>{item.description}</p>
              {item.usage && <div><strong>怎么用</strong><p>{item.usage}</p></div>}
              {item.capabilities.length > 0 && <ul>
                {item.capabilities.map(capability => <li key={capability}>{capability}</li>)}
              </ul>}
            </div>
          </div>
          <dl>
            <dt>市场版本</dt><dd>{marketVersion(item)}</dd>
            {item.changelog && <><dt>版本说明</dt><dd>{item.changelog}</dd></>}
            {item.publishedAt && <><dt>发布日期</dt><dd>{item.publishedAt.slice(0, 10)}</dd></>}
            {item.downloadCount !== undefined && <><dt>下载次数</dt><dd>{item.downloadCount.toLocaleString("zh-CN")}</dd></>}
            <dt>发布者</dt><dd>{item.author}</dd>
            <dt>插件标识</dt><dd>{id}</dd>
            <dt>兼容性</dt><dd>{item.compatibility}</dd>
            <dt>来源</dt>
            <dd>
              {item.sourceId ? (item.sourceId === "official" ? "千机官方目录" : "自定义目录 · " + item.sourceName)
                : item.kind === "builtin" ? "千机内置，随应用更新" : "千机随附安装包，按需安装"}
              {item.source && <details className="market-artifact"><summary>查看安装来源</summary>
                {item.source.type === "bundle" ? <>{item.source.url}<br />SHA-256 · {item.source.sha256}</>
                  : item.source.type === "github" ? "GitHub · " + item.source.repository + "/" +
                    (item.source.path ?? "") + " @ " + item.source.commit
                  : "npm · " + item.source.package + "@" + item.version}
              </details>}
              {item.sourceUrl.startsWith("https://") && (
                <button type="button" className="plugin-market-url" onClick={() => {
                  setSourceError("");
                  void openUrl(item.sourceUrl).catch(error => setSourceError(describeError(error)));
                }}>
                  <span>{item.sourceUrl}</span><ArrowUpRight size={14} />
                </button>
              )}
              {sourceError && <span role="alert">{sourceError}</span>}
            </dd>
            {plugin && <><dt>本机安装</dt><dd>
              {source} · v{item.installedVersion ?? plugin.version} · {statusState(plugin, clientError).label}
            </dd></>}
          </dl>
          {plugin && <PluginSlotDetails plugin={plugin} />}
          {problem && <p role="alert">{problem}</p>}
          {action === "blocked" && <p role="alert">{item.reason || "插件来源或安装状态与目录不一致。请刷新或在插件管理中检查同名插件。"}</p>}
          {write && item.kind === "theme" && write !== "update" &&
            <p>启用后会切换到这款主题。可在「插件管理」里停用它，恢复默认外观。</p>}
          {write === "install" && <p>首次安装会自动启用。{item.targets.length === 1 && `${marketTargets(item)} 可用。`}</p>}
        </div>
        {change.isError && <p className="market-action-error" role="alert">{describeError(change.error)}</p>}
        {stale && !busy && <p className="market-action-error" role="alert">插件信息有变化，请关闭详情后重新查看。</p>}
        {write && <PluginTrustNotice />}
        <footer>
          {plugin && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => onManage(id)}>管理插件</button>}
          <button type="button" className="secondary-button" disabled={busy} onClick={close}>
            {write ? "取消" : "关闭"}
          </button>
          {write && <button type="button" className="primary-button"
            disabled={busy || stale || (write === "update" && !approval) || (write === "enable" && (!plan || !!plan.blockers.length))}
            onClick={() => change.mutate(write)}>
            {busy ? "正在处理…" : confirmLabels[write]}
          </button>}
        </footer>
      </div>
      {preview && <ScreenshotDialog url={preview} name={item.name} close={() => setPreview("")} />}
    </dialog>
  );
}

function ScreenshotDialog({ url, name, close }: { url: string; name: string; close: () => void }) {
  const ref = useMarketDialog();
  return <dialog className="market-lightbox" ref={ref} aria-label={name + "大图"} data-escape-layer=""
    onClick={close} onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}>
    <button type="button" className="icon-button" aria-label="关闭大图"><X size={18} /></button>
    <MarketScreenshot url={url} name={name} />
  </dialog>;
}
