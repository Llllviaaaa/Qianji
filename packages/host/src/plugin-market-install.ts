import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "@qianji/kernel";
import {
  isRecord, type PluginInfo, type PluginInstallOrigin, type PluginMarketInstallParams,
} from "@qianji/protocol";
import { discardPluginStage, makeStagingDir } from "./plugin-files.ts";
import { commitPluginInstall, type PluginActivation } from "./plugin-transaction.ts";
import { runChecked, stageNpmPlugin, installExternalDependenciesIfNeeded } from "./plugin-installer.ts";
import { readPluginManifest } from "./plugin-manifest.ts";
import { bundledPackages, destination, listMarket } from "./plugin-market.ts";
import { resolveMarketConfirmation } from "./plugin-market-catalog.ts";
import { checkUpdateApproval, compareUpdate } from "./plugin-market-comparison.ts";
import { marketDigest, marketPath, sourceSpec, type RemoteMarketItem } from "./plugin-market-index.ts";
import { downloadMarketDocument } from "./plugin-market-network.ts";
import { selectTheme } from "./plugin-market-themes.ts";
import { readPluginsStore } from "./plugin-store.ts";
import { verifyPluginDirectory } from "./plugin-verify.ts";
import { guardInstalledPlugin } from "./plugin-update-guard.ts";

const MAX_BYTES = 8 * 1024 * 1024;

function readBundleFiles(bytes: Buffer, expectedHash: string) {
  if (marketDigest(bytes) !== expectedHash) throw new Error("安装包 SHA-256 校验失败，文件已变化");
  const doc: unknown = JSON.parse(bytes.toString("utf8"));
  if (!isRecord(doc) || !isRecord(doc.files) || typeof doc.files["package.json"] !== "string"
      || Object.keys(doc.files).length > 200) throw new Error("静态包清单或文件数量无效");
  const names = new Set<string>();
  for (const [name, content] of Object.entries(doc.files)) {
    const path = marketPath(name);
    const key = path.toLowerCase();
    if (path !== name || names.has(key) || typeof content !== "string") throw new Error("静态包文件重复或格式错误");
    names.add(key);
  }
  return doc.files as Record<string, string>;
}

async function readUpdatePackage(item: RemoteMarketItem): Promise<unknown> {
  const source = item.source;
  if (source.type === "bundle") {
    const files = readBundleFiles(await downloadMarketDocument(source.url, MAX_BYTES), source.sha256);
    return JSON.parse(files["package.json"]);
  }
  const url = source.type === "github"
    ? "https://raw.githubusercontent.com/" +
      [source.repository, source.commit, source.path, "package.json"].filter(Boolean).join("/")
    : "https://registry.npmjs.org/" + encodeURIComponent(source.package) + "/" + item.version;
  return JSON.parse((await downloadMarketDocument(url, 1024 * 1024)).toString("utf8"));
}

export async function previewMarketUpdate(
  dataDir: string, version: string, plugins: PluginInfo[], params: PluginMarketInstallParams,
) {
  const { id } = params;
  const remote = params.sourceId !== undefined || params.revision !== undefined;
  const listing = remote ? resolveMarketConfirmation(dataDir, version, plugins, params)
    : listMarket(dataDir, plugins).find(item => item.id === id && item.kind === "market");
  if (!listing || listing.status !== "update" || listing.version !== params.version) {
    throw new Error("当前目录没有对应的更新，请刷新市场后重新选择。");
  }
  const pkg = remote ? await readUpdatePackage(listing as RemoteMarketItem)
    : bundledPackages().find(item => item.manifest.qianji.id === id)?.manifest;
  return compareUpdate(destination(dataDir, id), readPluginsStore(dataDir).plugins[id]?.origin, pkg, listing);
}

function ensureRegularTree(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    if (entry.isDirectory()) ensureRegularTree(join(dir, entry.name));
    else if (!entry.isFile()) throw new Error("Git 插件不能包含符号链接或特殊文件");
  }
}

async function stageGit(staging: string, source: Extract<RemoteMarketItem["source"], { type: "github" }>) {
  const checkout = join(staging, "repo");
  mkdirSync(checkout);
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_ALLOW_PROTOCOL: "https" };
  const git = (args: string[]) => runChecked("git", ["-c", "credential.helper=", "-c", "http.followRedirects=false", ...args],
    { cwd: checkout, env, label: "GitHub 插件" });
  await git(["init", "--quiet", "--template="]);
  await git(["fetch", "--depth=1", "--no-tags", "--", "https://github.com/" + source.repository + ".git", source.commit]);
  if ((await git(["rev-parse", "FETCH_HEAD"])).trim() !== source.commit) throw new Error("GitHub 提交与目录不一致");
  await git(["checkout", "--detach", source.commit]);
  let location = checkout;
  if (source.path) {
    for (const segment of marketPath(source.path).split("/")) {
      location = join(location, segment);
      if (!lstatSync(location).isDirectory()) throw new Error("无效的插件子目录");
    }
  }
  ensureRegularTree(location);
  const dir = join(staging, "plugin");
  cpSync(location, dir, { recursive: true, filter: (file) => resolve(file) !== resolve(location, ".git") });
  return dir;
}

