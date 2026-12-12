import { useId, useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { PluginInfo, PluginMarketItem, PluginMutationResult } from "@qianji/protocol";
import { ArrowUpRight, X } from "lucide-react";
import { describeError } from "../../lib/errors";
import { pluginClient } from "../../lib/pluginClient";
import type { AppSettings } from "../../types";
import { iconAccentTone, originLabel, PLUGIN_TO_APP_SETTING, PluginCategoryIcon, statusState } from "./pluginHelpers";
import { marketTargets, marketVersion, type MarketAction } from "./pluginMarket";
import { PluginTrustNotice } from "./PluginTrustNotice";

export interface MarketSelection {
  item: PluginMarketItem;
  action: MarketAction;
  plugin?: PluginInfo;
  clientError?: string;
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
  const dialog = useRef<HTMLDialogElement>(null);
  const [sourceError, setSourceError] = useState("");
  const write = action === "blocked" || action === "manage" ? null : action;
  const change = useMutation({
    mutationFn: async (operation: NonNullable<typeof write>) => {
      if (operation !== "enable") return pluginClient.marketInstall({ id, version, workspace: cwd });
      const result = await pluginClient.enable({ id });
      const setting = PLUGIN_TO_APP_SETTING[id];
      if (setting && plugin?.tier === "builtin" && result.plugin?.enabled) {
        onSyncAppSetting(setting, true as AppSettings[typeof setting]);
      }
      return result;
    },
    onSuccess: (result, operation) => {
      onResult(result, `${completed[operation]}「${item.name}」 v${version}。`);
      close();
    },
  });
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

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
          <span className={`plugin-icon-tile tone-${iconAccentTone(id)}`} aria-hidden="true">
            <PluginCategoryIcon id={id} tier={item.kind === "builtin" ? "builtin" : "user"} />
          </span>
          <div>
            <h2 id={title}>{item.name}</h2>
            <span>{item.category} · {marketTargets(item)}</span>
          </div>
          <button type="button" className="icon-button" aria-label="关闭插件详情" disabled={busy} onClick={close}>
            <X size={17} />
          </button>
        </header>
        <div className="plugin-market-body">
          <p>{item.description}</p>
          {item.capabilities.length > 0 && <ul>
            {item.capabilities.map(capability => <li key={capability}>{capability}</li>)}
          </ul>}
          <dl>
            <dt>市场版本</dt><dd>{marketVersion(item)}</dd>
            <dt>发布者</dt><dd>{item.author}</dd>
            <dt>插件标识</dt><dd>{id}</dd>
            <dt>兼容性</dt><dd>{item.compatibility}</dd>
            <dt>来源</dt>
            <dd>
              {item.kind === "builtin" ? "千机内置，随应用更新" : "千机随附安装包，按需安装"}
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
          {problem && <p role="alert">{problem}</p>}
          {action === "blocked" && <p role="alert">{item.reason || "插件来源或安装状态与目录不一致。请刷新或在插件管理中检查同名插件。"}</p>}
          {write && <PluginTrustNotice />}
          {write === "install" && <p>首次安装会自动启用。{item.targets.length === 1 && `${marketTargets(item)} 可用。`}</p>}
          {write === "update" && <p>更新会保留现有启用状态和适用范围。</p>}
          {change.isError && <p role="alert">{describeError(change.error)}</p>}
          {stale && !busy && <p role="alert">插件信息有变化，请关闭详情后重新查看。</p>}
        </div>
        <footer>
          {plugin && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => onManage(id)}>管理插件</button>}
          <button type="button" className="secondary-button" disabled={busy} onClick={close}>
            {write ? "取消" : "关闭"}
          </button>
          {write && <button type="button" className="primary-button" disabled={busy || stale}
            onClick={() => change.mutate(write)}>
            {busy ? "正在处理…" : confirmLabels[write]}
          </button>}
        </footer>
      </div>
    </dialog>
  );
}
