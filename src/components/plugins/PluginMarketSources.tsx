import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowUpRight, Check, Globe2, Plus, Trash2, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { PluginMarketListResult } from "@qianji/protocol";
import { describeError } from "../../lib/errors";
import { useMarketDialog } from "./useMarketDialog";
import { pluginClient } from "../../lib/pluginClient";

interface SourceProps {
  cwd: string;
  catalog: PluginMarketListResult;
  close: () => void;
  onChange: (data: PluginMarketListResult) => void;
}

const contributeUrl = "https://github.com/Llllviaaaa/Qianji-Plugins/blob/main/CONTRIBUTING.md";

export function PluginMarketSources({ cwd, catalog, close, onChange }: SourceProps) {
  const dialog = useMarketDialog();
  const [url, setUrl] = useState("");
  const [remove, setRemove] = useState("");
  const [error, setError] = useState("");
  const change = useMutation({
    mutationFn: (request: { type: "select" | "remove" | "add"; value: string }) => {
      if (request.type === "select") return pluginClient.marketSelectSource(request.value, cwd);
      if (request.type === "remove") return pluginClient.marketRemoveSource(request.value, cwd);
      return pluginClient.marketAddSource(request.value, cwd);
    },
    onSuccess(data, request) {
      onChange(data);
      setRemove("");
      if (request.type === "add") setUrl("");
      if (request.type === "select") close();
    },
  });
  const busy = change.isPending;
  const selectSource = (id: string, name: string, hint: string) => {
    const active = catalog.activeSourceId === id;
    return <button type="button" className="market-source-choice" aria-pressed={active} disabled={busy}
      onClick={() => active ? close() : change.mutate({ type: "select", value: id })}>
      <span><strong>{name}</strong><small>{hint}</small></span>{active && <Check size={17} />}
    </button>;
  };
  return <dialog className="plugin-market-detail" ref={dialog} aria-label="管理市场来源" data-escape-layer=""
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <div className="plugin-market-sheet">
      <header>
        <Globe2 size={18} /><h2>市场来源</h2>
        <button type="button" className="icon-button" aria-label="关闭市场来源" disabled={busy} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="plugin-market-body">
        <div className="market-source-list">
          {selectSource("all", "全部来源", "合并在线目录与随千机提供的插件")}
          {selectSource("local", "仅本地", "浏览随附插件与本机安装记录，不请求在线目录")}
          {catalog.sources.map(source => <div className="market-source-entry" key={source.id}>
            {selectSource(source.id, (source.official ? "官方 · " : "自定义 · ") + source.name,
              source.url + (source.status === "idle" ? "" : " · " + source.count + " 项") +
                (source.error ? " · " + source.error : ""))}
            {!source.official && (source.id === remove ? <>
              <button className="plugin-ghost-btn" disabled={busy} onClick={() => setRemove("")}>取消</button>
              <button className="plugin-ghost-btn" disabled={busy}
                onClick={() => change.mutate({ type: "remove", value: source.id })}>确认移除</button>
            </> : <button type="button" className="icon-button" aria-label={"移除 " + source.name} disabled={busy}
              onClick={() => setRemove(source.id)}><Trash2 size={15} /></button>)}
          </div>)}
        </div>
        <form className="market-add-source" onSubmit={event => {
          event.preventDefault();
          if (!busy && url.trim()) change.mutate({ type: "add", value: url.trim() });
        }}>
          <input aria-label="目录地址" type="url" required placeholder="https://example.org/index.json"
            disabled={busy} value={url} onChange={event => setUrl(event.target.value)} />
          <button type="submit" className="secondary-button" disabled={busy || !url.trim()}>
            <Plus size={14} />添加来源
          </button>
        </form>
        <p className="plugin-market-hint">仅添加你信任的公开 HTTPS 目录。添加后会读取目录和预览图，安装前仍需确认。移除来源会停止从它获取更新，已装插件会保留。</p>
        {busy && <span role="status">正在读取目录…</span>}
        {change.isError && <p role="alert">{describeError(change.error)}</p>}
        <button type="button" className="plugin-market-url"
          onClick={() => void openUrl(contributeUrl).catch(e => setError(describeError(e)))}>
          开发者投稿指南 <ArrowUpRight size={14} />
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  </dialog>;
}
