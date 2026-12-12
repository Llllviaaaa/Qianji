/** Package metadata only. No installation, compilation, resolution of dependencies, or import of target code. */
import { lstatSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  isRecord, type PluginInstallOrigin, type PluginMarketItem, type PluginMarketManifestSummary,
  type PluginMarketUpdatePreview,
} from "@qianji/protocol";
import { readPluginManifest } from "./plugin-manifest.ts";
import { marketDigest, sourceSpec } from "./plugin-market-index.ts";
import { parseManifestTargets } from "./plugin-scope-parse.ts";

type Listing = Pick<PluginMarketItem, "id" | "version" | "targets" | "kind" | "source" | "sourceName" | "sourceId" | "revision">;
const localSource = "千机随附安装包";
const missing = "请先查看更新差异并重新确认。";
const dependencyFields = ["dependencies", "optionalDependencies", "peerDependencies"] as const;

function displayField(value: string) {
  if (value.length > 2048 || /[\p{Cc}\p{Cf}]/u.test(value)) throw new Error("插件清单包含无法可靠展示的字段。");
  return value;
}

function packageData(pkg: unknown) {
  if (!isRecord(pkg) || typeof pkg.version !== "string") throw new Error("未取得有效的插件清单和版本。");
  const q = isRecord(pkg.qianji) ? pkg.qianji : {};
  const targets = parseManifestTargets(q.targets);
  const inject = Array.isArray(q.inject)
    ? q.inject.filter((s): s is string => typeof s === "string" && !!s.trim()).map(displayField).sort() : [];
  const dependencies: PluginMarketManifestSummary["dependencies"] = [];
  for (const kind of dependencyFields) {
    const field = pkg[kind];
    if (field === undefined) continue;
    if (!isRecord(field)) throw new Error("依赖字段无效，无法核对更新。");
    for (const name of Object.keys(field).sort()) {
      const range = field[name];
      if (typeof range !== "string") throw new Error("依赖版本无效，无法核对更新。");
      dependencies.push({ name: displayField(name), kind, range });
    }
  }
  if (dependencies.length > 1000 || inject.length > 500) throw new Error("声明的依赖过多，无法完整核对更新。");
  // Bind the raw declarations too, including any hidden dependency specifications and entry fallbacks.
  const fingerprint = marketDigest(JSON.stringify([pkg.name, pkg.version, q.id, q.host, q.client, pkg.main, pkg.module,
    pkg.exports, isRecord(pkg.dsh) ? pkg.dsh.client : null, targets, inject, dependencies, q.connectorProcess, q.connectors]));
  const summary = {
    version: displayField(pkg.version), targets, inject,
    dependencies: dependencies.map(dep => ({
      ...dep,
      // A URL or a local dependency may include credentials or a private path.
      range: /^[\w.*~^><= |+-]{1,200}$/.test(dep.range) ? dep.range : "已隐藏非标准依赖地址",
    })),
  };
  return { pkg, q, fingerprint, summary };
}

function entryPath(spec: unknown) {
  if (spec === false) return null;
  return typeof spec === "string" && spec.trim() ? displayField(spec.replace(/\\/g, "/").replace(/^\.\//, "")) : undefined;
}

export function compareUpdate(
  dir: string, origin: PluginInstallOrigin | undefined, pkg: unknown, listing: Listing,
): PluginMarketUpdatePreview {
  const path = join(dir, "package.json");
  if (origin?.channel !== "market" || !lstatSync(path).isFile()) throw new Error(missing);
  const old = packageData(JSON.parse(readFileSync(path, "utf8")));
  const installed = readPluginManifest(dir, "user");
  const nextPkg = packageData(pkg);
  const { id, version, source } = listing;
  if (installed.id !== id || (nextPkg.q.id ?? nextPkg.pkg.name) !== id || nextPkg.summary.version !== version ||
    (source?.type === "npm" && nextPkg.pkg.name !== source.package)) {
    throw new Error("清单的 ID、包名或版本与目录不一致。");
  }
  if (nextPkg.summary.targets?.some(mode => !listing.targets.includes(mode))) {
    throw new Error("新版清单声明了目录以外的运行模式。");
  }
  const clientOnly = !source || source.type === "bundle" || listing.kind === "theme";
  if (clientOnly && (typeof nextPkg.q.host === "string" || nextPkg.q.client === false)) {
    throw new Error("静态包和主题仅支持客户端插件。");
  }
  const installedPath = (file: string | undefined) => file ? displayField(relative(installed.dir, file).replace(/\\/g, "/")) : null;
  const current: PluginMarketManifestSummary = {
    ...old.summary, host: installedPath(installed.hostEntry), client: installedPath(installed.clientEntry),
    source: origin.sourceId
      ? displayField((origin.sourceName ?? origin.sourceId) + " · " + (origin.sourceSpec ?? "来源地址未记录")) : localSource,
  };
  const next: PluginMarketManifestSummary = {
    ...nextPkg.summary, host: clientOnly ? null : entryPath(nextPkg.q.host), client: entryPath(nextPkg.q.client),
    source: source ? displayField((listing.sourceName ?? listing.sourceId) + " · " + sourceSpec(source)) : localSource,
  };
  const notes: string[] = [];
  if (old.q.connectorProcess !== undefined || nextPkg.q.connectorProcess !== undefined) {
    const execution = (q: Record<string, unknown>) => q.connectorProcess ? "独立连接器进程" : "常规插件";
    notes.push("运行方式为 " + execution(old.q) + " → " + execution(nextPkg.q) + "。独立进程仍拥有当前用户的系统权限。");
    if (JSON.stringify(old.q.connectorProcess) !== JSON.stringify(nextPkg.q.connectorProcess)) {
      notes.push("连接器进程声明已更改，请核对工具和读写范围。");
    }
  }
  if (!current.targets || !next.targets) notes.push("未声明运行模式的外部插件可用于 Agent 和 Bot，默认启用范围取决于插件种类与本机设置。");
  if (next.host === undefined || next.client === undefined) {
    notes.push("新版未显式指定部分入口。安装时还会按导出映射和文件名查找，可能增加实际运行的代码。");
  }
  if (source && origin.sourceId && !origin.sourceSpec) notes.push("本机未记录旧版安装地址，无法核对来源变化。");
  if (source?.type === "npm") notes.push("npm 版本来自公共注册表元数据，未解包。安装时会再次核对清单。");
  if (source?.type === "github") notes.push("已按 GitHub 提交读取 package.json，未检出代码。");
  if (source?.type === "bundle") notes.push("已校验静态包 SHA-256 并读取清单，未安装。");
  const key = marketDigest(JSON.stringify([id, origin, listing.sourceId, listing.revision, current, next,
    old.fingerprint, nextPkg.fingerprint]));
  return { current, next, notes, key };
}

export function checkUpdateApproval(
  status: PluginMarketItem["status"], key: string | undefined, dir: string, origin: PluginInstallOrigin | undefined,
  pkg: unknown, item: Listing,
) {
  if (status !== "update" && key === undefined) return;
  if (status !== "update" || !key || key !== compareUpdate(dir, origin, pkg, item).key) {
    throw new Error("插件信息已变化或尚未确认。" + missing);
  }
}
