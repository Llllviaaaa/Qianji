/** Only this module resolves online confirmations. The renderer never supplies an install recipe. */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "@qianji/kernel";
import {
  isRecord, type PluginInfo, type PluginMarketInstallParams, type PluginMarketItem, type PluginMarketListResult,
  type PluginMarketSource,
} from "@qianji/protocol";
import { listMarket, checkInstall } from "./plugin-market.ts";
import { compareMarketVersions, marketDigest, parseMarketIndex, sourceSpec, type RemoteMarketItem } from "./plugin-market-index.ts";
import { OFFICIAL_INDEX, downloadMarketDocument, normalizeMarketUrl } from "./plugin-market-network.ts";
import { readPluginsStore } from "./plugin-store.ts";

export interface MarketOptions {
  workspace?: string;
  cacheOnly?: boolean;
  refresh?: boolean;
  action?: "add" | "select" | "remove";
  value?: string;
}
interface Source { id: string; url: string }
interface Config { active: string; urls: string[] }
interface Snapshot { source: PluginMarketSource; items: RemoteMarketItem[] }

const TTL_MS = 15 * 60_000;
const MAX_INDEX_BYTES = 3 * 1024 * 1024;
const retries = new Map<string, { at: number; error: string }>();
const reads = new Map<string, Promise<Snapshot>>();
const cacheFile = (dir: string, id: string) => join(dir, "plugin-market", id + ".json");
const sourceId = (url: string) => url === OFFICIAL_INDEX ? "official" : "custom-" + marketDigest(url).slice(0, 20);

function sources(cfg: Config): Source[] {
  return [OFFICIAL_INDEX, ...cfg.urls].map((url) => ({ id: sourceId(url), url }));
}

function readConfig(dir: string): Config {
  const path = cacheFile(dir, "sources");
  if (!existsSync(path)) return { active: "all", urls: [] };
  const doc: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(doc) || !Array.isArray(doc.urls) || doc.urls.length > 12 || typeof doc.active !== "string") {
    throw new Error("市场来源设置损坏，未覆盖原文件");
  }
  return { active: doc.active, urls: doc.urls.map((url) => normalizeMarketUrl(String(url))) };
}

function configure(dir: string, { action, value }: MarketOptions) {
  const cfg = readConfig(dir);
  if (!action) return cfg;
  if (!value?.trim()) throw new Error("缺少插件市场来源");
  const known = sources(cfg);
  if (action === "add") {
    const url = normalizeMarketUrl(value);
    if (known.some((source) => source.url === url)) throw new Error("此目录已经添加");
    if (cfg.urls.length >= 12) throw new Error("最多添加 12 个在线目录");
    cfg.urls.push(url);
    cfg.active = sourceId(url);
  } else if (action === "select") {
    if (value !== "all" && value !== "local" && !known.some((s) => s.id === value)) throw new Error("未找到该目录");
    cfg.active = value;
  } else {
    const index = cfg.urls.findIndex((url) => sourceId(url) === value);
    if (index === -1) throw new Error("官方目录无法删除或此目录不存在");
    cfg.urls.splice(index, 1);
    if (cfg.active === value) cfg.active = "all";
  }
  writeJsonAtomic(cacheFile(dir, "sources"), cfg);
  if (action === "remove") {
    const file = cacheFile(dir, value);
    retries.delete(file);
    rmSync(file, { force: true });
  }
  return cfg;
}

function snapshot(source: Source, data: unknown, at: string, status: "ready" | "cached"): Snapshot {
  const { name, items } = parseMarketIndex(data, source.id, source.url);
  return {
    source: { ...source, name, official: source.id === "official", status, fetchedAt: at, count: items.length },
    items,
  };
}

