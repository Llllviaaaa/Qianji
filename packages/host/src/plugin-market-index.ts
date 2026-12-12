import { createHash } from "node:crypto";
import { isRecord, type PluginMarketArtifact, type PluginMarketItem } from "@qianji/protocol";
import { publicUrl } from "./plugin-market-network.ts";

export function marketDigest(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

const PKG = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;

function required(value: unknown, name: string, max = 256): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw new Error("无效的目录字段 " + name);
  }
  return value.trim();
}

function array(value: unknown, name: string, max = 32): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw new Error("无效的目录字段 " + name);
  return value.map((v) => required(v, name, 1024));
}

function pkg(value: unknown): string {
  const name = required(value, "id", 180);
  if (!PKG.test(name) || name.endsWith(".") || DEVICE.test(name) || Object.hasOwn(Object.prototype, name)) {
    throw new Error("无效的插件或 npm 包名");
  }
  return name;
}

export function marketPath(value: unknown): string {
  const name = required(value, "path");
  if (!name.split("/").every((s) => /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(s) &&
      !s.endsWith(".") && !DEVICE.test(s) && s.toLowerCase() !== "node_modules")) {
    throw new Error("插件文件路径无效");
  }
  return name;
}

function version(value: unknown): string {
  if (typeof value !== "string" || !VERSION.test(value)) throw new Error("版本号必须为 x.y.z 格式");
  return value;
}

export function compareMarketVersions(a: string, b: string): number {
  if (!VERSION.test(a) || !VERSION.test(b)) throw new Error("无法识别版本号");
  const [x, y, z] = a.split(".").map(Number);
  const [i, j, k] = b.split(".").map(Number);
  return x - i || y - j || z - k;
}

function artifact(value: unknown, base: string): PluginMarketArtifact {
  if (!isRecord(value)) throw new Error("缺少安装来源");
  if (value.type === "npm") return { type: "npm", package: pkg(value.package) };
  if (value.type === "github") {
    const repository = required(value.repository, "repository");
    const commit = required(value.commit, "commit").toLowerCase();
    if (!/^[\w-]+\/[\w-][\w.-]*$/.test(repository) || !/^[a-f0-9]{40}$/.test(commit)) {
      throw new Error("GitHub 插件必须提供仓库及完整的提交哈希");
    }
    return { type: "github", repository, commit, ...(value.path === undefined ? {} : { path: marketPath(value.path) }) };
  }
  if (value.type === "bundle") {
    const url = publicUrl(required(value.url, "url", 2048), base);
    const hash = required(value.sha256, "sha256").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash) || url.search) throw new Error("静态包必须提供固定 URL 和 SHA-256 校验值");
    return { type: "bundle", url: url.href, sha256: hash };
  }
  throw new Error("不支持此安装来源");
}

export type RemoteMarketItem = PluginMarketItem & {
  kind: "market" | "theme";
  sourceId: string;
  sourceName: string;
  revision: string;
  source: PluginMarketArtifact;
};

export function sourceSpec(source: PluginMarketArtifact): string {
  if (source.type === "npm") return "npm:" + source.package;
  if (source.type === "github") return "github:" + source.repository + "/" + (source.path ?? "");
  return source.url;
}

function entry(value: unknown, sourceId: string, sourceName: string, base: string): RemoteMarketItem {
  if (!isRecord(value)) throw new Error("条目必须为对象");
  const id = pkg(value.id);
  const source = artifact(value.source, base);
  const minHostVersion = value.minHostVersion === undefined ? undefined : version(value.minHostVersion);
  const maxHostVersion = value.maxHostVersion === undefined ? undefined : version(value.maxHostVersion);
  if (minHostVersion && maxHostVersion && compareMarketVersions(minHostVersion, maxHostVersion) > 0) {
    throw new Error("主机版本范围无效");
  }
  const labels = [minHostVersion ? "≥ " + minHostVersion : "", maxHostVersion ? "≤ " + maxHostVersion : ""].filter(Boolean);
  const targetModes = array(value.targets ?? ["agent"], "targets", 2);
  const targets = targetModes.filter((mode) => mode === "agent" || mode === "bot");
  if (!targets.length || targets.length !== targetModes.length) throw new Error("无效的运行模式");
  const published = value.publishedAt;
  if (published !== undefined && (typeof published !== "string" || !Number.isFinite(Date.parse(published)))) {
    throw new Error("无效的发布时间");
  }
  if (value.kind !== undefined && value.kind !== "theme" && value.kind !== "market") throw new Error("无效的插件类型");
  const fallback = source.type === "npm" ? "https://www.npmjs.com/package/" + source.package
    : source.type === "github" ? "https://github.com/" + source.repository : source.url;
  const item = {
    id, name: required(value.name, "name"), description: required(value.description, "description", 4096),
    version: version(value.version), author: required(value.author, "author"), sourceId, sourceName, source,
    sourceUrl: publicUrl(required(value.sourceUrl ?? fallback, "sourceUrl", 2048), base).href,
    keywords: array(value.keywords, "keywords"), capabilities: array(value.capabilities, "capabilities"),
    category: required(value.category ?? (value.kind === "theme" ? "主题" : "其他"), "category"),
    compatibility: labels.length ? "千机 " + labels.join("，") : "未声明主机版本要求",
    targets, minHostVersion, maxHostVersion,
    usage: value.usage === undefined ? undefined : required(value.usage, "usage", 8192),
    changelog: value.changelog === undefined ? undefined : required(value.changelog, "changelog", 8192),
    icon: typeof value.icon === "string" ? publicUrl(value.icon, base).href : undefined,
    screenshots: array(value.screenshots, "screenshots", 12).map((url) => publicUrl(url, base).href),
    publishedAt: published,
    downloadCount: typeof value.downloadCount === "number" && Number.isSafeInteger(value.downloadCount)
      && value.downloadCount >= 0 ? value.downloadCount : undefined,
  };
  const kind = value.kind === "theme" ? "theme" : "market";
  const revision = marketDigest(JSON.stringify([base, kind, item]));
  return { ...item, kind, revision, status: "available" };
}

export function parseMarketIndex(document: unknown, sourceId: string, url: string) {
  if (!isRecord(document) || document.schemaVersion !== 1 || !Array.isArray(document.items) || document.items.length > 1000) {
    throw new Error("需要 schemaVersion 为 1 的千机插件目录，最多 1000 条");
  }
  const name = required(document.name ?? new URL(url).hostname, "name", 100);
  const seen = new Set<string>();
  const items = document.items.map((raw, index) => {
    try {
      const item = entry(raw, sourceId, name, url);
      if (seen.has(item.id)) throw new Error("插件 ID 重复");
      seen.add(item.id);
      return item;
    } catch (error) {
      throw new Error("目录第 " + (index + 1) + " 项无效，" + (error instanceof Error ? error.message : "格式错误"), { cause: error });
    }
  });
  return { name, items };
}
