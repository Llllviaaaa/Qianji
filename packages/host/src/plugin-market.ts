/**
 * Offline catalog. Release builds embed both the manifest and the complete client
 * source in the Host. No URL, workspace or user-supplied path is an install source.
 */
import { existsSync, lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "@qianji/kernel";
import type { PluginInfo, PluginInstallOrigin, PluginMarketItem } from "@qianji/protocol";
import { ClientBundleRegistry } from "./client-bundles.ts";
import { atomicReplaceDir, makeStagingDir, managedPluginDirName, managedPluginsRoot } from "./plugin-files.ts";
import { readPluginManifest } from "./plugin-manifest.ts";
import { pathComparisonKey } from "./plugin-paths.ts";
import { readPluginsStore, updatePluginsStore, type StoredPluginPatch } from "./plugin-store.ts";

interface MarketPackage {
  manifest: {
    version: string;
    description: string;
    author: string;
    keywords: string[];
    market: { category: string; compatibility: string; capabilities: string[] };
    qianji: { id: string; name: string; client: string; targets: ["agent"] };
  };
  client: string;
}

declare const QIANJI_PLUGIN_MARKET: MarketPackage[];
const REPO = "https://github.com/Llllviaaaa/Qianji";
const OFFICIAL: Record<string, [string, string[], string[]]> = {
  "code-review": ["代码开发", ["审查", "Git", "diff"], ["通过 /review 发起代码审查", "从文件菜单检查变更和 Git 差异"]],
  "diagram-viewer": ["代码开发", ["Mermaid", "PlantUML", "图表"], ["渲染对话中的图表代码块", "预览 .mmd、.puml 文件"]],
  "goal-tracker": ["效率工具", ["目标", "跟踪"], ["查看目标进度与里程碑", "在对话中追踪任务状态"]],
  "message-actions": ["对话辅助", ["消息", "分享"], ["在消息旁显示快捷操作", "复制和分享消息"]],
  observability: ["系统工具", ["诊断", "日志"], ["在工作台查看运行状态", "检查系统日志和异常信息"]],
  permission: ["系统工具", ["审批", "权限"], ["查看操作所需的权限", "处理工具的审批请求"]],
  question: ["对话辅助", ["问卷", "追问"], ["展示多项结构化问题", "汇总并提交选择和补充说明"]],
  "quick-prompts": ["对话辅助", ["提示词", "快捷指令"], ["在新会话首页提供快捷指令", "自定义开场提示词和发送方式"]],
  "session-usage": ["效率工具", ["用量", "上下文"], ["查看会话用量", "跟踪上下文占用"]],
  "side-chat": ["对话辅助", ["侧聊", "分支"], ["从主对话打开独立侧聊", "保留主对话上下文"]],
  "smart-rewind": ["代码开发", ["回退", "检查点"], ["查看历史检查点", "选择回退范围"]],
  "web-preview": ["代码开发", ["网页", "预览"], ["在工作台打开网页", "预览本地开发页面"]],
};

function bundledPackages(): MarketPackage[] {
  if (typeof QIANJI_PLUGIN_MARKET !== "undefined") return QIANJI_PLUGIN_MARKET;
  // Source checkout only (including the Playwright Host). Resolve relative to this module, never cwd.
  const read = (name: string) => readFileSync(new URL("../market/" + name, import.meta.url), "utf8");
  const ids = JSON.parse(read("catalog.json")) as string[];
  return ids.map((id) => {
    if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error("无效的随包插件 ID");
    const manifest = JSON.parse(read(id + "/package.json")) as MarketPackage["manifest"];
    if (manifest.qianji.id !== id) throw new Error("随包插件目录和 ID 不一致");
    return { manifest, client: read(id + "/client.tsx") };
  });
}

function officialItem(plugin: PluginInfo): PluginMarketItem[] {
  if (plugin.tier !== "builtin" || !Object.hasOwn(OFFICIAL, plugin.id)) return [];
  const [category, keywords, capabilities] = OFFICIAL[plugin.id];
  return [{
    id: plugin.id, name: plugin.name, description: plugin.description ?? plugin.name, author: "千机",
    version: plugin.version, installedVersion: plugin.version, sourceUrl: REPO + "/tree/master/plugins/" + plugin.id,
    category, keywords, capabilities, targets: plugin.targets ?? ["agent"],
    compatibility: "随当前版本提供", kind: "builtin", status: "builtin",
  }];
}

export function destination(dataDir: string, id: string) {
  return join(managedPluginsRoot(dataDir), managedPluginDirName(id));
}

export function checkInstall(
  dataDir: string, id: string, version: string, patch: StoredPluginPatch | undefined, existing?: PluginInfo,
  remote?: { sourceId: string; spec: string; bundled: boolean; kind: "market" | "theme" },
): Pick<PluginMarketItem, "status" | "reason" | "installedVersion"> {
  const dir = destination(dataDir, id);
  const blocked = (reason: string) => ({ status: "blocked" as const, reason });
  if (existing && (existing.tier !== "user" || !existing.dir || pathComparisonKey(existing.dir) !== pathComparisonKey(dir))) {
    return blocked("同名插件由其他来源管理，请先处理冲突");
  }
  const origin = patch?.origin;
  const bundled = origin?.sourceId === undefined && origin?.spec === id;
  const sameSource = remote ? (bundled && remote.bundled && remote.sourceId === "official" && remote.kind === "market") ||
    (origin?.sourceId === remote.sourceId && origin.sourceSpec === remote.spec && origin.spec === id && origin.kind === remote.kind)
    : bundled;
  if (patch?.linkedDir || (origin && (origin.channel !== "market" || !sameSource))) {
    return blocked("同名插件来自其他安装来源，无法覆盖");
  }
  if (!existsSync(dir)) return { status: "available" };
  if (lstatSync(dir).isSymbolicLink() || patch?.origin?.channel !== "market") {
    return blocked("同名目录已存在，无法覆盖");
  }
  let installedVersion: string;
  try {
    const installed = readPluginManifest(dir, "user");
    if (installed.id !== id) return blocked("已安装插件的标识不一致");
    installedVersion = installed.version;
  } catch {
    return blocked("安装目录异常，请先卸载后重装");
  }
  if (installedVersion === version) return { status: "installed", installedVersion };
  if (!/^\d+\.\d+\.\d+$/.test(installedVersion) ||
      installedVersion.localeCompare(version, "en", { numeric: true }) >= 0) {
    return { ...blocked("已安装更新版本或非正式版本，无法自动覆盖"), installedVersion };
  }
  return { status: "update", installedVersion };
}

export function listMarket(dataDir: string, plugins: PluginInfo[]): PluginMarketItem[] {
  const store = readPluginsStore(dataDir);
  const available = bundledPackages().map(({ manifest }): PluginMarketItem => {
    const { qianji: { id, name, targets }, version, author, keywords, market, description } = manifest;
    return {
      id, name, description, version, author, keywords, targets, kind: "market", ...market,
      sourceUrl: REPO,
      ...checkInstall(dataDir, id, version, store.plugins[id], plugins.find((plugin) => plugin.id === id)),
    };
  });
  return [...available, ...plugins.flatMap(officialItem)];
}

export async function installMarketPlugin(
  dataDir: string, id: string, expectedVersion?: string, plugins: PluginInfo[] = [],
) {
  const item = bundledPackages().find(({ manifest }) => manifest.qianji.id === id);
  if (!item) throw new Error("插件不在当前官方市场目录中");
  const { manifest, client } = item;
  if (expectedVersion !== undefined && manifest.version !== expectedVersion) {
    throw new Error("目录版本已变化，请刷新市场后重试");
  }
  const verify = () => {
    const patch = readPluginsStore(dataDir).plugins[id];
    const state = checkInstall(dataDir, id, manifest.version, patch, plugins.find((plugin) => plugin.id === id));
    if (state.status === "blocked") throw new Error(state.reason);
    return patch;
  };
  verify();
  const stage = makeStagingDir(dataDir);
  try {
    writeJsonAtomic(join(stage, "package.json"), manifest);
    writeFileAtomic(join(stage, "client.tsx"), client);
    const candidate = readPluginManifest(stage, "user");
    if (candidate.id !== id || candidate.version !== manifest.version || candidate.hostEntry || !candidate.clientEntry) {
      throw new Error("官方插件清单无效");
    }
    await new ClientBundleRegistry().compile(id, stage, candidate.clientEntry);
    const patch = verify();
    const now = new Date().toISOString();
    const origin: PluginInstallOrigin = {
      channel: "market", spec: id, installedAt: patch?.origin?.installedAt ?? now,
      ...(patch?.origin ? { updatedAt: now } : {}),
    };
    const dir = destination(dataDir, id);
    atomicReplaceDir(stage, dir, () => updatePluginsStore(dataDir, (store) => {
      const prev = store.plugins[id];
      store.plugins[id] = { ...prev, enabled: prev?.enabled ?? true, watch: false, origin };
    }));
    return { manifest: readPluginManifest(dir, "user"), origin, watch: false };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