async function stage(staging: string, entry: RemoteMarketItem) {
  const source = entry.source;
  if (source.type === "bundle") {
    const dir = join(staging, "plugin");
    const files = readBundleFiles(await downloadMarketDocument(source.url, MAX_BYTES), source.sha256);
    for (const [path, content] of Object.entries(files)) writeFileAtomic(join(dir, path), content);
    return dir;
  }
  if (source.type === "npm") return stageNpmPlugin(staging, source.package + "@" + entry.version, source.package);
  return stageGit(staging, source);
}

async function verify(dir: string, item: RemoteMarketItem, staging: string, hostVersion: string) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const manifest = readPluginManifest(dir, "user", undefined, hostVersion);
  if (manifest.id !== item.id || manifest.version !== item.version || pkg.version !== item.version ||
      (item.source.type === "npm" && pkg.name !== item.source.package)) {
    throw new Error("插件清单的 ID、包名或版本与确认信息不一致");
  }
  if ((item.source.type === "bundle" || item.kind === "theme") && (manifest.hostEntry || !manifest.clientEntry)) {
    throw new Error("静态包和主题仅支持客户端插件");
  }
  if (manifest.targets?.some((mode) => !item.targets.includes(mode))) throw new Error("安装包声明了额外的运行模式");
  if (item.source.type === "github" && isRecord(pkg.dependencies)) {
    // Resolve registry dependencies from an isolated package, never the checkout's scripts or Bun configuration.
    const deps = join(staging, "deps");
    for (const [name, range] of Object.entries(pkg.dependencies)) {
      if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) || typeof range !== "string" ||
          !/^[0-9.*~^><= |x-]+$/.test(range)) throw new Error("Git 插件依赖必须使用 npm 版本范围");
    }
    writeJsonAtomic(join(deps, "package.json"), { private: true, dependencies: pkg.dependencies });
    await installExternalDependenciesIfNeeded(deps);
    if (existsSync(join(deps, "node_modules"))) renameSync(join(deps, "node_modules"), join(dir, "node_modules"));
  }
  const report = await verifyPluginDirectory(dir);
  if (!report.ok) throw new Error("插件预检失败，" + report.errors.join(" ").slice(0, 500));
}

export type MarketActivation = PluginActivation;

export async function installRemotePlugin(
  dataDir: string, version: string, plugins: PluginInfo[], params: PluginMarketInstallParams, activate: MarketActivation,
): Promise<void> {
  const confirm = () => resolveMarketConfirmation(dataDir, version, plugins, params);
  const item = confirm();
  const { id } = item;
  if ((item.status === "update") !== Boolean(params.updateKey)) throw new Error("请先查看更新差异并重新确认。");
  const original = guardInstalledPlugin(dataDir, id);
  const staging = makeStagingDir(dataDir);
  try {
    const prepared = await stage(staging, item);
    const dir = destination(dataDir, id);
    const check = () => {
      const current = confirm();
      checkUpdateApproval(current.status, params.updateKey, dir, readPluginsStore(dataDir).plugins[id]?.origin,
        JSON.parse(readFileSync(join(prepared, "package.json"), "utf8")), current);
    };
    check(); // Compare before verifying: a Host preflight may import the new code.
    await verify(prepared, item, staging, version);
    check(); // Refuse a source removal, incompatible refresh, or intervening install while fetching.
    const old = readPluginsStore(dataDir).plugins[id];
    const now = new Date().toISOString();
    const origin: PluginInstallOrigin = {
      channel: "market", spec: id, sourceId: item.sourceId, sourceName: item.sourceName, sourceSpec: sourceSpec(item.source),
      revision: item.revision, kind: item.kind, installedAt: old?.origin?.installedAt ?? now,
      ...(old?.origin ? { updatedAt: now } : {}),
    };
    original.check();
    await commitPluginInstall(dataDir, id, {
      source: prepared, expectedVersion: item.version, hostVersion: version, origin, watch: false, selectTheme,
    }, activate);
  } finally {
    discardPluginStage(staging);
  }
}