function cached(file: string, source: Source): Snapshot {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (isRecord(parsed) && parsed.url === source.url && typeof parsed.at === "string") {
      const fresh = Date.now() - Date.parse(parsed.at) < TTL_MS;
      return snapshot(source, parsed.data, parsed.at, fresh ? "ready" : "cached");
    }
  } catch { /* Invalid snapshots are never installable. */ }
  return {
    source: { ...source, official: source.id === "official", status: "idle", count: 0,
      name: source.id === "official" ? "千机官方插件" : new URL(source.url).hostname },
    items: [],
  };
}

async function fetchIndex(dir: string, file: string, src: Source, previous: Snapshot): Promise<Snapshot> {
  try {
    const bytes = await downloadMarketDocument(src.url, MAX_INDEX_BYTES);
    const data: unknown = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
    const at = new Date().toISOString();
    const next = snapshot(src, data, at, "ready");
    if (sources(readConfig(dir)).some((source) => source.url === src.url)) {
      writeJsonAtomic(file, { at, url: src.url, data }, { spaces: 0 });
      retries.delete(file);
    }
    return next;
  } catch (cause) {
    const error = cause instanceof SyntaxError ? "返回内容不是有效的 JSON 目录"
      : cause instanceof Error && /[\u4e00-\u9fff]/.test(cause.message) ? cause.message.slice(0, 220)
      : "暂时无法更新，请检查网络和目录地址";
    retries.set(file, { at: Date.now(), error });
    return failed(previous, error);
  }
}

function failed(previous: Snapshot, error: string): Snapshot {
  return { ...previous, source: { ...previous.source, status: previous.source.fetchedAt ? "cached" : "error", error } };
}

async function load(dir: string, src: Source, options: MarketOptions, enabled: boolean): Promise<Snapshot> {
  const file = cacheFile(dir, src.id);
  const previous = cached(file, src);
  const failure = retries.get(file);
  const retry = options.refresh || options.action === "add" || options.action === "select";
  if (!enabled) return { ...previous, source: { ...previous.source, status: "idle" } };
  if (options.cacheOnly || (!retry && failure && Date.now() - failure.at < 45_000)) {
    return failure ? failed(previous, failure.error) : previous;
  }
  if (!failure && !options.refresh && previous.source.status === "ready") return previous;
  const active = reads.get(file);
  if (active) return active;
  const pending = fetchIndex(dir, file, src, previous).finally(() => reads.delete(file));
  reads.set(file, pending);
  return pending;
}

declare const QIANJI_HOST_VERSION: string | undefined;

function stableVersion(version: string) {
  if (typeof QIANJI_HOST_VERSION === "undefined" && version.startsWith("0.0.0")) {
    const pkg = new URL("../../../package.json", import.meta.url);
    return String(JSON.parse(readFileSync(pkg, "utf8")).version);
  }
  return version.split("-")[0];
}

function evaluate(dir: string, version: string, plugins: PluginInfo[], local: PluginMarketItem[]) {
  const store = readPluginsStore(dir);
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const built = new Map(local.map((item) => [item.id, item]));
  const host = stableVersion(version);
  return (item: RemoteMarketItem): RemoteMarketItem => {
    const bundled = built.get(item.id);
    const patch = store.plugins[item.id];
    const block = (reason: string): RemoteMarketItem =>
      ({ ...item, status: "blocked", reason, installedVersion: byId.get(item.id)?.version });
    if (bundled && (bundled.kind === "builtin" || item.sourceId !== "official" || item.kind !== "market")) {
      return block("与随应用提供的插件同名，不能覆盖");
    }
    if (item.minHostVersion && compareMarketVersions(host, item.minHostVersion) < 0 ||
        item.maxHostVersion && compareMarketVersions(host, item.maxHostVersion) > 0) {
      return block("当前千机版本 " + host + " 不符合兼容要求");
    }
    const status = checkInstall(dir, item.id, item.version, patch, byId.get(item.id), {
      sourceId: item.sourceId, spec: sourceSpec(item.source), kind: item.kind, bundled: Boolean(bundled),
    });
    return { ...item, ...status };
  };
}

export async function readMarketCatalog(
  dataDir: string, hostVersion: string, plugins: PluginInfo[], options: MarketOptions = {},
): Promise<PluginMarketListResult> {
  if (typeof QIANJI_HOST_VERSION === "undefined" && hostVersion === "0.0.0-e2e" && !process.env.QIANJI_E2E_MARKET_INDEX) {
    options = { ...options, cacheOnly: true };
  }
  const config = configure(dataDir, options);
  const active = config.active;
  const selected = (id: string) => active === "all" || active === id;
  const snapshots = await Promise.all(sources(config).map((entry) => load(dataDir, entry, options, selected(entry.id))));
  const local = listMarket(dataDir, plugins);
  const assess = evaluate(dataDir, hostVersion, plugins, local);
  const items = new Map((selected("local") ? local : []).map((item) => [item.id, item]));
  for (const { source, items: entries } of snapshots) {
    if (!selected(source.id)) continue;
    for (const entry of entries) {
      const item = assess(entry);
      const prev = items.get(item.id);
      if (prev && !prev.sourceId && prev.kind === "market" && item.sourceId === "official" &&
          prev.version === item.version && prev.status !== "blocked" && item.status !== "blocked") {
        const { screenshots, usage, changelog, publishedAt, downloadCount, icon, sourceUrl } = item;
        items.set(item.id, { ...prev, screenshots, usage, changelog, publishedAt, downloadCount, icon, sourceUrl });
        continue;
      }
      // An added index can offer an alternative explicitly, but cannot displace a working official listing.
      if (prev?.sourceId === "official" && prev.status !== "blocked") continue;
      if (prev && (prev.kind === "builtin" || item.status === "blocked" ||
          prev.status !== "blocked" && compareMarketVersions(prev.version, item.version) >= 0)) continue;
      items.set(item.id, item);
    }
  }
  for (const plugin of plugins) {
    const origin = plugin.origin;
    if (plugin.tier !== "user" || origin?.channel !== "market" || !origin.sourceId) continue;
    if (!selected("local") && active !== origin.sourceId) continue;
    const current = items.get(plugin.id);
    if (current?.sourceId === origin.sourceId && current.status !== "blocked") continue;
    const url = snapshots.find(({ source }) => source.id === origin.sourceId)?.source.url;
    items.set(plugin.id, {
      id: plugin.id, name: plugin.name, version: plugin.version, installedVersion: plugin.version,
      description: plugin.description ?? plugin.name, author: origin.sourceName ?? "已安装",
      sourceUrl: url ?? "", sourceId: origin.sourceId, sourceName: origin.sourceName, kind: origin.kind ?? "market",
      status: "installed", category: origin.kind === "theme" ? "主题" : "已安装", targets: plugin.targets ?? ["agent"],
      compatibility: "已安装在本机", capabilities: [], keywords: [],
    });
  }
  return { items: [...items.values()], sources: snapshots.map((s) => s.source), activeSourceId: active };
}

export function resolveMarketConfirmation(
  dir: string, hostVersion: string, plugins: PluginInfo[], params: PluginMarketInstallParams,
): RemoteMarketItem {
  const config = readConfig(dir);
  if (config.active !== "all" && config.active !== params.sourceId) throw new Error("市场来源已切换，请重新选择插件");
  const source = sources(config).find((s) => s.id === params.sourceId);
  if (!source || !params.revision) throw new Error("请选择已配置的来源并重新确认安装");
  const entry = cached(cacheFile(dir, source.id), source).items.find((item) => item.id === params.id);
  if (!entry || entry.version !== params.version || entry.revision !== params.revision) {
    throw new Error("插件来源或版本已变化，请刷新市场后重新确认");
  }
  const item = evaluate(dir, hostVersion, plugins, listMarket(dir, plugins))(entry);
  if (item.status === "blocked") throw new Error(item.reason);
  return item;
}
